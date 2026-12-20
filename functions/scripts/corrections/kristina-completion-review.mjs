/**
 * Dry-run review for SPMXNBR66U486E7D5F (Kristina Liman).
 * The outbound completion on 2 January 2027 is treated as erroneous.
 * This script prints the proposed correction and does not write unless --execute is passed.
 */
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const BOOKING_ID = "Wh3nVh2NBFRZN8xCxi0Y";
const BOOKING_NUMBER = "SPMXNBR66U486E7D5F";
const execute = process.argv.includes("--execute");

initializeApp({ credential: applicationDefault(), projectId: "spires-taxis" });
const db = getFirestore();
const ref = db.collection("bookings").doc(BOOKING_ID);
const snap = await ref.get();
if (!snap.exists) throw new Error("Booking not found.");
const data = snap.data() || {};
if (data.bookingNumber !== BOOKING_NUMBER) throw new Error("Booking number does not match.");

const patch = {
  status: "allocated",
  adminStatus: "allocated",
  customerStatus: "allocated",
  outboundStatus: "allocated",
  outboundCompletedAt: FieldValue.delete(),
  outboundCompletedByUid: FieldValue.delete(),
  completionCorrectionReason: "Authorised correction of an erroneous future completion.",
  revision: Number(data.revision || 0) + 1,
  updatedAt: FieldValue.serverTimestamp(),
};

console.log(JSON.stringify({
  dryRun: !execute,
  bookingId: BOOKING_ID,
  bookingNumber: BOOKING_NUMBER,
  before: {
    status: data.status,
    outboundStatus: data.outboundStatus,
    actualFare: data.actualFare,
    depositAmount: data.depositAmount,
    amountReceivedPence: data.amountReceivedPence,
    driverId: data.driverId || "",
    vehicleId: data.vehicleId || "",
  },
  preserved: {
    paymentHistory: true,
    driverAndVehicle: true,
    quoteAcceptance: true,
  },
  patch: {
    ...patch,
    outboundCompletedAt: "(delete)",
    outboundCompletedByUid: "(delete)",
    updatedAt: "(server time)",
  },
}, null, 2));

if (!execute) {
  console.log("Dry run only. Re-run with --execute after approval.");
  process.exit(0);
}

await ref.set(patch, { merge: true });
await ref.collection("audit").add({
  action: "completion_correction",
  bookingNumber: BOOKING_NUMBER,
  reason: "Authorised correction of an erroneous future completion.",
  at: FieldValue.serverTimestamp(),
});
console.log("Correction written.");
