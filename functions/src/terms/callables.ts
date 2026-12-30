import { readAttribution } from "../marketing/attribution";
import { customerSubmission } from "../bookings/submission";
import { measurementWithdrawn } from "../marketing/consent";
import { createHash, randomBytes } from "crypto";
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { cotswoldsRequest } from "../cotswoldsPolicy";
import { collectionTerms, requestFollowUpText, resolveQuoteReturn } from "../bookings/guestRequest";
import { enterEnquiryQueue, otherEnquiryCountFor } from "../bookings/enquiryQueueHandlers";
import { customerRav4Request, readJourneyCounts } from "../bookings/vehicleExtras";
import { savedAccountBilling } from "../bookings/paymentMethod";
import * as functions from "firebase-functions/v1";
import { escapeHtml } from "../driverReminderEmail";
import { sendHtmlEmail } from "../quotes/emails";
import { isQuoteAdmin } from "../quotes/quoteWorkflow";
import {
  CURRENT_BOOKING_TERMS,
  TERMS_ACCEPT_PAGE,
  onlineTermsAcceptance,
  validateStaffTermsReport,
} from "./bookingTerms";
import { placeRecord } from "../locations/placeRecord";
import { applyStopEnds, hasExtraStops, OPEN_RETURN_NOTICE, readStops, validateStops } from "../bookings/journeyStops";
import { assessExecutiveBooking, isExecutiveVehicle } from "../quotes/executiveService";
import { sohoFarmhouseFare } from "../quotes/sohoFare";
import { estelleManorFare } from "../quotes/estelleFare";
import { normaliseCustomerPaymentMethod } from "../bookings/customerPaymentMethod";
import {
  buildRav4Upgrade,
  confirmRav4Upgrade,
  recordRav4SubstitutionRefund,
  requestedRav4Upgrade,
  type Rav4UpgradeRecord,
} from "../rav4Upgrade";

const db = () => admin.firestore();

function httpsError(code: functions.https.FunctionsErrorCode, message: string): functions.https.HttpsError {
  return new functions.https.HttpsError(code, message);
}

function requireAdmin(context: functions.https.CallableContext): string {
  if (!context.auth) throw httpsError("unauthenticated", "Sign in required.");
  const email = String(context.auth.token.email || "");
  if (!isQuoteAdmin(email)) throw httpsError("permission-denied", "Admin access required.");
  return email.trim().toLowerCase();
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function audit(bookingId: string, action: string, actor: string, extra: Record<string, unknown> = {}) {
  await db().collection("bookings").doc(bookingId).collection("audit").add({
    action,
    actor,
    at: FieldValue.serverTimestamp(),
    ...extra,
  });
}

function setCors(res: functions.Response) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type");
}

