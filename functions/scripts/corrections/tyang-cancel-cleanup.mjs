/**
 * Dry-run correction for SPMXSBEV1G79911478 (T Yang).
 * Clears leftover driver and vehicle assignment on an already cancelled booking.
 * Does not write unless --execute is passed.
 */
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const BOOKING_ID = "vc3DZSKtwIuqntBCtj5h";
const BOOKING_NUMBER = "SPMXSBEV1G79911478";
const execute = process.argv.includes("--execute");

initializeApp({ credential: applicationDefault(), projectId: "spires-taxis" });
const db = getFirestore();
const ref = db.collection("bookings").doc(BOOKING_ID);
const snap = await ref.get();
if (!snap.exists) throw new Error("Booking not found.");
const data = snap.data() || {};
if (data.bookingNumber !== BOOKING_NUMBER) throw new Error("Booking number does not match.");

const patch = {
  status: "cancelled",
  adminStatus: "cancelled",
  customerStatus: "cancelled",
  outboundStatus: data.outboundStatus === "completed" ? "completed" : "cancelled",
  previousDriverId: data.driverId || data.previousDriverId || "",
  previousVehicleId: data.vehicleId || data.previousVehicleId || "",
  previousReturnDriverId: data.returnDriverId || data.previousReturnDriverId || "",
  previousReturnVehicleId: data.returnVehicleId || data.previousReturnVehicleId || "",
  driverId: "",
  returnDriverId: "",
  vehicleId: "",
  returnVehicleId: "",
  revision: Number(data.revision || 0) + 1,
  updatedAt: FieldValue.serverTimestamp(),
};

console.log(JSON.stringify({
  dryRun: !execute,
  bookingId: BOOKING_ID,
  bookingNumber: BOOKING_NUMBER,
  before: {
    status: data.status,
    adminStatus: data.adminStatus,
    customerStatus: data.customerStatus,
    outboundStatus: data.outboundStatus,
    driverId: data.driverId || "",
    vehicleId: data.vehicleId || "",
  },
  patch,
}, null, 2));

if (!execute) {
  console.log("Dry run only. Re-run with --execute after approval.");
  process.exit(0);
}

await ref.set(patch, { merge: true });
await ref.collection("audit").add({
  action: "cancellation_assignment_cleanup",
  bookingNumber: BOOKING_NUMBER,
  previousDriverId: patch.previousDriverId,
  previousVehicleId: patch.previousVehicleId,
  at: FieldValue.serverTimestamp(),
});
console.log("Correction written.");
