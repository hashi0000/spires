import * as admin from "firebase-admin";
import * as functions from "firebase-functions/v1";
import { FAMILY_DEVICES, familyDeviceActive } from "./familyJobsAuthLogic";
import { driverPaymentSummary, hasReturnLeg } from "./driverTripLogic";
import { collectionMode } from "./bookings/collectionMode";
import { paymentDisplayRows } from "./bookings/paymentDisplay";

const OPERATIONAL_KEYS = [
  "bookingNumber", "bookingType", "returnTrip", "openReturn", "status", "adminStatus", "customerStatus",
  "revision", "source", "hirerName", "hirerPhone", "vehicleType", "passengers", "luggage", "luggagePieces",
  "dateTime", "pickupTime", "pickupLocation", "pickup", "destination", "stops", "driverId", "vehicleId",
  "returnDateTime", "returnPickupTime", "returnDate", "returnArrivalDate", "arrivalDate",
  "returnPickupLocation", "returnDestination", "returnStops",
  "returnDriverId", "returnVehicleId", "flightNumber", "returnFlightNumber", "notes",
  "terminal", "returnTerminal", "landingTime", "returnLandingTime",
  "airportCollection", "returnAirportCollection", "collectionArrangement", "returnCollectionArrangement",
  "collectionLocationKind", "returnCollectionLocationKind", "collectionLocation", "returnCollectionLocation",
  "pickupTimeToBeConfirmed", "returnTimeToBeConfirmed", "flightDetailsToFollow", "returnFlightDetailsToFollow",
  "verifiedLandingAt", "returnVerifiedLandingAt", "paymentEntries",
  "outboundStatus", "returnStatus", "outboundCompletedAt", "returnCompletedAt",
  "outboundDriverReadyAt", "outboundPassengerReadyAt", "outboundPassengerOnboardAt", "outboundDepartedAt", "outboundJobStartedAt",
  "returnDriverReadyAt", "returnPassengerReadyAt", "returnPassengerOnboardAt", "returnDepartedAt", "returnJobStartedAt",
  "landingStatus", "returnLandingStatus", "verifiedLandingSource", "returnVerifiedLandingSource",
  "specialRequirements", "assistanceNote", "returnAssistanceNote", "passengerName",
  "outboundChargesFinalisedAt", "returnChargesFinalisedAt",
  "paymentStatus", "paymentMethod", "amountReceivedPence", "actualFare", "depositRequired", "depositAmount",
  "depositStatus", "depositWaived", "dueOnOutbound", "dueOnReturn", "additionalCharges",
  "previousDriverId", "previousReturnDriverId", "previousVehicleId", "previousReturnVehicleId",
  "createdAt", "updatedAt",
];

function serialise(value: any): any {
  if (value?.toDate) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(serialise);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, serialise(entry)]));
  return value;
}

function cancelled(booking: Record<string, unknown>): boolean {
  return [booking.status, booking.adminStatus, booking.customerStatus].some((value) => String(value || "") === "cancelled");
}

const ENQUIRY = new Set(["pending", "awaiting_customer_confirmation", "awaiting_deposit", "customer_accepted", "disputed", "quote_rejected", "no_show"]);

export function familyDispatchEligible(booking: Record<string, unknown>): boolean {
  if (cancelled(booking)) return false;
  const status = String(booking.status || booking.adminStatus || "");
  if (ENQUIRY.has(status)) return false;
  if (booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted") return false;
  return true;
}

function unacceptedEnquiry(booking: Record<string, unknown>): boolean {
  return !familyDispatchEligible(booking);
}

export function familyOperationalBooking(booking: Record<string, any>, bookingId: string): Record<string, any> {
  const output: Record<string, any> = { id: bookingId };
  for (const key of OPERATIONAL_KEYS) {
    if (booking[key] !== undefined) output[key] = serialise(booking[key]);
  }
  output.paymentRows = paymentDisplayRows(booking);
  output.outboundPaymentSummary = driverPaymentSummary(booking, "outbound");
  output.returnPaymentSummary = hasReturnLeg(booking) ? driverPaymentSummary(booking, "return") : null;
  output.collectionMode = collectionMode(booking, "outbound");
  output.returnCollectionMode = collectionMode(booking, "return");
  return output;
}

export const listFamilyJobs = functions.https.onCall(async (_data, context) => {
  const auth = context.auth;
  if (!auth || auth.token.familyJobs !== true) {
    throw new functions.https.HttpsError("permission-denied", "Family Jobs access required.");
  }
  const device = (await admin.firestore().collection(FAMILY_DEVICES).doc(auth.uid).get()).data();
  if (!familyDeviceActive(device)) {
    throw new functions.https.HttpsError("permission-denied", "Sign in again with the Family Jobs code.");
  }
  const snap = await admin.firestore().collection("bookings").orderBy("createdAt", "desc").get();
  const bookings = snap.docs
    .map((doc) => ({ id: doc.id, data: doc.data() || {} }))
    .filter((row) => !cancelled(row.data) && !unacceptedEnquiry(row.data))
    .map((row) => familyOperationalBooking(row.data, row.id));
  return { bookings };
});