export const createCustomerBooking = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw httpsError("unauthenticated", "You must be logged in to create a booking.");
  const decision = onlineTermsAcceptance({
    termsAccepted: data?.termsAccepted,
    termsVersion: data?.termsVersion,
    channel: "customer_portal",
  });
  if (!decision.ok) throw httpsError("failed-precondition", decision.error);

  const dateTime = str(data?.dateTime);
  const vehicleType = str(data?.vehicleType);
  const customerSnap = await db().collection("customers").doc(context.auth.uid).get();
  const accountBilling = savedAccountBilling(customerSnap.data());
  let paymentMethod = accountBilling;
  if (!paymentMethod) {
    const paymentChoice = normaliseCustomerPaymentMethod(data?.paymentMethod);
    if (!paymentChoice.ok) throw httpsError("invalid-argument", paymentChoice.error);
    paymentMethod = paymentChoice.method;
  }
  const stops = readStops(data || {}, "stops", str(data?.pickup), str(data?.destination));
  const stopError = validateStops(stops);
  if (stopError) throw httpsError("invalid-argument", stopError);
  const ends = applyStopEnds(stops);
  if (!ends.pickup || !ends.destination || !dateTime || !vehicleType) {
    throw httpsError("invalid-argument", "Pickup, destination, date and vehicle are required.");
  }
  const bookingType = str(data?.bookingType) === "return" ? "return" : "one_way";
  const returnStops = bookingType === "return" ? readStops(data || {}, "returnStops", str(data?.returnPickupLocation), str(data?.returnDestination)) : [];
  const returnEnds = applyStopEnds(returnStops);
  if (bookingType === "return") {
    const returnStopError = validateStops(returnStops);
    if (returnStopError) throw httpsError("invalid-argument", `Return: ${returnStopError}`);
  }
  const resolvedReturn = resolveQuoteReturn({ ...(data || {}), bookingType }, dateTime);
  if (!resolvedReturn.ok) throw httpsError("invalid-argument", resolvedReturn.error);
  const { openReturn, returnDate, returnWhen, returnLandingTime, returnTimeToBeConfirmed } = resolvedReturn.value;
  const counts = readJourneyCounts({
    vehicleType: vehicleType === "8_seater" || vehicleType === "executive" ? vehicleType : "standard",
    bookingType,
    passengers: data?.passengers,
    luggage: data?.luggage,
    returnPassengers: data?.returnPassengers,
    returnLuggage: data?.returnLuggage,
    reuseOutboundCounts: data?.reuseOutboundCounts,
  });
  if (!counts.ok) throw httpsError("invalid-argument", counts.error);
  const passengers = Number(counts.fields.passengers);
  const executive = isExecutiveVehicle(vehicleType)
    ? assessExecutiveBooking({
        passengers: Number(data?.passengers),
        bookingType,
        journeyType: str(data?.journeyType),
        pickup: ends.pickup,
        destination: ends.destination,
        stops,
        returnPickup: returnEnds.pickup,
        returnDestination: returnEnds.destination,
        returnStops,
      })
    : null;
  if (executive && !executive.ok) throw httpsError("invalid-argument", executive.error);
  if (vehicleType !== "standard" && vehicleType !== "8_seater" && !executive) {
    throw httpsError("invalid-argument", "Please choose a Standard Car or an 8 Seater.");
  }
  let submission;
  try { submission = customerSubmission(context.auth.uid, data || {}); }
  catch { throw httpsError("invalid-argument", "Invalid submission identifier."); }
  const { bookingId, fingerprint } = submission;
  const ref = bookingId ? db().collection("bookings").doc(bookingId) : db().collection("bookings").doc();
  const email = str(context.auth.token.email);
  const hire = cotswoldsRequest(data || {}, dateTime, vehicleType, Date.now());
  if (!hire.ok) throw httpsError("invalid-argument", hire.error);
  const collection = collectionTerms(data || {}, data?.airportCollection === true, bookingType === "return" && data?.returnAirportCollection === true, Date.now(), {
    outboundDate: dateTime.slice(0, 10),
    returnDate,
    outboundPlace: ends.pickup,
    returnPlace: returnEnds.pickup,
    returnClockSet: Boolean(returnWhen),
  });
  if (!collection.ok) throw httpsError("invalid-argument", collection.error);
  const record = {
    uid: context.auth.uid,
    submissionFingerprint: fingerprint,
    name: str(data?.name) || email.split("@")[0] || "Customer",
    email,
    phone: str(data?.phone),
    pickup: ends.pickup,
    pickupLocation: ends.pickup,
    destination: ends.destination,
    stops,
    extraStops: hasExtraStops(stops) || hasExtraStops(returnStops),
    ...(placeRecord(data?.pickupPlace || ends.pickupPlace, ends.pickup) ? { pickupPlace: placeRecord(data?.pickupPlace || ends.pickupPlace, ends.pickup) } : {}),
    ...(placeRecord(data?.destinationPlace || ends.destinationPlace, ends.destination) ? { destinationPlace: placeRecord(data?.destinationPlace || ends.destinationPlace, ends.destination) } : {}),
    dateTime,
    ...counts.fields,
    luggageNote: str(data?.luggageNote).slice(0, 500),
    specialRequirements: str(data?.specialRequirements).slice(0, 2000),
    bookingType,
    returnTrip: bookingType === "return",
    returnDateTime: bookingType === "return" ? returnWhen : "",
    returnPickupTime: bookingType === "return" ? returnWhen : "",
    returnDate: bookingType === "return" ? returnDate : "",
    openReturn,
    returnNoticeNote: bookingType === "return" ? str(data?.returnNoticeNote).slice(0, 400) : "",
    openReturnNotice: openReturn ? OPEN_RETURN_NOTICE : "",
    returnStops: bookingType === "return" ? returnStops : [],
    returnPickupLocation: bookingType === "return" ? returnEnds.pickup : "",
    returnDestination: bookingType === "return" ? returnEnds.destination : "",
    airportCollection: data?.airportCollection === true,
    returnAirportCollection: bookingType === "return" && data?.returnAirportCollection === true,
    returnFlightNumber:
      bookingType === "return" && data?.returnAirportCollection === true ? str(data?.returnFlightNumber) : "",
    returnLandingTime: bookingType === "return" ? returnLandingTime : "",
    returnTimeToBeConfirmed: bookingType === "return" && returnTimeToBeConfirmed,
    requestFollowUp: requestFollowUpText({
      returnTimeToBeConfirmed: bookingType === "return" && returnTimeToBeConfirmed,
      flightDetailsToFollow: collection.fields.flightDetailsToFollow === true,
      returnFlightDetailsToFollow: collection.fields.returnFlightDetailsToFollow === true,
    }),
    notes: str(data?.notes).slice(0, 2000),
    paymentMethod,
    paymentStatus: "pending",
    vehicleType,
    source: "customer_app",
    marketingAttribution: readAttribution(data?.marketingAttribution),
    createdByFunction: true,
    depositRequired: false,
    depositStatus: "not_required",
    flightNumber: data?.airportCollection === true ? str(data?.flightNumber) : "",
    terminal: data?.airportCollection === true ? str(data?.terminal) : "",
    ...customerRav4Request({
      vehicleType,
      bookingType,
      requested: data?.rav4UpgradeRequested === true || data?.rav4UpgradeRequested === "yes",
      dateTime,
      returnDateTime: bookingType === "return" ? returnWhen : "",
      pickup: ends.pickup,
      destination: ends.destination,
    }),
    ...(() => {
      const rav4 = data?.rav4UpgradeRequested === true || data?.rav4UpgradeRequested === "yes"
        ? requestedRav4Upgrade(vehicleType, bookingType, ends.pickup, ends.destination)
        : null;
      return rav4 ? { rav4Upgrade: rav4 } : {};
    })(),
    status: "pending",
    customerStatus: "pending",
    adminStatus: "pending",
    awaitingStaffResponse: true,
    revision: 1,
    ...(executive && executive.ok ? executive.fields : {}),
    ...(() => {
      const soho = sohoFarmhouseFare({ pickup: ends.pickup, destination: ends.destination, vehicleType, bookingType, stops });
      if (soho && soho.amount != null) return { sohoSuggestedFarePounds: soho.amount, sohoFareKind: soho.kind };
      const estelle = estelleManorFare({ pickup: ends.pickup, destination: ends.destination, vehicleType, bookingType, stops });
      return estelle && estelle.amount != null ? { estelleSuggestedFarePounds: estelle.amount, estelleFareKind: estelle.kind } : {};
    })(),
    ...hire.fields,
    ...collection.fields,
    termsAccepted: true,
    termsVersion: decision.version,
    termsAcceptedAt: FieldValue.serverTimestamp(),
    acceptanceMethod: "customer_portal",
    createdAt: FieldValue.serverTimestamp(),
  };
  const duplicate = await db().runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (existing.exists) {
      if (existing.data()?.submissionFingerprint !== fingerprint) throw httpsError('failed-precondition', 'This request was already saved with different details. Review your existing booking before making another request.');
      return true;
    }
    if(record.marketingAttribution && await measurementWithdrawn(record.marketingAttribution,context.auth!.uid,tx)) record.marketingAttribution=null;
    tx.create(ref, record);
    tx.create(ref.collection('audit').doc('terms_accepted'), {
      action: 'terms_accepted', actor: email || context.auth!.uid,
      at: FieldValue.serverTimestamp(),
      termsVersion: decision.version, acceptanceMethod: 'customer_portal',
    });
    return false;
  });
  try {
    await enterEnquiryQueue(ref.id);
  } catch (err) {
    functions.logger.error("enquiry queue update failed", err);
  }
  let otherEnquiries: number | null = null;
  try {
    otherEnquiries = await otherEnquiryCountFor(ref.id);
  } catch (err) {
    functions.logger.error("enquiry queue count failed", err);
  }
  return {
    ok: true,
    bookingId: ref.id,
    duplicate,
    ...(otherEnquiries == null ? {} : { otherEnquiries }),
    ...(executive && executive.ok ? { serviceType: "executive", airport: "heathrow" } : {}),
  };
});

