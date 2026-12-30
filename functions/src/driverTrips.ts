import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import * as functions from "firebase-functions/v1";
import { requireDriver } from "./driverAccess";
import { FAMILY_DEVICES, familyDeviceActive } from "./familyJobsAuthLogic";
import { assignedLegs, driverBooking, driverHubTimingField, driverPaymentSummary, hasReturnLeg, hubTimingWindowBlock, tripCharge } from "./driverTripLogic";
import { completedJourneyBlock, finalisedChargesBlock } from "./bookings/finalisedCharges";
import { familyOperationalBooking } from "./familyJobsList";
import { agreedFarePence, effectiveReceivedPence } from "./paymentAmount";
import { paymentPosition } from "./quotes/fareMath";
import { completionTimingDecision, legPickup } from "./bookings/completionTiming";

const error = (code: functions.https.FunctionsErrorCode, message: string): never => { throw new functions.https.HttpsError(code, message); };
const stamp = () => FieldValue.serverTimestamp();
function serialise(value: any): any {
  if (value?.toDate) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(serialise);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, serialise(entry)]));
  return value;
}

function applyLegCompletion(booking: Record<string, any>, leg: string, atIso: string, actorUid: string): Record<string, any> {
  const timing = completionTimingDecision({
    when: legPickup(booking, leg === "return" ? "return" : "outbound"),
    overrideReason: booking.completionOverrideReason,
  });
  if (!timing.ok) error("failed-precondition", timing.error);
  const prior = booking[leg + "Status"] || booking.status;
  if (!["confirmed", "allocated", "in_progress"].includes(prior)) error("failed-precondition", "Only a confirmed trip can be completed.");
  const override = String(booking.completionOverrideReason || "").trim();
  if (booking[leg + "Status"] === "completed") error("failed-precondition", "This leg is already completed.");
  const patch: Record<string, any> = {
    [leg + "Status"]: "completed",
    [leg + "CompletedAt"]: atIso,
    [leg + "CompletedByUid"]: actorUid,
  };
  if (override) patch.completionOverrideReason = override;
  const hasReturn = hasReturnLeg(booking);
  const other = leg === "return" ? "outbound" : "return";
  const otherStatus = booking[other + "Status"] || booking.status;
  const allDone = !hasReturn || ["completed", "cancelled"].includes(otherStatus);
  patch.status = allDone ? "completed" : "confirmed";
  patch.adminStatus = patch.status;
  patch.customerStatus = patch.status;
  return patch;
}

function applyCollectedPayment(
  booking: Record<string, any>,
  leg: string,
  requestId: string,
  actorUid: string,
  amount: number,
  method: string,
  source: string,
): Record<string, any> {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !["cash", "card", "bank transfer"].includes(method)) {
    error("invalid-argument", "Enter the payment amount and method.");
  }
  const total = agreedFarePence(booking);
  const received = effectiveReceivedPence(booking);
  if (!total || amount > Math.max(0, total - received)) {
    error("failed-precondition", "The payment exceeds the outstanding balance. Ask the office to review.");
  }
  const position = paymentPosition(total, received + amount, "");
  return {
    amountReceivedPence: Math.max(0, Math.round(Number(booking.amountReceivedPence || 0))) + amount,
    outstandingPence: position.outstandingPence,
    paymentStatus: position.stored,
    paymentMethod: method,
    lastPaymentSource: source,
    paymentEntries: (booking.paymentEntries || []).concat([{
      clientRequestId: requestId,
      leg,
      mode: "add",
      kind: "collection",
      amountPence: amount,
      method,
      at: new Date().toISOString(),
      actorUid,
      note: source === "family_jobs" ? "Recorded in Family Jobs" : "Recorded in Driver Hub",
      paidOn: new Date().toISOString().slice(0, 10),
      reason: "",
    }]),
  };
}

