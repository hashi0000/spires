"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.setRav4UpgradeStatus = exports.acceptTermsPublic = exports.createTermsAcceptanceLink = exports.recordStaffTermsAcceptance = exports.createCustomerBooking = void 0;
const attribution_1 = require("../marketing/attribution");
const submission_1 = require("../bookings/submission");
const consent_1 = require("../marketing/consent");
const crypto_1 = require("crypto");
const admin = __importStar(require("firebase-admin"));
const cotswoldsPolicy_1 = require("../cotswoldsPolicy");
const guestRequest_1 = require("../bookings/guestRequest");
const vehicleExtras_1 = require("../bookings/vehicleExtras");
const paymentMethod_1 = require("../bookings/paymentMethod");
const functions = __importStar(require("firebase-functions/v1"));
const driverReminderEmail_1 = require("../driverReminderEmail");
const emails_1 = require("../quotes/emails");
const quoteWorkflow_1 = require("../quotes/quoteWorkflow");
const bookingTerms_1 = require("./bookingTerms");
const placeRecord_1 = require("../locations/placeRecord");
const journeyStops_1 = require("../bookings/journeyStops");
const executiveService_1 = require("../quotes/executiveService");
const sohoFare_1 = require("../quotes/sohoFare");
const estelleFare_1 = require("../quotes/estelleFare");
const customerPaymentMethod_1 = require("../bookings/customerPaymentMethod");
const rav4Upgrade_1 = require("../rav4Upgrade");
const db = () => admin.firestore();
function httpsError(code, message) {
    return new functions.https.HttpsError(code, message);
}
function requireAdmin(context) {
    if (!context.auth)
        throw httpsError("unauthenticated", "Sign in required.");
    const email = String(context.auth.token.email || "");
    if (!(0, quoteWorkflow_1.isQuoteAdmin)(email))
        throw httpsError("permission-denied", "Admin access required.");
    return email.trim().toLowerCase();
}
function str(value) {
    return typeof value === "string" ? value.trim() : "";
}
function hashToken(token) {
    return (0, crypto_1.createHash)("sha256").update(token).digest("hex");
}
async function audit(bookingId, action, actor, extra = {}) {
    await db().collection("bookings").doc(bookingId).collection("audit").add({
        action,
        actor,
        at: admin.firestore.FieldValue.serverTimestamp(),
        ...extra,
    });
}
function setCors(res) {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type");
}
exports.createCustomerBooking = functions.https.onCall(async (data, context) => {
    if (!context.auth)
        throw httpsError("unauthenticated", "You must be logged in to create a booking.");
    const decision = (0, bookingTerms_1.onlineTermsAcceptance)({
        termsAccepted: data?.termsAccepted,
        termsVersion: data?.termsVersion,
        channel: "customer_portal",
    });
    if (!decision.ok)
        throw httpsError("failed-precondition", decision.error);
    const dateTime = str(data?.dateTime);
    const vehicleType = str(data?.vehicleType);
    const customerSnap = await db().collection("customers").doc(context.auth.uid).get();
    const accountBilling = (0, paymentMethod_1.savedAccountBilling)(customerSnap.data());
    let paymentMethod = accountBilling;
    if (!paymentMethod) {
        const paymentChoice = (0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)(data?.paymentMethod);
        if (!paymentChoice.ok)
            throw httpsError("invalid-argument", paymentChoice.error);
        paymentMethod = paymentChoice.method;
    }
    const stops = (0, journeyStops_1.readStops)(data || {}, "stops", str(data?.pickup), str(data?.destination));
    const stopError = (0, journeyStops_1.validateStops)(stops);
    if (stopError)
        throw httpsError("invalid-argument", stopError);
    const ends = (0, journeyStops_1.applyStopEnds)(stops);
    if (!ends.pickup || !ends.destination || !dateTime || !vehicleType) {
        throw httpsError("invalid-argument", "Pickup, destination, date and vehicle are required.");
    }
    const bookingType = str(data?.bookingType) === "return" ? "return" : "one_way";
    const openReturn = bookingType === "return" && data?.openReturn === true;
    const returnStops = bookingType === "return" ? (0, journeyStops_1.readStops)(data || {}, "returnStops", str(data?.returnPickupLocation), str(data?.returnDestination)) : [];
    const returnEnds = (0, journeyStops_1.applyStopEnds)(returnStops);
    const returnDate = str(data?.returnDate) || str(data?.returnPickupTime).slice(0, 10);
    const returnWhen = openReturn ? "" : str(data?.returnPickupTime);
    if (bookingType === "return") {
        const returnStopError = (0, journeyStops_1.validateStops)(returnStops);
        if (returnStopError)
            throw httpsError("invalid-argument", `Return: ${returnStopError}`);
        if (!returnDate)
            throw httpsError("invalid-argument", "Return bookings need a return date.");
        if (!openReturn && !returnWhen) {
            throw httpsError("invalid-argument", "Enter the return pickup time, or choose return time to be confirmed.");
        }
        const outboundDate = dateTime.slice(0, 10);
        if (openReturn && outboundDate && returnDate < outboundDate) {
            throw httpsError("invalid-argument", "The return date needs to be the same day as the outward journey, or later.");
        }
        if (!openReturn && returnWhen && returnWhen < dateTime) {
            throw httpsError("invalid-argument", "The return needs to be at the same time as the outward journey, or later.");
        }
    }
    const counts = (0, vehicleExtras_1.readJourneyCounts)({
        vehicleType: vehicleType === "8_seater" || vehicleType === "executive" ? vehicleType : "standard",
        bookingType,
        passengers: data?.passengers,
        luggage: data?.luggage,
        returnPassengers: data?.returnPassengers,
        returnLuggage: data?.returnLuggage,
        reuseOutboundCounts: data?.reuseOutboundCounts,
    });
    if (!counts.ok)
        throw httpsError("invalid-argument", counts.error);
    const passengers = Number(counts.fields.passengers);
    const executive = (0, executiveService_1.isExecutiveVehicle)(vehicleType)
        ? (0, executiveService_1.assessExecutiveBooking)({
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
    if (executive && !executive.ok)
        throw httpsError("invalid-argument", executive.error);
    if (vehicleType !== "standard" && vehicleType !== "8_seater" && !executive) {
        throw httpsError("invalid-argument", "Please choose a Standard Car or an 8 Seater.");
    }
    let submission;
    try {
        submission = (0, submission_1.customerSubmission)(context.auth.uid, data || {});
    }
    catch {
        throw httpsError("invalid-argument", "Invalid submission identifier.");
    }
    const { bookingId, fingerprint } = submission;
    const ref = bookingId ? db().collection("bookings").doc(bookingId) : db().collection("bookings").doc();
    const email = str(context.auth.token.email);
    const hire = (0, cotswoldsPolicy_1.cotswoldsRequest)(data || {}, dateTime, vehicleType, Date.now());
    if (!hire.ok)
        throw httpsError("invalid-argument", hire.error);
    const collection = (0, guestRequest_1.collectionTerms)(data || {}, data?.airportCollection === true, bookingType === 'return' && data?.returnAirportCollection === true, Date.now());
    if (!collection.ok)
        throw httpsError("invalid-argument", collection.error);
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
        extraStops: (0, journeyStops_1.hasExtraStops)(stops) || (0, journeyStops_1.hasExtraStops)(returnStops),
        ...((0, placeRecord_1.placeRecord)(data?.pickupPlace || ends.pickupPlace, ends.pickup) ? { pickupPlace: (0, placeRecord_1.placeRecord)(data?.pickupPlace || ends.pickupPlace, ends.pickup) } : {}),
        ...((0, placeRecord_1.placeRecord)(data?.destinationPlace || ends.destinationPlace, ends.destination) ? { destinationPlace: (0, placeRecord_1.placeRecord)(data?.destinationPlace || ends.destinationPlace, ends.destination) } : {}),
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
        openReturnNotice: openReturn ? journeyStops_1.OPEN_RETURN_NOTICE : "",
        returnStops: bookingType === "return" ? returnStops : [],
        returnPickupLocation: bookingType === "return" ? returnEnds.pickup : "",
        returnDestination: bookingType === "return" ? returnEnds.destination : "",
        airportCollection: data?.airportCollection === true,
        returnAirportCollection: bookingType === "return" && data?.returnAirportCollection === true,
        returnFlightNumber: bookingType === "return" && data?.returnAirportCollection === true ? str(data?.returnFlightNumber) : "",
        notes: str(data?.notes).slice(0, 2000),
        paymentMethod,
        paymentStatus: "pending",
        vehicleType,
        source: "customer_app",
        marketingAttribution: (0, attribution_1.readAttribution)(data?.marketingAttribution),
        createdByFunction: true,
        depositRequired: false,
        depositStatus: "not_required",
        flightNumber: data?.airportCollection === true ? str(data?.flightNumber) : "",
        terminal: data?.airportCollection === true ? str(data?.terminal) : "",
        ...(() => {
            const rav4 = data?.rav4UpgradeRequested === true || data?.rav4UpgradeRequested === "yes"
                ? (0, rav4Upgrade_1.requestedRav4Upgrade)(vehicleType, bookingType, ends.pickup, ends.destination)
                : null;
            return rav4 ? { rav4Upgrade: rav4 } : {};
        })(),
        status: "pending",
        customerStatus: "pending",
        adminStatus: "pending",
        revision: 1,
        ...(executive && executive.ok ? executive.fields : {}),
        ...(() => {
            const soho = (0, sohoFare_1.sohoFarmhouseFare)({ pickup: ends.pickup, destination: ends.destination, vehicleType, bookingType, stops });
            if (soho && soho.amount != null)
                return { sohoSuggestedFarePounds: soho.amount, sohoFareKind: soho.kind };
            const estelle = (0, estelleFare_1.estelleManorFare)({ pickup: ends.pickup, destination: ends.destination, vehicleType, bookingType, stops });
            return estelle && estelle.amount != null ? { estelleSuggestedFarePounds: estelle.amount, estelleFareKind: estelle.kind } : {};
        })(),
        ...hire.fields,
        ...collection.fields,
        termsAccepted: true,
        termsVersion: decision.version,
        termsAcceptedAt: admin.firestore.FieldValue.serverTimestamp(),
        acceptanceMethod: "customer_portal",
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    const duplicate = await db().runTransaction(async (tx) => {
        const existing = await tx.get(ref);
        if (existing.exists) {
            if (existing.data()?.submissionFingerprint !== fingerprint)
                throw httpsError('failed-precondition', 'This request was already saved with different details. Review your existing booking before making another request.');
            return true;
        }
        if (record.marketingAttribution && await (0, consent_1.measurementWithdrawn)(record.marketingAttribution, context.auth.uid, tx))
            record.marketingAttribution = null;
        tx.create(ref, record);
        tx.create(ref.collection('audit').doc('terms_accepted'), {
            action: 'terms_accepted', actor: email || context.auth.uid,
            at: admin.firestore.FieldValue.serverTimestamp(),
            termsVersion: decision.version, acceptanceMethod: 'customer_portal',
        });
        return false;
    });
    return {
        ok: true,
        bookingId: ref.id,
        duplicate,
        ...(executive && executive.ok ? { serviceType: "executive", airport: "heathrow" } : {}),
    };
});
exports.recordStaffTermsAcceptance = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const bookingId = str(data?.bookingId);
    if (!bookingId)
        throw httpsError("invalid-argument", "A booking is required.");
    const report = (0, bookingTerms_1.validateStaffTermsReport)({
        acceptanceMethod: str(data?.acceptanceMethod),
        acceptedAtLocal: str(data?.acceptedAtLocal),
        note: str(data?.note),
        nowMs: Date.now(),
    });
    if (!report.ok)
        throw httpsError("invalid-argument", report.error);
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const existing = snap.data() || {};
    if (existing.termsAccepted === true && existing.termsVersion) {
        throw httpsError("failed-precondition", "Acceptance is already recorded for this booking.");
    }
    await ref.set({
        termsAccepted: true,
        termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
        termsAcceptedAt: admin.firestore.Timestamp.fromMillis(report.acceptedAtMs),
        termsAcceptanceRecordedAt: admin.firestore.FieldValue.serverTimestamp(),
        termsAcceptanceRecordedBy: actor,
        termsAcceptanceNote: report.note.slice(0, 1000),
        acceptanceMethod: report.method,
        revision: admin.firestore.FieldValue.increment(1),
    }, { merge: true });
    await audit(bookingId, "terms_acceptance_recorded", actor, {
        termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
        acceptanceMethod: report.method,
        acceptedAtMs: report.acceptedAtMs,
    });
    return {
        ok: true,
        termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
        termsUrl: bookingTerms_1.CURRENT_BOOKING_TERMS.url,
        acceptanceMethod: report.method,
    };
});
exports.createTermsAcceptanceLink = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const bookingId = str(data?.bookingId);
    if (!bookingId)
        throw httpsError("invalid-argument", "A booking is required.");
    const snap = await db().collection("bookings").doc(bookingId).get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    if (booking.termsAccepted === true && booking.termsVersion) {
        throw httpsError("failed-precondition", "Acceptance is already recorded for this booking.");
    }
    const token = (0, crypto_1.randomBytes)(32).toString("base64url");
    const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + 14 * 24 * 60 * 60 * 1000);
    await db().collection("termsTokens").doc(hashToken(token)).set({
        bookingId,
        termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
        expiresAt,
        createdBy: actor,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    const url = `${bookingTerms_1.TERMS_ACCEPT_PAGE}?t=${encodeURIComponent(token)}`;
    let emailed = false;
    let emailError = "";
    if (data?.sendEmail === true) {
        const to = str(booking.email) || str(booking.hirerEmail);
        if (!to) {
            emailError = "This booking has no email address. Copy the link instead.";
        }
        else {
            try {
                const name = (0, driverReminderEmail_1.escapeHtml)(str(booking.name) || str(booking.hirerName) || "Customer");
                const reference = (0, driverReminderEmail_1.escapeHtml)(str(booking.bookingNumber) || bookingId);
                await (0, emails_1.sendHtmlEmail)({
                    to,
                    subject: `Spires Taxis terms for booking ${reference}`,
                    html: `<div style="font-family:Georgia,serif;color:#1a2332;background:#f4f7fa;padding:24px;">
            <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e4e9ef;border-radius:12px;padding:24px;">
              <p style="margin:0 0 8px;color:#b8956a;font-size:13px;">SPIRES TAXIS</p>
              <h1 style="color:#002147;font-size:22px;">Please review the terms</h1>
              <p>Dear ${name},</p>
              <p>Booking reference <strong>${reference}</strong>. This message does not confirm the booking and it does not record your agreement.</p>
              <p>Please read <a href="${bookingTerms_1.CURRENT_BOOKING_TERMS.url}">Terms and Conditions version ${bookingTerms_1.CURRENT_BOOKING_TERMS.version}</a>, then use the button below if you agree.</p>
              <p><a href="${url}" style="background:#002147;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;display:inline-block;">Review and agree</a></p>
            </div>
          </div>`,
                });
                emailed = true;
            }
            catch (err) {
                emailError = err instanceof Error ? err.message : "The email could not be sent.";
            }
        }
    }
    await audit(bookingId, "terms_link_created", actor, { termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version, emailed });
    return { ok: true, url, termsUrl: bookingTerms_1.CURRENT_BOOKING_TERMS.url, emailed, emailError };
});
function publicTermsView(booking, bookingId) {
    return {
        bookingId,
        bookingNumber: str(booking.bookingNumber),
        pickup: str(booking.pickup) || str(booking.pickupLocation),
        destination: str(booking.destination),
        when: str(booking.dateTime) || str(booking.pickupTime),
        termsAccepted: booking.termsAccepted === true,
        termsVersion: booking.termsAccepted === true ? str(booking.termsVersion) : "",
        termsUrl: bookingTerms_1.CURRENT_BOOKING_TERMS.url,
        publishedVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
    };
}
exports.acceptTermsPublic = functions.https.onRequest(async (req, res) => {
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
        if (str(tokenRow.termsVersion) !== bookingTerms_1.CURRENT_BOOKING_TERMS.version) {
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
        if (booking.termsAccepted === true && str(booking.termsVersion) === bookingTerms_1.CURRENT_BOOKING_TERMS.version) {
            res.json({ ok: true, already: true, booking: publicTermsView(booking, bookingSnap.id) });
            return;
        }
        await bookingRef.set({
            termsAccepted: true,
            termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
            termsAcceptedAt: admin.firestore.FieldValue.serverTimestamp(),
            termsAcceptanceRecordedAt: admin.firestore.FieldValue.serverTimestamp(),
            acceptanceMethod: "terms_link",
            revision: admin.firestore.FieldValue.increment(1),
        }, { merge: true });
        await audit(bookingSnap.id, "terms_accepted", "terms_link", { termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version });
        const fresh = await bookingRef.get();
        res.json({ ok: true, already: false, booking: publicTermsView(fresh.data() || {}, fresh.id) });
    }
    catch (err) {
        const message = err instanceof Error ? err.message : "Could not record agreement.";
        res.status(400).json({ error: message });
    }
});
exports.setRav4UpgradeStatus = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const bookingId = str(data?.bookingId);
    const action = str(data?.action);
    if (!bookingId)
        throw httpsError("invalid-argument", "A booking is required.");
    if (action !== "confirm" && action !== "substitution_refund") {
        throw httpsError("invalid-argument", "Choose confirm or substitution_refund.");
    }
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    const existing = booking.rav4Upgrade || (0, rav4Upgrade_1.buildRav4Upgrade)({
        vehicleType: str(booking.vehicleType),
        bookingType: str(booking.bookingType),
        requested: true,
        status: "requested",
    });
    if (!existing)
        throw httpsError("failed-precondition", "This booking has no RAV4 upgrade request.");
    const at = new Date().toISOString();
    const next = action === "confirm"
        ? (0, rav4Upgrade_1.confirmRav4Upgrade)(existing, actor, at)
        : (0, rav4Upgrade_1.recordRav4SubstitutionRefund)(existing, str(data?.note), at);
    if (!next)
        throw httpsError("failed-precondition", "That RAV4 upgrade action is not available for this booking.");
    await ref.set({
        rav4Upgrade: next,
        revision: admin.firestore.FieldValue.increment(1),
    }, { merge: true });
    await audit(bookingId, action === "confirm" ? "rav4_upgrade_confirmed" : "rav4_upgrade_substitution_refund", actor, {
        feePounds: next.feePounds,
        status: next.status,
    });
    return { ok: true, rav4Upgrade: next };
});