export const recordStaffTermsAcceptance = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const bookingId = str(data?.bookingId);
  if (!bookingId) throw httpsError("invalid-argument", "A booking is required.");
  const report = validateStaffTermsReport({
    acceptanceMethod: str(data?.acceptanceMethod),
    acceptedAtLocal: str(data?.acceptedAtLocal),
    note: str(data?.note),
    nowMs: Date.now(),
  });
  if (!report.ok) throw httpsError("invalid-argument", report.error);
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const existing = snap.data() || {};
  if (existing.termsAccepted === true && existing.termsVersion) {
    throw httpsError("failed-precondition", "Acceptance is already recorded for this booking.");
  }
  await ref.set(
    {
      termsAccepted: true,
      termsVersion: CURRENT_BOOKING_TERMS.version,
      termsAcceptedAt: admin.firestore.Timestamp.fromMillis(report.acceptedAtMs),
      termsAcceptanceRecordedAt: FieldValue.serverTimestamp(),
      termsAcceptanceRecordedBy: actor,
      termsAcceptanceNote: report.note.slice(0, 1000),
      acceptanceMethod: report.method,
      revision: FieldValue.increment(1),
    },
    { merge: true }
  );
  await audit(bookingId, "terms_acceptance_recorded", actor, {
    termsVersion: CURRENT_BOOKING_TERMS.version,
    acceptanceMethod: report.method,
    acceptedAtMs: report.acceptedAtMs,
  });
  return {
    ok: true,
    termsVersion: CURRENT_BOOKING_TERMS.version,
    termsUrl: CURRENT_BOOKING_TERMS.url,
    acceptanceMethod: report.method,
  };
});