export const listDriverTrips = functions.https.onCall(async (data, context) => {
  const driverId = await requireDriver(context);
  const db = admin.firestore();
  const versionSnap = await db.collection("driverJobVersions").doc(driverId).get();
  const version = Number(versionSnap.data()?.version || 0);
  if (data?.version != null && Number(data.version) === version) return { unchanged: true, version };
  const snapshots = await Promise.all(["driverId", "returnDriverId"].map(field => db.collection("bookings").where(field, "==", driverId).get()));
  const rows = new Map<string, Record<string, any>>();
  const vehicleIds = new Set<string>();
  snapshots.forEach(snap => snap.docs.forEach(doc => {
    const data = doc.data();
    if ([data.status, data.adminStatus, data.customerStatus].some((value) => String(value || "") === "cancelled")) return;
    const row = driverBooking(data, driverId, doc.id);
    rows.set(doc.id, serialise(row));
    [row.vehicleId, row.returnVehicleId].filter(Boolean).forEach(value => vehicleIds.add(value));
  }));
  const driver = (await db.collection("drivers").doc(driverId).get()).data() || {};
  const vehicles = await Promise.all([...vehicleIds].map(async vehicleId => {
    const vehicle = (await db.collection("vehicles").doc(vehicleId).get()).data() || {};
    return { id: vehicleId, registration: vehicle.registration || vehicle.registrationNumber || "", make: vehicle.make || "", model: vehicle.model || "" };
  }));
  return { driverId, bookings: [...rows.values()], drivers: [{ id: driverId, name: driver.name || "Driver" }], vehicles,
    version, truncated: false };
});

export const driverTripAction = functions.https.onCall(async (data, context) => {
  const driverId = await requireDriver(context);
  const bookingId = String(data?.bookingId || "");
  const requestId = String(data?.requestId || "");
  const leg = data?.leg;
  if (!/^[\w-]{1,128}$/.test(bookingId) || !/^[\w-]{8,100}$/.test(requestId) || !["outbound", "return"].includes(leg)) error("invalid-argument", "A booking, leg and request id are required.");
  if (data?.actualFare != null && data.actualFare !== "") error("permission-denied", "Only the office can correct an agreed fare.");
  const db = admin.firestore();
  const ref = db.collection("bookings").doc(bookingId);
  const actionRef = ref.collection("driverActions").doc(requestId);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const existing = await tx.get(actionRef);
    const booking = serialise(snap.data() || {});
    if (!snap.exists || !assignedLegs(booking, driverId).includes(leg)) error("permission-denied", "This trip is not assigned to you.");
    if (existing.exists) {
      if (existing.data()?.actorUid !== context.auth!.uid) error("permission-denied", "This request belongs to another session.");
      return { duplicate: true, booking: driverBooking(booking, driverId, bookingId) };
    }
    if (Number(data.expectedRevision) !== Number(booking.revision || 0)) error("aborted", "This booking changed. Reload before saving; your changes have not been applied.");
    if (booking.status === "cancelled" || booking[leg + "Status"] === "cancelled") error("failed-precondition", "This trip is cancelled.");
    if (booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted") error("failed-precondition", "Executive availability has not been accepted.");
    booking.completionOverrideReason = String(data.completionOverrideReason || "").trim().slice(0, 300);
    const action = String(data.action || "");
    if (["finalise", "payment"].includes(action) && booking.paymentStatus === "paid" && Number(booking.amountReceivedPence || 0) === 0 && agreedFarePence(booking) > 0) error("failed-precondition", "The office must review this older paid record before any further collection.");
    const finalised = finalisedChargesBlock(booking, leg, action);
    if (finalised) error("failed-precondition", finalised);
    const completed = completedJourneyBlock(booking, leg, action, ["finalise", "payment"]);
    if (completed) error("failed-precondition", completed);
    const patch: Record<string, any> = {};
    const timingField = driverHubTimingField(action, leg);
    const reason = String(data.reason || "").trim().slice(0, 300);
    if (action === "complete_closeout") {
      const at = new Date(String(data.at || "")).getTime();
      if (!Number.isFinite(at) || at > Date.now() + 60000) error("invalid-argument", "Enter a valid event time, not a future time.");
      if (booking[leg + "DriverReadyAt"] && at < Date.parse(booking[leg + "DriverReadyAt"])) error("invalid-argument", "The finish time cannot be before the driver was ready.");
      const outcome = String(data.paymentOutcome || "");
      if (!["collected", "partly_collected", "still_due", "not_required"].includes(outcome)) {
        error("invalid-argument", "Confirm the payment outcome before completing this job.");
      }
      const summary = driverPaymentSummary(booking, leg);
      if (summary.kind === "account" && !["not_required", "still_due"].includes(outcome)) {
        error("failed-precondition", "Account jobs do not collect payment in the driver app.");
      }
      if (summary.kind === "paid" && !["not_required", "still_due"].includes(outcome)) {
        error("failed-precondition", "This booking is already paid. Complete without collecting again.");
      }
      Object.assign(patch, applyLegCompletion(booking, leg, new Date(at).toISOString(), context.auth!.uid));
      patch[leg + "PaymentOutcome"] = outcome;
      if (outcome === "collected" || outcome === "partly_collected") {
        Object.assign(patch, applyCollectedPayment(
          booking,
          leg,
          requestId,
          context.auth!.uid,
          Number(data.amountPence),
          String(data.method || ""),
          "driver_hub",
        ));
      }
    } else if (action === "job_started") {
      const at = new Date(String(data.at || "")).getTime();
      if (!Number.isFinite(at) || at > Date.now() + 60000) error("invalid-argument", "Enter a valid event time, not a future time.");
      const value = new Date(at).toISOString();
      const field = leg + "JobStartedAt";
      if (booking[field] && reason.length < 3) error("failed-precondition", "A Job Started correction needs a reason.");
      const prior = booking[leg + "Status"] || booking.status;
      if (!["confirmed", "allocated"].includes(prior) && prior !== "in_progress") error("failed-precondition", "Only a confirmed or allocated trip can be marked Job Started.");
      patch[field] = value;
      patch[leg + "Status"] = "in_progress";
      if (booking.status === "confirmed" || booking.status === "allocated") {
        patch.status = "allocated";
        patch.adminStatus = "allocated";
      }
    } else if (timingField || action === "landing" || action === "complete") {
      const at = new Date(String(data.at || "")).getTime();
      if (!Number.isFinite(at) || at > Date.now() + 60000) error("invalid-argument", "Enter a valid event time, not a future time.");
      const value = new Date(at).toISOString();
      if (action === 'complete' && booking[leg + 'DriverReadyAt'] && at < Date.parse(booking[leg + 'DriverReadyAt'])) error('invalid-argument', 'The finish time cannot be before the driver was ready.');
      if (timingField) {
        const windowBlock = hubTimingWindowBlock(booking, leg);
        if (windowBlock && !booking[timingField]) error("failed-precondition", windowBlock);
        if (booking[timingField] && reason.length < 3) error("failed-precondition", "A correction needs a reason.");
        patch[timingField] = value;
      } else if (action === "landing") {
        if (!(leg === "return" ? booking.returnAirportCollection : booking.airportCollection)) error("failed-precondition", "This is not an airport collection.");
        const prefix = leg === "return" ? "return" : "";
        const field = prefix ? "returnVerifiedLandingAt" : "verifiedLandingAt";
        if (booking[field] && reason.length < 3) error("failed-precondition", "A landing correction needs a reason.");
        const source = String(data.source || "").trim().slice(0, 160);
        if (!source) error("invalid-argument", "Record the source of the actual landing time.");
        patch[field] = value;
        patch[prefix ? "returnLandingStatus" : "landingStatus"] = "actual";
        patch[prefix ? "returnVerifiedLandingSource" : "verifiedLandingSource"] = source;
      } else {
        Object.assign(patch, applyLegCompletion(booking, leg, value, context.auth!.uid));
      }
    } else if (action === "finalise") {
      if (!booking[leg + "CompletedAt"]) error("failed-precondition", "Record the finish time first.");
      if (!booking[leg + "DriverReadyAt"]) error("failed-precondition", "Record when the driver was ready before calculating additional time.");
      const airport = leg === "return" ? booking.returnAirportCollection : booking.airportCollection;
      if (airport && !booking[leg + "PassengerReadyAt"]) error("failed-precondition", "Record the customer's ready call or message time first.");
      const fixed = Boolean(booking.waitingPolicyVersion) && ((leg === "return" ? booking.returnCollectionArrangement : booking.collectionArrangement) === "fixed_time" || (leg === "return" ? booking.returnCollectionLocationKind : booking.collectionLocationKind) === 'hotel');
      if (airport && !fixed && (!(leg === "return" ? booking.returnVerifiedLandingAt : booking.verifiedLandingAt) || (leg === 'return' ? booking.returnLandingStatus : booking.landingStatus) !== 'actual')) error("failed-precondition", "Verify the actual landing time first.");
      const excluded = Number(data.excludedMinutes || 0);
      if (!Number.isFinite(excluded) || excluded < 0 || (excluded > 0 && reason.length < 3)) error("invalid-argument", "Excluded delay needs valid minutes and a reason.");
      const chargeId = `trip-time-${leg}`;
      const charges = Array.isArray(booking.additionalCharges) ? booking.additionalCharges : [];
      if (booking[leg + "ChargesFinalisedAt"] || charges.some((row: any) => row.id === chargeId)) error("failed-precondition", "Time charges were already finalised. Ask the office to review corrections.");
      const pounds = tripCharge({ ...booking, [leg + "ExcludedMinutes"]: excluded }, leg);
      patch[leg + "ExcludedMinutes"] = excluded;
      patch[leg + "ChargesFinalisedAt"] = new Date().toISOString();
      patch.additionalCharges = charges.concat(pounds > 0 ? [{ id: chargeId, amountPence: Math.round(pounds * 100), leg, reason: `Additional ${booking.timedHire ? "hire time" : "airport waiting"} (${leg})`, at: new Date().toISOString() }] : []);
      const total = agreedFarePence({ ...booking, ...patch });
      const position = paymentPosition(total, effectiveReceivedPence(booking), "");
      patch.outstandingPence = position.outstandingPence;
      patch.paymentStatus = position.stored;
    } else if (action === "payment") {
      const timed = booking.timedHire || (leg === "return" ? booking.returnAirportCollection : booking.airportCollection);
      if (timed && !booking[leg + "ChargesFinalisedAt"]) error("failed-precondition", "Finalise the trip time charges before recording the final payment.");
      Object.assign(patch, applyCollectedPayment(booking, leg, requestId, context.auth!.uid, Number(data.amountPence), String(data.method || ""), "driver_hub"));
      const recipient = booking.hirerEmail || booking.email;
      if (recipient) tx.create(db.collection("emailJobs").doc(`driver_receipt__${bookingId}__${requestId}`), {
        bookingId, event: "payment_receipt", kind: "payment_receipt", version: requestId,
        to: recipient, subject: "Your Spires Taxis payment receipt", html: "", status: "queued", queuedAt: stamp(),
      });
    } else error("invalid-argument", "Unknown trip action.");
    patch.revision = Number(booking.revision || 0) + 1;
    patch.updatedAt = stamp();
    tx.update(ref, patch);
    tx.create(actionRef, { actorUid: context.auth!.uid, driverId, action, leg, at: stamp(), reason, paymentOutcome: data.paymentOutcome || null });
    tx.create(ref.collection("audit").doc(), { actorUid: context.auth!.uid, driverId, action: `driver_${action}`, leg, eventAt: data.at || null, reason, paymentOutcome: data.paymentOutcome || null, at: stamp() });
    const result = { ...booking, ...patch };
    delete result.updatedAt;
    return { booking: driverBooking(result, driverId, bookingId) };
  });
});