export const createTermsAcceptanceLink = functions.runWith({ secrets: ["SPIRES_SMTP_CONFIG"] }).https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const bookingId = str(data?.bookingId);
  if (!bookingId) throw httpsError("invalid-argument", "A booking is required.");
  const snap = await db().collection("bookings").doc(bookingId).get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const booking = snap.data() || {};
  if (booking.termsAccepted === true && booking.termsVersion) {
    throw httpsError("failed-precondition", "Acceptance is already recorded for this booking.");
  }
  const token = randomBytes(32).toString("base64url");
  const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + 14 * 24 * 60 * 60 * 1000);
  await db().collection("termsTokens").doc(hashToken(token)).set({
    bookingId,
    termsVersion: CURRENT_BOOKING_TERMS.version,
    expiresAt,
    createdBy: actor,
    createdAt: FieldValue.serverTimestamp(),
  });
  const url = `${TERMS_ACCEPT_PAGE}?t=${encodeURIComponent(token)}`;
  let emailed = false;
  let emailError = "";
  if (data?.sendEmail === true) {
    const to = str(booking.email) || str(booking.hirerEmail);
    if (!to) {
      emailError = "This booking has no email address. Copy the link instead.";
    } else {
      try {
        const name = escapeHtml(str(booking.name) || str(booking.hirerName) || "Customer");
        const reference = escapeHtml(str(booking.bookingNumber) || bookingId);
        await sendHtmlEmail({
          to,
          subject: `Spires Taxis terms for booking ${reference}`,
          html: `<div style="font-family:Georgia,serif;color:#1a2332;background:#f4f7fa;padding:24px;">
            <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e4e9ef;border-radius:12px;padding:24px;">
              <p style="margin:0 0 8px;color:#b8956a;font-size:13px;">SPIRES TAXIS</p>
              <h1 style="color:#002147;font-size:22px;">Please review the terms</h1>
              <p>Dear ${name},</p>
              <p>Booking reference <strong>${reference}</strong>. This message does not confirm the booking and it does not record your agreement.</p>
              <p>Please read <a href="${CURRENT_BOOKING_TERMS.url}">Terms and Conditions version ${CURRENT_BOOKING_TERMS.version}</a>, then use the button below if you agree.</p>
              <p><a href="${url}" style="background:#002147;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;display:inline-block;">Review and agree</a></p>
            </div>
          </div>`,
        });
        emailed = true;
      } catch (err) {
        emailError = err instanceof Error ? err.message : "The email could not be sent.";
      }
    }
  }
  await audit(bookingId, "terms_link_created", actor, { termsVersion: CURRENT_BOOKING_TERMS.version, emailed });
  return { ok: true, url, termsUrl: CURRENT_BOOKING_TERMS.url, emailed, emailError };
});

function publicTermsView(booking: FirebaseFirestore.DocumentData, bookingId: string) {
  return {
    bookingId,
    bookingNumber: str(booking.bookingNumber),
    pickup: str(booking.pickup) || str(booking.pickupLocation),
    destination: str(booking.destination),
    when: str(booking.dateTime) || str(booking.pickupTime),
    termsAccepted: booking.termsAccepted === true,
    termsVersion: booking.termsAccepted === true ? str(booking.termsVersion) : "",
    termsUrl: CURRENT_BOOKING_TERMS.url,
    publishedVersion: CURRENT_BOOKING_TERMS.version,
  };
}