/** Family Jobs closeout: same payment and completion rules, family device auth. */
export const familyTripAction = functions.https.onCall(async (data, context) => {
  const auth = context.auth;
  if (!auth || auth.token.familyJobs !== true) error("permission-denied", "Family Jobs access required.");
  const actorUid = auth!.uid;
  const device = (await admin.firestore().collection(FAMILY_DEVICES).doc(actorUid).get()).data();
  if (!familyDeviceActive(device)) error("permission-denied", "Sign in again with the Family Jobs code.");
  const bookingId = String(data?.bookingId || "");
  const requestId = String(data?.requestId || "");
  const leg = data?.leg;
  if (!/^[\w-]{1,128}$/.test(bookingId) || !/^[\w-]{8,100}$/.test(requestId) || !["outbound", "return"].includes(leg)) {
    error("invalid-argument", "A booking, leg and request id are required.");
  }
  if (data?.actualFare != null && data.actualFare !== "") error("permission-denied", "Only the office can correct an agreed fare.");
  const db = admin.firestore();
  const ref = db.collection("bookings").doc(bookingId);
  const actionRef = ref.collection("driverActions").doc(requestId);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const existing = await tx.get(actionRef);
    const booking = serialise(snap.data() || {});
    if (!snap.exists) error("not-found", "Booking not found.");
    if (existing.exists) {
      if (existing.data()?.actorUid !== actorUid) error("permission-denied", "This request belongs to another session.");
      return { duplicate: true, booking: familyOperationalBooking(booking, bookingId) };
    }
    if (Number(data.expectedRevision) !== Number(booking.revision || 0)) error("aborted", "This booking changed. Reload before saving; your changes have not been applied.");
    if (booking.status === "cancelled" || booking[leg + "Status"] === "cancelled") error("failed-precondition", "This trip is cancelled.");
    if (booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted") error("failed-precondition", "Executive availability has not been accepted.");
    booking.completionOverrideReason = String(data.completionOverrideReason || "").trim().slice(0, 300);
    const action = String(data.action || "");
    const finalised = finalisedChargesBlock(booking, leg, action);
    if (finalised) error("failed-precondition", finalised);
    const completed = completedJourneyBlock(booking, leg, action, []);
    if (completed) error("failed-precondition", completed);
    const timingField = driverHubTimingField(action, leg);
    const reason = String(data.reason || "").trim().slice(0, 300);
    if (timingField || action === "job_started") {
      const at = new Date(String(data.at || "")).getTime();
      if (!Number.isFinite(at) || at > Date.now() + 60000) error("invalid-argument", "Enter a valid event time, not a future time.");
      const value = new Date(at).toISOString();
      const field = timingField || (leg + "JobStartedAt");
      if (timingField) {
        const windowBlock = hubTimingWindowBlock(booking, leg);
        if (windowBlock && !booking[field]) error("failed-precondition", windowBlock);
      }
      if (booking[field] && reason.length < 3) error("failed-precondition", "A correction needs a reason.");
      const patch: Record<string, any> = { [field]: value, revision: Number(booking.revision || 0) + 1, updatedAt: stamp() };
      if (action === "job_started") {
        const prior = booking[leg + "Status"] || booking.status;
        if (!["confirmed", "allocated", "in_progress"].includes(prior)) error("failed-precondition", "Only a confirmed or allocated trip can be marked Job Started.");
        patch[leg + "Status"] = "in_progress";
      }
      tx.update(ref, patch);
      tx.create(actionRef, { actorUid, familyDevice: true, action, leg, at: stamp(), reason, corrected: Boolean(booking[field]) });
      tx.create(ref.collection("audit").doc(), {
        actorUid, familyDevice: true, action: `family_${action}`, leg, eventAt: value, reason, at: stamp(),
      });
      const result = { ...booking, ...patch };
      delete result.updatedAt;
      return { booking: familyOperationalBooking(result, bookingId) };
    }
    if (action !== "complete_closeout") error("invalid-argument", "That Family Jobs action is not available.");
    const at = new Date(String(data.at || "")).getTime();
    if (!Number.isFinite(at) || at > Date.now() + 60000) error("invalid-argument", "Enter a valid event time, not a future time.");
    const outcome = String(data.paymentOutcome || "");
    if (!["collected", "partly_collected", "still_due", "not_required"].includes(outcome)) {
      error("invalid-argument", "Confirm the payment outcome before completing this job.");
    }
    const summary = driverPaymentSummary(booking, leg);
    if (summary.kind === "account" && !["not_required", "still_due"].includes(outcome)) {
      error("failed-precondition", "Account jobs do not collect payment in the driver app.");
    }
    if (summary.kind === "paid" && !["not_required", "still_due"].includes(outcome)) {
      error("failed-precondition", "This booking is already paid. Complete without collecting again.");
    }
    const patch: Record<string, any> = applyLegCompletion(booking, leg, new Date(at).toISOString(), actorUid);
    patch[leg + "PaymentOutcome"] = outcome;
    if (outcome === "collected" || outcome === "partly_collected") {
      Object.assign(patch, applyCollectedPayment(booking, leg, requestId, actorUid, Number(data.amountPence), String(data.method || ""), "family_jobs"));
    }
    patch.revision = Number(booking.revision || 0) + 1;
    patch.updatedAt = stamp();
    tx.update(ref, patch);
    tx.create(actionRef, { actorUid, familyDevice: true, action, leg, at: stamp(), paymentOutcome: outcome });
    tx.create(ref.collection("audit").doc(), {
      actorUid,
      familyDevice: true,
      action: `family_${action}`,
      leg,
      eventAt: data.at || null,
      paymentOutcome: outcome,
      at: stamp(),
    });
    const result = { ...booking, ...patch };
    delete result.updatedAt;
    return { booking: familyOperationalBooking(result, bookingId) };
  });
});

/** Invalidate each affected driver's private list without repeatedly reading every booking. */
export async function touchDriverJobVersions(before: Record<string, any> | null, after: Record<string, any>): Promise<void> {
 const ids = new Set([before?.driverId,before?.returnDriverId,after.driverId,after.returnDriverId].filter(value => typeof value === 'string' && value && !value.includes('/')));
 await Promise.all([...ids].map(driverId => admin.firestore().collection('driverJobVersions').doc(driverId).set({version:FieldValue.increment(1),updatedAt:stamp()},{merge:true})));
}