export const acceptTermsPublic = functions.https.onRequest(async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "Use POST." });
    return;
  }
  try {
    const body = req.body || {};
    const token = str(body.token);
    const action = str(body.action) || "view";
    if (!token) {
      res.status(400).json({ error: "An acceptance link is required." });
      return;
    }
    const tokenRef = db().collection("termsTokens").doc(hashToken(token));
    const tokenSnap = await tokenRef.get();
    if (!tokenSnap.exists) {
      res.status(403).json({ error: "This link is not valid." });
      return;
    }
    const tokenRow = tokenSnap.data() || {};
    const expires = tokenRow.expiresAt?.toMillis?.() || 0;
    if (!expires || expires < Date.now()) {
      res.status(403).json({ error: "This link has expired." });
      return;
    }
    if (str(tokenRow.termsVersion) !== CURRENT_BOOKING_TERMS.version) {
      res.status(403).json({ error: "These terms have been updated. Please ask us for a new link." });
      return;
    }
    const bookingRef = db().collection("bookings").doc(str(tokenRow.bookingId));
    const bookingSnap = await bookingRef.get();
    if (!bookingSnap.exists) {
      res.status(404).json({ error: "Booking not found." });
      return;
    }
    const booking = bookingSnap.data() || {};
    if (action === "view") {
      res.json({ ok: true, booking: publicTermsView(booking, bookingSnap.id) });
      return;
    }
    if (action !== "accept") {
      res.status(400).json({ error: "Unknown action." });
      return;
    }
    if (body.termsAccepted !== true) {
      res.status(400).json({ error: "Please agree to the Terms and Conditions." });
      return;
    }
    if (booking.status === "cancelled") {
      res.status(400).json({ error: "This booking is cancelled." });
      return;
    }
    if (booking.termsAccepted === true && str(booking.termsVersion) === CURRENT_BOOKING_TERMS.version) {
      res.json({ ok: true, already: true, booking: publicTermsView(booking, bookingSnap.id) });
      return;
    }
    await bookingRef.set(
      {
        termsAccepted: true,
        termsVersion: CURRENT_BOOKING_TERMS.version,
        termsAcceptedAt: FieldValue.serverTimestamp(),
        termsAcceptanceRecordedAt: FieldValue.serverTimestamp(),
        acceptanceMethod: "terms_link",
        revision: FieldValue.increment(1),
      },
      { merge: true }
    );
    await audit(bookingSnap.id, "terms_accepted", "terms_link", { termsVersion: CURRENT_BOOKING_TERMS.version });
    const fresh = await bookingRef.get();
    res.json({ ok: true, already: false, booking: publicTermsView(fresh.data() || {}, fresh.id) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not record agreement.";
    res.status(400).json({ error: message });
  }
});

export const setRav4UpgradeStatus = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const bookingId = str(data?.bookingId);
  const action = str(data?.action);
  if (!bookingId) throw httpsError("invalid-argument", "A booking is required.");
  if (action !== "confirm" && action !== "substitution_refund") {
    throw httpsError("invalid-argument", "Choose confirm or substitution_refund.");
  }
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const booking = snap.data() || {};
  const existing = (booking.rav4Upgrade as Rav4UpgradeRecord | undefined) || buildRav4Upgrade({
    vehicleType: str(booking.vehicleType),
    bookingType: str(booking.bookingType),
    requested: true,
    status: "requested",
  });
  if (!existing) throw httpsError("failed-precondition", "This booking has no RAV4 upgrade request.");
  const at = new Date().toISOString();
  const next =
    action === "confirm"
      ? confirmRav4Upgrade(existing, actor, at)
      : recordRav4SubstitutionRefund(existing, str(data?.note), at);
  if (!next) throw httpsError("failed-precondition", "That RAV4 upgrade action is not available for this booking.");
  await ref.set(
    {
      rav4Upgrade: next,
      revision: FieldValue.increment(1),
    },
    { merge: true }
  );
  await audit(bookingId, action === "confirm" ? "rav4_upgrade_confirmed" : "rav4_upgrade_substitution_refund", actor, {
    feePounds: next.feePounds,
    status: next.status,
  });
  return { ok: true, rav4Upgrade: next };
});
