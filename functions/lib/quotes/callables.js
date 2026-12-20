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
exports.EMAIL_SETUP_MESSAGE = exports.recordFlightVerification = exports.recordAdditionalCharge = exports.submitWebsiteQuote = exports.quotePublic = exports.resendQuoteEmail = exports.listBookingEmails = exports.retryEmailJob = exports.recordDispatchOverride = exports.rejectQuote = exports.acceptQuote = exports.recordManualAcceptance = exports.recordManualPayment = exports.completeAndRecordPayment = exports.sendPaymentRequest = exports.savePaymentLink = exports.issueQuote = exports.saveQuoteDraft = exports.processEmailJob = exports.shouldSendConfirmation = exports.bookingMatchesStatusFilter = void 0;
exports.enqueueConfirmationIfNeeded = enqueueConfirmationIfNeeded;
exports.stampPromotionOnCreate = stampPromotionOnCreate;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const functions = __importStar(require("firebase-functions/v1"));
const driverReminderEmail_1 = require("../driverReminderEmail");
const sendBookingReceipt_1 = require("../sendBookingReceipt");
const emails_1 = require("./emails");
const halfTerm_1 = require("./halfTerm");
const guestHandlers_1 = require("../bookings/guestHandlers");
const guestRequest_1 = require("../bookings/guestRequest");
const guestPhone_1 = require("../bookings/guestPhone");
const enquiryQueueHandlers_1 = require("../bookings/enquiryQueueHandlers");
const journeyStops_1 = require("../bookings/journeyStops");
const bookingTerms_1 = require("../terms/bookingTerms");
const paymentLink_1 = require("./paymentLink");
const fareMath_1 = require("./fareMath");
const paymentAmount_1 = require("../paymentAmount");
const completeAndRecord_1 = require("../bookings/completeAndRecord");
const bankDetails_1 = require("../bankDetails");
const messages_1 = require("../offers/messages");
const executiveService_1 = require("./executiveService");
const bookingRevision_1 = require("../bookings/bookingRevision");
const airportWaitingPolicy_1 = require("../airportWaitingPolicy");
const timedHire_1 = require("../timedHire");
const airportWaitingPolicy_2 = require("../airportWaitingPolicy");
const quoteWorkflow_1 = require("./quoteWorkflow");
Object.defineProperty(exports, "bookingMatchesStatusFilter", { enumerable: true, get: function () { return quoteWorkflow_1.bookingMatchesStatusFilter; } });
Object.defineProperty(exports, "shouldSendConfirmation", { enumerable: true, get: function () { return quoteWorkflow_1.shouldSendConfirmation; } });
const db = () => admin.firestore();
function allowlist() {
    let extra = process.env.PAYMENT_LINK_HOST_ALLOWLIST || "";
    try {
        const configured = functions.config().payments?.hosts;
        if (!extra && configured)
            extra = String(configured);
    }
    catch {
        /* config is unavailable outside the functions runtime */
    }
    return (0, paymentLink_1.paymentLinkAllowlist)(extra);
}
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
async function audit(bookingId, action, actorEmail, extra = {}) {
    await db().collection("bookings").doc(bookingId).collection("audit").add({
        action,
        actorEmail,
        at: firestore_1.FieldValue.serverTimestamp(),
        ...extra,
    });
}
function str(value) {
    return typeof value === "string" ? value.trim() : "";
}
/** Office copies, not a hidden copy to the sending mailbox. */
function quoteCopyRecipients(actor, customerTo) {
    const customer = customerTo.trim().toLowerCase();
    const recipients = new Set();
    const actorEmail = actor.trim().toLowerCase();
    if (actorEmail.includes("@") && actorEmail !== customer)
        recipients.add(actorEmail);
    const office = driverReminderEmail_1.ADMIN_EMAIL.toLowerCase();
    if (office !== customer)
        recipients.add(office);
    return Array.from(recipients);
}
function journeyFrom(data) {
    return {
        source: str(data.source),
        bookingType: str(data.bookingType),
        returnTrip: data.returnTrip === true,
        pickup: str(data.pickup),
        pickupLocation: str(data.pickupLocation),
        destination: str(data.destination),
        returnPickupLocation: str(data.returnPickupLocation),
        returnDestination: str(data.returnDestination),
        airportCollection: data.airportCollection === true,
        returnAirportCollection: data.returnAirportCollection === true,
        vehicleType: str(data.vehicleType),
        otherOfferCode: str(data.otherOfferCode),
        service: str(data.service),
    };
}
function customerEmail(data) {
    return str(data.hirerEmail) || str(data.email);
}
function customerName(data) {
    return str(data.hirerName) || str(data.name) || "Customer";
}
function finalFarePence(data) {
    return (0, paymentAmount_1.agreedFarePence)(data);
}
async function enqueueJob(input) {
    const mode = input.mode || "auto";
    const jobId = (0, quoteWorkflow_1.emailJobDocId)(input.bookingId, input.event, input.version, input.resend || 0);
    const ref = db().collection("emailJobs").doc(jobId);
    return db().runTransaction(async (tx) => {
        const existing = await tx.get(ref);
        const decision = (0, quoteWorkflow_1.emailEnqueueDecision)(existing.exists ? existing.data() || {} : null, mode);
        if (decision === "skip")
            return { jobId, state: "skipped" };
        const payload = {
            bookingId: input.bookingId, event: input.event, version: input.version,
            kind: input.kind, to: input.to, subject: input.subject, html: input.html,
            copyTo: input.copyTo || [], status: "queued",
            queuedAt: firestore_1.FieldValue.serverTimestamp(), error: firestore_1.FieldValue.delete(),
        };
        tx.set(ref, payload, { merge: true });
        return { jobId, state: decision === "requeue" ? "requeued" : "queued" };
    });
}
exports.processEmailJob = functions.firestore.document("emailJobs/{jobId}").onWrite(async (change) => {
    const after = change.after.exists ? change.after.data() : null;
    if (!after || after.status !== "queued")
        return;
    const ref = change.after.ref;
    const claimed = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.data()?.status !== "queued")
            return false;
        tx.update(ref, { status: "sending", sendingAt: firestore_1.FieldValue.serverTimestamp() });
        return true;
    });
    if (!claimed)
        return;
    try {
        const currentSnap = await db().collection("bookings").doc(String(after.bookingId)).get();
        const current = currentSnap.data() || {};
        const versionedMessage = ["quote", "acceptance_customer", "acceptance_admin", "rejection_customer", "rejection_admin"].includes(after.kind);
        const staleQuote = versionedMessage && Number(after.version) !== Number(current.quoteIssuedVersion);
        const staleWaiting = after.event === "acceptance_waiting" && current.quoteAcceptanceSubstatus !== "awaiting_payment";
        const staleConfirmation = after.kind === "booking_confirmed" && !["confirmed", "allocated", "completed", "paid"].includes(current.status || current.adminStatus || current.customerStatus);
        if (!currentSnap.exists || (current.status === "cancelled" && after.kind !== "payment_receipt") || staleQuote || staleWaiting || staleConfirmation) {
            await ref.set({ status: "skipped", skipReason: "Booking removed, cancelled or quote replaced." }, { merge: true });
            return;
        }
        const recipient = String(after.to || current.hirerEmail || current.email || "").trim();
        if (!recipient) {
            await ref.set({ status: "skipped", skipReason: "No customer email." }, { merge: true });
            return;
        }
        if (after.kind === "booking_confirmed" || after.kind === "payment_receipt") {
            const bookingSnap = await db().collection("bookings").doc(String(after.bookingId)).get();
            if (!bookingSnap.exists)
                throw new Error("Booking no longer exists.");
            await (0, sendBookingReceipt_1.sendBookingReceipt)(bookingSnap.data(), after.kind === "payment_receipt" ? "payment" : "confirmation", String(after.bookingId), { throwOnError: true });
            await ref.set({ status: "sent", sentAt: firestore_1.FieldValue.serverTimestamp(), providerAccepted: true }, { merge: true });
            const stamp = after.kind === "payment_receipt"
                ? { paymentReceiptEmailSentAt: firestore_1.FieldValue.serverTimestamp(), paymentReceiptEmailStatus: "sent" }
                : { confirmationEmailSentAt: firestore_1.FieldValue.serverTimestamp(), confirmationEmailStatus: "sent" };
            await bookingSnap.ref.set({ ...stamp, revision: firestore_1.FieldValue.increment(1) }, { merge: true });
            return;
        }
        const copyTo = Array.isArray(after.copyTo)
            ? after.copyTo.map((item) => String(item || "").trim()).filter(Boolean)
            : [];
        const html = (0, messages_1.withoutExpiredSignupOffer)(String(after.html || ""), Date.now());
        const info = await (0, emails_1.sendHtmlEmail)({
            to: String(after.to || ""),
            subject: String(after.subject || "Spires Taxis"),
            html,
            bccAdmin: after.kind !== "acceptance_admin" && after.kind !== "rejection_admin" && copyTo.length === 0,
        });
        if (after.kind === "quote") {
            const note = `<p style="font-family:Georgia,serif;color:#1a2332;">This copy confirms the quote was sent to ${(0, driverReminderEmail_1.escapeHtml)(String(after.to || ""))}.</p>`;
            for (const copy of copyTo) {
                try {
                    await (0, emails_1.sendHtmlEmail)({
                        to: copy,
                        subject: `Copy: ${String(after.subject || "Spires Taxis quote")} sent to ${String(after.to || "")}`,
                        html: note + html,
                        bccAdmin: false,
                    });
                }
                catch (copyErr) {
                    const copyMessage = copyErr instanceof Error ? copyErr.message : "Quote copy failed";
                    functions.logger.error("quote copy failed", { to: copy, message: copyMessage });
                }
            }
        }
        await ref.set({
            status: "sent",
            sentAt: firestore_1.FieldValue.serverTimestamp(),
            providerAccepted: true,
            providerMessageId: info.messageId || "",
        }, { merge: true });
        if (after.kind === "payment_request") {
            await db().collection("bookings").doc(String(after.bookingId)).set({
                paymentLinkEmailStatus: "sent",
                emailError: firestore_1.FieldValue.delete(),
                paymentLinkSentAt: firestore_1.FieldValue.serverTimestamp(),
                revision: firestore_1.FieldValue.increment(1),
            }, { merge: true });
        }
        if (after.kind === "quote") {
            await db().collection("bookings").doc(String(after.bookingId)).set({ quoteEmailStatus: "sent", quoteEmailSentAt: firestore_1.FieldValue.serverTimestamp(), emailError: firestore_1.FieldValue.delete(), revision: firestore_1.FieldValue.increment(1) }, { merge: true });
            try {
                await (0, enquiryQueueHandlers_1.leaveEnquiryQueue)(String(after.bookingId), {
                    staffRespondedAt: firestore_1.FieldValue.serverTimestamp(),
                    staffRespondedBy: "quote",
                    staffResponseMethod: "quote",
                });
            }
            catch (queueErr) {
                functions.logger.error("enquiry queue update failed", queueErr);
            }
        }
    }
    catch (err) {
        const message = err instanceof Error ? err.message : "Email failed";
        functions.logger.error("email job failed", { jobId: change.after.id, bookingId: after.bookingId, message });
        await ref.set({ status: "failed", failedAt: firestore_1.FieldValue.serverTimestamp(), error: message.slice(0, 500) }, { merge: true });
        if (["quote", "payment_request", "booking_confirmed", "payment_receipt"].includes(after.kind)) {
            const fields = { quote: "quoteEmailStatus", payment_request: "paymentLinkEmailStatus", booking_confirmed: "confirmationEmailStatus", payment_receipt: "paymentReceiptEmailStatus" };
            const field = fields[after.kind];
            await db()
                .collection("bookings")
                .doc(String(after.bookingId))
                .set({ [field]: "failed", emailError: message.slice(0, 300), revision: firestore_1.FieldValue.increment(1) }, { merge: true });
            if (after.kind === "quote") {
                try {
                    await (0, enquiryQueueHandlers_1.restoreQuoteQueue)(String(after.bookingId));
                }
                catch (queueErr) {
                    functions.logger.error("enquiry queue restore failed", queueErr);
                }
            }
        }
    }
});
async function enqueueConfirmationIfNeeded(before, after, bookingId) {
    if (!(0, quoteWorkflow_1.shouldSendConfirmation)(before, after))
        return;
    const to = customerEmail(after);
    if (!to)
        return;
    await enqueueJob({
        bookingId,
        event: "booking_confirmed",
        version: "1",
        to,
        subject: after.brand === "spires_international"
            ? "Your Spires International booking is confirmed"
            : "Your Spires Taxis booking is confirmed",
        html: "",
        kind: "booking_confirmed",
    });
}
function journeyLine(data, leg) {
    const quote = (data.issuedQuote || {});
    if (leg === "return") {
        if (data.openReturn === true && !str(data.returnPickupTime))
            return (0, journeyStops_1.openReturnSummary)(data);
        const stops = (0, journeyStops_1.normaliseStops)(data.returnStops, str(quote.returnPickupLocation) || str(data.returnPickupLocation), str(quote.returnDestination) || str(data.returnDestination));
        const when = str(quote.returnPickupTime) || str(data.returnPickupTime);
        const sentence = (0, journeyStops_1.routeSentence)(stops, when);
        return data.openReturn === true ? `${(0, journeyStops_1.openReturnSummary)(data)} ${sentence}` : sentence;
    }
    const stops = (0, journeyStops_1.normaliseStops)(data.stops, str(quote.pickup) || str(data.pickupLocation) || str(data.pickup), str(quote.destination) || str(data.destination));
    return (0, journeyStops_1.routeSentence)(stops, str(quote.dateTime) || str(data.dateTime) || str(data.pickupTime));
}
function collectionNote(data) {
    const parts = [];
    if ((0, airportWaitingPolicy_1.bookingHasAirportCollection)(data))
        parts.push((0, airportWaitingPolicy_1.airportWaitingTextForBooking)(data));
    const hire = data.timedHire;
    if (hire && !(0, timedHire_1.timedHireIssueError)({ timedHire: hire }))
        parts.push((0, timedHire_1.timedHireAcknowledgement)(hire));
    return parts.join(" ");
}
function quoteModel(data, token) {
    const quote = (data.issuedQuote || {});
    const paymentUrl = str(data.paymentLinkUrl);
    let safePay = "";
    if (paymentUrl && data.paymentStatus !== "paid") {
        try {
            safePay = (0, paymentLink_1.validatePaymentLinkUrl)(paymentUrl, allowlist());
        }
        catch {
            safePay = "";
        }
    }
    const requirement = str(quote.paymentRequirement) === "advance" ? "advance" : "later";
    return {
        bookingNumber: str(data.bookingNumber) || "Quote",
        customerName: customerName(data),
        vehicleLabel: (0, emails_1.vehicleLabel)(str(quote.vehicleType) || str(data.vehicleType)),
        outbound: journeyLine(data, "out"),
        returnLeg: data.bookingType === "return" || str(data.issuedQuote?.bookingType) === "return" ? journeyLine(data, "return") : "",
        normalFare: (0, emails_1.moneyOrZero)(Number(quote.normalFarePence) || 0),
        discount: (0, emails_1.moneyOrZero)(Number(quote.discountPence) || 0),
        finalFare: (0, emails_1.moneyOrZero)(Number(quote.finalFarePence) || 0),
        validUntil: str(quote.validUntil),
        paymentRequirement: requirement,
        paymentDescription: str(quote.paymentDescription) === "deposit" ? "Deposit" : "Full payment",
        amountRequested: (0, emails_1.moneyOrZero)(Number(quote.amountRequestedPence) || Number(quote.finalFarePence) || 0),
        quoteUrl: `${emails_1.QUOTE_PAGE_ORIGIN}?t=${encodeURIComponent(token)}`,
        paymentUrl: safePay,
        terms: str(quote.terms),
        collectionNote: collectionNote({ ...data, ...(quote.serviceTerms || {}) }),
    };
}
function readQuoteInput(data, booking) {
    const normalFarePence = (0, halfTerm_1.poundsToPence)(String(data.normalFarePounds ?? ""));
    const bookingType = str(data.bookingType) || str(booking.bookingType);
    const merged = {
        ...journeyFrom(booking),
        bookingType,
        returnTrip: bookingType === "return",
        pickup: str(data.pickup) || str(booking.pickup),
        pickupLocation: str(data.pickup) || str(booking.pickupLocation),
        destination: str(data.destination) || str(booking.destination),
        returnPickupLocation: str(data.returnPickupLocation) || str(booking.returnPickupLocation),
        returnDestination: str(data.returnDestination) || str(booking.returnDestination),
        vehicleType: str(data.vehicleType) || str(booking.vehicleType),
        airportCollection: data.airportCollection === true || booking.airportCollection === true,
        returnAirportCollection: data.returnAirportCollection === true || booking.returnAirportCollection === true,
        service: str(booking.service),
        source: str(booking.source),
        otherOfferCode: str(booking.otherOfferCode),
    };
    const promotion = (booking.promotion || {});
    const totals = (0, halfTerm_1.quoteTotals)({
        normalFarePence,
        promotionEligible: promotion.eligible === true,
        stillQualifyingReturn: (0, halfTerm_1.qualifyingReturnNow)(merged),
    });
    const waived = data.depositWaived === true || str(data.paymentRequirement) === "waived";
    const waiveReason = str(data.depositWaiveReason).slice(0, 240);
    if (waived && waiveReason.length < 3) {
        throw httpsError("invalid-argument", "Record a reason before waiving the deposit.");
    }
    const paymentRequirement = waived ? "later" : str(data.paymentRequirement) === "advance" ? "advance" : "later";
    const paymentDescription = str(data.paymentDescription) === "deposit" ? "deposit" : "full";
    let amountRequestedPence = totals.finalFarePence;
    if (str(data.amountRequestedPounds))
        amountRequestedPence = (0, halfTerm_1.poundsToPence)(String(data.amountRequestedPounds));
    if (paymentDescription === "full")
        amountRequestedPence = totals.finalFarePence;
    if (paymentRequirement === "advance" && (amountRequestedPence <= 0 || amountRequestedPence > totals.finalFarePence)) {
        throw httpsError("invalid-argument", "The advance payment must be greater than zero and no more than the total fare.");
    }
    if (str(data.validUntil) && !Number.isFinite(Date.parse(str(data.validUntil)))) {
        throw httpsError("invalid-argument", "Enter a valid quote expiry date and time.");
    }
    let paymentLinkUrl = "";
    if (str(data.paymentLinkUrl))
        paymentLinkUrl = (0, paymentLink_1.validatePaymentLinkUrl)(str(data.paymentLinkUrl), allowlist());
    const validUntil = str(data.validUntil);
    const standardTerms = str(data.terms) || (0, messages_1.quoteCustomerTerms)(totals.discountPence);
    const customerMessage = str(data.customerMessage).slice(0, 400);
    const terms = customerMessage ? `${standardTerms} ${customerMessage}` : standardTerms;
    return { merged, totals, paymentRequirement, paymentDescription, amountRequestedPence, paymentLinkUrl, validUntil, terms, depositWaived: waived, depositWaiveReason: waived ? waiveReason : "" };
}
function journeyPatch(input, raw, booking) {
    const bookingType = input.merged.bookingType === "return" ? "return" : "one_way";
    return {
        bookingType,
        returnTrip: bookingType === "return",
        pickup: str(raw.pickup) || str(input.merged.pickup),
        pickupLocation: str(raw.pickup) || str(input.merged.pickupLocation),
        destination: str(raw.destination) || str(input.merged.destination),
        dateTime: str(raw.dateTime),
        pickupTime: str(raw.dateTime),
        returnPickupTime: bookingType === "return" ? str(raw.returnPickupTime) : "",
        returnPickupLocation: bookingType === "return" ? str(raw.returnPickupLocation) : "",
        returnDestination: bookingType === "return" ? str(raw.returnDestination) : "",
        returnDateTime: bookingType === "return" ? str(raw.returnPickupTime) : "",
        vehicleType: str(raw.vehicleType) || str(input.merged.vehicleType),
        flightNumber: str(raw.flightNumber ?? booking.flightNumber),
        returnFlightNumber: bookingType === "return" ? str(raw.returnFlightNumber ?? booking.returnFlightNumber) : "",
        airportCollection: raw.airportCollection === undefined ? booking.airportCollection === true : raw.airportCollection === true,
        returnAirportCollection: bookingType === "return" && (raw.returnAirportCollection === undefined ? booking.returnAirportCollection === true : raw.returnAirportCollection === true),
        passengers: Number(raw.passengers) || undefined,
    };
}
function quoteInputError(err) {
    if (err instanceof functions.https.HttpsError)
        throw err;
    const message = err instanceof Error && err.message ? err.message : "Could not save the quote.";
    throw httpsError("invalid-argument", message);
}
async function saveDraftOrIssue(data, context, issue) {
    const actor = requireAdmin(context);
    const bookingId = str(data.bookingId);
    if (!bookingId)
        throw httpsError("invalid-argument", "bookingId is required.");
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    let parsed;
    try {
        const fare = str(data.normalFarePounds) || String(booking.actualFare ?? "").trim();
        parsed = readQuoteInput({ ...data, normalFarePounds: fare }, booking);
    }
    catch (err) {
        quoteInputError(err);
    }
    const patch = journeyPatch(parsed, data, booking);
    const draft = {
        ...parsed.totals,
        ...patch,
        paymentRequirement: parsed.paymentRequirement,
        paymentDescription: parsed.paymentDescription,
        amountRequestedPence: parsed.amountRequestedPence,
        paymentLinkUrl: parsed.paymentLinkUrl,
        validUntil: parsed.validUntil,
        terms: parsed.terms,
        updatedAt: new Date().toISOString(),
    };
    if (!issue) {
        await ref.set({ quoteDraft: draft, revision: firestore_1.FieldValue.increment(1), updatedAt: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
        await audit(bookingId, "quote_draft_saved", actor, { finalFarePence: parsed.totals.finalFarePence });
        return { ok: true, emailed: false, ...parsed.totals, formatted: {
                normal: (0, halfTerm_1.formatPence)(parsed.totals.normalFarePence),
                discount: (0, halfTerm_1.formatPence)(parsed.totals.discountPence),
                final: (0, halfTerm_1.formatPence)(parsed.totals.finalFarePence),
            } };
    }
    const hireError = (0, timedHire_1.timedHireIssueError)(booking);
    if (issue && hireError)
        throw httpsError("failed-precondition", hireError);
    if (issue && (0, executiveService_1.executiveCommerceBlocked)({ ...booking, vehicleType: str(data.vehicleType) || str(booking.vehicleType) })) {
        throw httpsError("failed-precondition", executiveService_1.EXECUTIVE_COMMERCE_MESSAGE);
    }
    const gate = (0, quoteWorkflow_1.canIssueQuote)(str(booking.status), data.reissue === true);
    if (!gate.ok)
        throw httpsError("failed-precondition", gate.reason || "Quote cannot be issued.");
    const version = Number(booking.quoteIssuedVersion || 0) + 1;
    const token = (0, emails_1.newQuoteToken)();
    const serviceTerms = Object.fromEntries(['waitingPolicyVersion', 'airportCollection', 'returnAirportCollection', 'collectionArrangement', 'collectionLocationKind', 'returnCollectionArrangement', 'returnCollectionLocationKind', 'timedHire', 'journeyType'].filter(key => booking[key] !== undefined).map(key => [key, booking[key]]));
    const issuedQuote = { ...draft, version, issuedAt: new Date().toISOString(), serviceTerms };
    const quotes = Array.isArray(booking.quotes) ? booking.quotes.slice(-19) : [];
    quotes.push(issuedQuote);
    const buckets = (0, quoteWorkflow_1.paymentBuckets)({
        finalFarePence: parsed.totals.finalFarePence,
        amountReceivedPence: Number(booking.amountReceivedPence) || 0,
        paymentRequirement: parsed.paymentRequirement,
        hasPaymentLink: Boolean(parsed.paymentLinkUrl || booking.paymentLinkUrl),
    });
    await db().runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || !latest.updateTime?.isEqual(snap.updateTime)) {
            throw httpsError("aborted", "This booking changed while you were preparing the quote. Review the latest booking and try again.");
        }
        tx.set(ref, {
            ...patch,
            quoteDraft: draft,
            issuedQuote,
            quotes,
            quoteIssuedVersion: version,
            quoteAcceptedVersion: firestore_1.FieldValue.delete(),
            quoteAcceptedAt: firestore_1.FieldValue.delete(),
            quoteAcceptanceSubstatus: firestore_1.FieldValue.delete(),
            quoteAcceptedBy: firestore_1.FieldValue.delete(),
            quoteRejectedVersion: firestore_1.FieldValue.delete(),
            quoteRejectedAt: firestore_1.FieldValue.delete(),
            quoteRejectedBy: firestore_1.FieldValue.delete(),
            status: "awaiting_customer_confirmation",
            customerStatus: "awaiting_customer_confirmation",
            adminStatus: "awaiting_customer_confirmation",
            actualFare: parsed.totals.finalFarePence / 100,
            normalFarePence: parsed.totals.normalFarePence,
            discountPence: parsed.totals.discountPence,
            finalFarePence: parsed.totals.finalFarePence,
            paymentRequirement: parsed.paymentRequirement,
            paymentDescription: parsed.paymentDescription,
            amountRequestedPence: parsed.amountRequestedPence,
            outstandingPence: buckets.outstandingPence,
            paymentVerified: Number(booking.amountReceivedPence || 0) >= parsed.amountRequestedPence && parsed.amountRequestedPence > 0,
            depositRequired: parsed.paymentRequirement === "advance" && parsed.paymentDescription === "deposit",
            depositAmount: parsed.paymentDescription === "deposit" ? parsed.amountRequestedPence / 100 : 0,
            depositWaived: parsed.depositWaived === true,
            depositWaiveReason: parsed.depositWaived ? parsed.depositWaiveReason : firestore_1.FieldValue.delete(),
            depositStatus: parsed.depositWaived
                ? "waived"
                : parsed.paymentDescription === "deposit" && parsed.paymentRequirement === "advance"
                    ? (Number(booking.amountReceivedPence || 0) >= parsed.amountRequestedPence ? "paid" : "pending") : "not_required",
            paymentLinkUrl: parsed.paymentLinkUrl || str(booking.paymentLinkUrl) || firestore_1.FieldValue.delete(),
            paymentStatus: buckets.stored,
            quoteEmailStatus: "queued",
            revision: (0, bookingRevision_1.nextBookingRevision)(latest.data()),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        const expiresAt = parsed.validUntil ? new Date(parsed.validUntil) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        tx.set(db().collection("quoteTokens").doc(token.hash), {
            bookingId,
            version,
            expiresAt: firestore_1.Timestamp.fromDate(expiresAt),
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
    });
    const fresh = { ...booking, ...patch, issuedQuote, bookingNumber: booking.bookingNumber, paymentLinkUrl: parsed.paymentLinkUrl || booking.paymentLinkUrl, paymentStatus: buckets.stored };
    const model = quoteModel(fresh, token.token);
    const to = customerEmail(booking);
    let emailState = "skipped";
    if (!to) {
        emailState = "skipped";
        await ref.set({ quoteEmailStatus: "skipped", emailError: "No customer email. Contact the customer by phone.", revision: firestore_1.FieldValue.increment(1) }, { merge: true });
    }
    else {
        try {
            const queued = await enqueueJob({
                bookingId,
                event: "quote",
                version: String(version),
                to,
                subject: `Your Spires Taxis quote ${model.bookingNumber}`,
                html: (0, emails_1.quoteEmailHtml)(model),
                kind: "quote",
                copyTo: quoteCopyRecipients(actor, to),
            });
            emailState = queued.state === "skipped" ? "skipped" : "queued";
        }
        catch (err) {
            emailState = "failed";
            await ref.set({ quoteEmailStatus: "failed", emailError: err instanceof Error ? err.message : "Could not queue email", revision: firestore_1.FieldValue.increment(1) }, { merge: true });
        }
    }
    await audit(bookingId, "quote_issued", actor, {
        version,
        discountPence: parsed.totals.discountPence,
        finalFarePence: parsed.totals.finalFarePence,
        paymentRequirement: parsed.paymentRequirement,
        amountRequestedPence: parsed.amountRequestedPence,
        depositWaived: parsed.depositWaived === true,
        emailState,
    });
    if (parsed.depositWaived) {
        await audit(bookingId, "deposit_waived", actor, { reason: parsed.depositWaiveReason, version });
    }
    else if (parsed.paymentRequirement === "advance") {
        await audit(bookingId, "deposit_required", actor, {
            version,
            amountRequestedPence: parsed.amountRequestedPence,
            description: parsed.paymentDescription,
        });
    }
    return {
        ok: true,
        version,
        emailState,
        ...parsed.totals,
        formatted: {
            normal: (0, halfTerm_1.formatPence)(parsed.totals.normalFarePence),
            discount: (0, halfTerm_1.formatPence)(parsed.totals.discountPence),
            final: (0, halfTerm_1.formatPence)(parsed.totals.finalFarePence),
        },
    };
}
exports.saveQuoteDraft = functions.https.onCall(async (data, context) => {
    return saveDraftOrIssue((data || {}), context, false);
});
exports.issueQuote = functions.https.onCall(async (data, context) => {
    return saveDraftOrIssue((data || {}), context, true);
});
exports.savePaymentLink = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    if (!bookingId)
        throw httpsError("invalid-argument", "bookingId is required.");
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const clear = body.clear === true || !str(body.paymentLinkUrl);
    if (!clear && (0, executiveService_1.executiveCommerceBlocked)(snap.data() || {})) {
        throw httpsError("failed-precondition", executiveService_1.EXECUTIVE_COMMERCE_MESSAGE);
    }
    let paymentLinkUrl = "";
    let amountRequestedPence = 0;
    try {
        if (!clear)
            paymentLinkUrl = (0, paymentLink_1.validatePaymentLinkUrl)(str(body.paymentLinkUrl), allowlist());
        amountRequestedPence = str(body.amountRequestedPounds) ? (0, halfTerm_1.poundsToPence)(String(body.amountRequestedPounds)) : Number(snap.data()?.amountRequestedPence) || finalFarePence(snap.data() || {});
        if (!clear && (amountRequestedPence <= 0 || amountRequestedPence > finalFarePence(snap.data() || {}))) {
            throw new Error("The amount requested must be greater than zero and no more than the total fare.");
        }
    }
    catch (err) {
        quoteInputError(err);
    }
    const paymentDescription = str(body.paymentDescription) === "deposit" ? "deposit" : "full";
    await ref.set({
        paymentLinkUrl: clear ? firestore_1.FieldValue.delete() : paymentLinkUrl,
        amountRequestedPence,
        paymentDescription,
        paymentLinkUpdatedAt: firestore_1.FieldValue.serverTimestamp(),
        revision: firestore_1.FieldValue.increment(1),
    }, { merge: true });
    await audit(bookingId, clear ? "payment_link_removed" : "payment_link_saved", actor, {
        amountRequestedPence,
        paymentDescription,
    });
    return { ok: true, saved: !clear };
});
exports.sendPaymentRequest = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    if (!bookingId)
        throw httpsError("invalid-argument", "bookingId is required.");
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    if ((0, executiveService_1.executiveCommerceBlocked)(booking))
        throw httpsError("failed-precondition", executiveService_1.EXECUTIVE_COMMERCE_MESSAGE);
    const to = customerEmail(booking);
    if (!to)
        throw httpsError("failed-precondition", "This booking has no email address. Call the customer on the phone number saved on the booking.");
    let paymentLinkUrl = str(body.paymentLinkUrl) || str(booking.paymentLinkUrl);
    if (body.clearLink === true)
        paymentLinkUrl = "";
    if (paymentLinkUrl) {
        try {
            paymentLinkUrl = (0, paymentLink_1.validatePaymentLinkUrl)(paymentLinkUrl, allowlist());
        }
        catch (err) {
            quoteInputError(err);
        }
    }
    const description = str(body.paymentDescription) === "deposit" || str(booking.paymentDescription) === "deposit" ? "deposit" : "full";
    let amount = Number(booking.amountRequestedPence) || finalFarePence(booking);
    if (str(body.amountRequestedPounds)) {
        try {
            amount = (0, halfTerm_1.poundsToPence)(String(body.amountRequestedPounds));
        }
        catch (err) {
            quoteInputError(err);
        }
    }
    const fare = finalFarePence(booking);
    const received = (0, paymentAmount_1.effectiveReceivedPence)(booking);
    const outstanding = Math.max(0, fare - received);
    if (amount <= 0 || (fare > 0 && amount > outstanding)) {
        throw httpsError("invalid-argument", "The request must be greater than zero and no more than the outstanding balance.");
    }
    const method = str(body.method) || str(booking.paymentMethod);
    let instructions = "";
    if (!paymentLinkUrl && (0, bankDetails_1.isBankTransferMethod)(method))
        instructions = (0, bankDetails_1.bankTransferDetailsPlainText)();
    else if (!paymentLinkUrl && method)
        instructions = `Please pay by ${method}. Use the booking number as the reference.`;
    else if (!paymentLinkUrl) {
        throw httpsError("failed-precondition", "Add a payment link, or choose bank transfer, cash or card, before sending the request.");
    }
    const requestId = str(body.clientRequestId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || String(Date.now());
    await ref.set({
        amountRequestedPence: amount,
        paymentDescription: description,
        paymentLinkUrl: paymentLinkUrl || firestore_1.FieldValue.delete(),
        paymentLinkEmailStatus: "queued",
        paymentLinkUpdatedAt: firestore_1.FieldValue.serverTimestamp(),
        revision: firestore_1.FieldValue.increment(1),
    }, { merge: true });
    const confirmed = ["confirmed", "allocated", "completed"].includes(str(booking.status)) || ["confirmed", "allocated", "completed"].includes(str(booking.adminStatus));
    const queued = await enqueueJob({
        bookingId,
        event: "payment_request",
        version: requestId,
        to,
        subject: `Payment request for Spires Taxis booking ${str(booking.bookingNumber)}`,
        html: (0, emails_1.paymentRequestHtml)({
            bookingNumber: str(booking.bookingNumber),
            customerName: customerName(booking),
            amount: (0, halfTerm_1.formatPence)(amount),
            description: description === "deposit" ? "Deposit" : "Payment",
            paymentUrl: paymentLinkUrl,
            instructions,
            bookingUrl: emails_1.QUOTE_PAGE_ORIGIN,
            confirmed,
        }),
        kind: "payment_request",
    });
    await audit(bookingId, "payment_request_queued", actor, { emailState: queued.state, amountRequestedPence: amount });
    return { ok: true, emailState: queued.state, paid: false };
});
exports.completeAndRecordPayment = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    if (!bookingId || bookingId.includes("/"))
        throw httpsError("invalid-argument", "A booking ID is required.");
    const leg = str(body.leg) === "return" ? "return" : "outbound";
    const mode = str(body.mode) === "complete_only" ? "complete_only" : "complete_and_record";
    const confirmChanged = body.confirmChangedAmount === true;
    const expectedAmountRaw = body.expectedAmountPence;
    const expectedAmountPence = expectedAmountRaw === undefined || expectedAmountRaw === null || expectedAmountRaw === ""
        ? null
        : Math.max(0, Math.round(Number(expectedAmountRaw)));
    const requestId = str(body.clientRequestId).slice(0, 80) || `complete_${bookingId}_${leg}`;
    const differentAmountPence = body.amountPounds != null && String(body.amountPounds) !== ""
        ? (() => {
            try {
                return (0, halfTerm_1.poundsToPence)(String(body.amountPounds));
            }
            catch {
                throw httpsError("invalid-argument", "Enter the amount received.");
            }
        })()
        : null;
    const ref = db().collection("bookings").doc(bookingId);
    const auditRef = ref.collection("audit").doc();
    return db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw httpsError("not-found", "Booking not found.");
        const booking = (snap.data() || {});
        if ((0, executiveService_1.executiveCommerceBlocked)(booking))
            throw httpsError("failed-precondition", executiveService_1.EXECUTIVE_COMMERCE_MESSAGE);
        if (body.expectedRevision != null && body.expectedRevision !== "") {
            const revision = (0, bookingRevision_1.bookingRevisionDecision)(booking, body.expectedRevision);
            if (!revision.ok)
                throw httpsError("aborted", revision.reason);
        }
        if (str(booking.status) === "cancelled") {
            throw httpsError("failed-precondition", "This booking is cancelled.");
        }
        const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
        if (requestId && entries.some((entry) => entry && entry.clientRequestId === requestId)) {
            const plan = (0, completeAndRecord_1.completeRecordPlan)(booking, leg);
            return {
                ok: true,
                duplicate: true,
                mode: plan.mode,
                amountRecordedPence: 0,
                journeyCompleted: leg,
                bookingStatus: str(booking.status),
                label: plan.label,
                message: `${leg === "return" ? "Return" : "Outbound"} was already completed for this request.`,
            };
        }
        const plan = (0, completeAndRecord_1.completeRecordPlan)(booking, leg);
        const completeDecision = (0, completeAndRecord_1.applyCompleteLegPatch)(booking, leg);
        if (!completeDecision.ok)
            throw httpsError("failed-precondition", completeDecision.error);
        let recordAmount = 0;
        let recordMode = "complete_only";
        if (mode === "complete_only" || plan.reason === "account" || plan.reason === "paid") {
            recordMode = "complete_only";
            recordAmount = 0;
        }
        else if (differentAmountPence != null) {
            if (differentAmountPence <= 0)
                throw httpsError("invalid-argument", "Enter an amount greater than zero.");
            if (plan.reason === "fare_unknown") {
                throw httpsError("failed-precondition", "Set the fare before recording payment.");
            }
            recordMode = "complete_and_record";
            recordAmount = Math.min(differentAmountPence, Math.max(differentAmountPence, plan.outstandingPence));
            if (plan.outstandingPence > 0) {
                recordAmount = Math.min(differentAmountPence, plan.outstandingPence);
            }
        }
        else if (plan.mode === "complete_and_record") {
            recordMode = "complete_and_record";
            recordAmount = plan.amountPence;
            if (expectedAmountPence != null && expectedAmountPence !== recordAmount && !confirmChanged) {
                return {
                    ok: false,
                    needsConfirm: true,
                    previousAmountPence: expectedAmountPence,
                    amountPence: recordAmount,
                    label: `Complete & record £${(recordAmount / 100).toFixed(2)} received`,
                    message: `The balance changed to £${(recordAmount / 100).toFixed(2)}. Confirm to continue.`,
                };
            }
        }
        else {
            recordMode = "complete_only";
            recordAmount = 0;
        }
        const method = plan.methodKnown ? plan.paymentMethod : str(body.method);
        const patch = {
            ...completeDecision.patch,
            revision: (0, bookingRevision_1.nextBookingRevision)(booking),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
            [completeDecision.completedAtField]: new Date().toISOString(),
            [`${leg}CompletedByUid`]: context.auth?.uid || "",
        };
        if (recordMode === "complete_and_record" && recordAmount > 0) {
            const pay = (0, completeAndRecord_1.buildPaymentPatch)(booking, recordAmount, method, leg, requestId, actor);
            if (!pay.ok)
                throw httpsError("failed-precondition", pay.error);
            Object.assign(patch, pay.patch);
            patch.paymentRecordedAt = firestore_1.FieldValue.serverTimestamp();
            if (pay.position.stored === "paid") {
                patch.paidAt = booking.paidAt || firestore_1.FieldValue.serverTimestamp();
            }
        }
        tx.set(ref, patch, { merge: true });
        tx.set(auditRef, {
            action: recordMode === "complete_and_record" ? "complete_and_record_payment" : "leg_completed",
            actorEmail: actor,
            at: firestore_1.FieldValue.serverTimestamp(),
            leg,
            amountRecordedPence: recordAmount,
            paymentMethod: method || "",
            bookingStatus: completeDecision.nextStatus,
            clientRequestId: requestId,
        });
        const journeyLabel = leg === "return" ? "Return" : "Outbound";
        const amountLabel = recordAmount > 0
            ? ` Recorded £${(recordAmount / 100).toFixed(2)} received.`
            : " No payment recorded.";
        return {
            ok: true,
            duplicate: false,
            mode: recordMode,
            amountRecordedPence: recordAmount,
            journeyCompleted: leg,
            bookingStatus: completeDecision.nextStatus,
            label: plan.label,
            message: `${journeyLabel} marked complete.${amountLabel}`,
        };
    });
});
exports.recordManualPayment = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    if (!bookingId || bookingId.includes("/"))
        throw httpsError("invalid-argument", "A booking ID is required.");
    const mode = str(body.mode) === "add" || str(body.mode) === "correct" ? str(body.mode) : "set_total";
    if (mode === "correct" && str(body.reason).length < 3) {
        throw httpsError("invalid-argument", "Add a short reason for this correction.");
    }
    let amountReceivedPence;
    try {
        amountReceivedPence = (0, halfTerm_1.poundsToPence)(String(mode === "set_total" ? body.amountReceivedPounds ?? "" : body.amountPounds ?? ""));
    }
    catch {
        throw httpsError("invalid-argument", mode === "add" ? "Enter the amount received." : mode === "correct" ? "Enter the corrected total received." : "Enter the total received so far in pounds and pence.");
    }
    const method = str(body.method) || "bank transfer";
    const ref = db().collection("bookings").doc(bookingId);
    const auditRef = ref.collection("audit").doc();
    return db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw httpsError("not-found", "Booking not found.");
        const booking = snap.data() || {};
        if ((0, executiveService_1.executiveCommerceBlocked)(booking))
            throw httpsError("failed-precondition", executiveService_1.EXECUTIVE_COMMERCE_MESSAGE);
        if (body.expectedRevision != null && body.expectedRevision !== "") {
            const revision = (0, bookingRevision_1.bookingRevisionDecision)(booking, body.expectedRevision);
            if (!revision.ok)
                throw httpsError("aborted", revision.reason);
        }
        if (booking.status === "cancelled")
            throw httpsError("failed-precondition", "This booking is cancelled. Review its payments before making changes.");
        if (finalFarePence(booking) <= 0)
            throw httpsError("failed-precondition", "Set the fare before recording payment.");
        const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
        const requestId = str(body.clientRequestId).slice(0, 80);
        if (requestId && entries.some((entry) => entry && entry.clientRequestId === requestId)) {
            const existing = (0, fareMath_1.paymentPosition)(finalFarePence(booking), Number(booking.amountReceivedPence) || 0, str(booking.paymentStatus));
            return { ok: true, duplicate: true, label: existing.label, paymentStatus: existing.stored, confirmed: false };
        }
        const next = mode === "set_total"
            ? { ok: true, next: amountReceivedPence }
            : (0, fareMath_1.nextReceivedPence)({
                mode: mode === "correct" ? "correct" : "add",
                currentReceivedPence: Number(booking.amountReceivedPence) || 0,
                amountPence: amountReceivedPence,
            });
        if (!next.ok)
            throw httpsError("invalid-argument", next.error);
        amountReceivedPence = next.next;
        const position = (0, fareMath_1.paymentPosition)(finalFarePence(booking), amountReceivedPence, str(body.statusOverride) === "refunded" ? "refunded" : "");
        const buckets = {
            stored: position.stored,
            label: position.label,
            outstandingPence: position.outstandingPence,
        };
        const required = Number(booking.issuedQuote?.amountRequestedPence) || Number(booking.amountRequestedPence) || finalFarePence(booking);
        const paymentVerified = amountReceivedPence >= required && required > 0;
        const move = !(0, guestRequest_1.confirmationBlockReason)(booking) && (0, quoteWorkflow_1.shouldMoveToConfirmedAfterPayment)({
            acceptedVersion: Number(booking.quoteAcceptedVersion) || null,
            issuedVersion: Number(booking.quoteIssuedVersion) || null,
            paymentVerified, status: str(booking.status),
        });
        const leg = str(body.leg);
        const entry = {
            clientRequestId: requestId,
            mode,
            amountPence: mode === "add" ? (0, halfTerm_1.poundsToPence)(String(body.amountPounds ?? "0")) : amountReceivedPence,
            method,
            paidOn: str(body.paidOn).slice(0, 10),
            note: str(body.note).slice(0, 240),
            reason: str(body.reason).slice(0, 240),
            at: new Date().toISOString(),
            ...(leg === "outbound" || leg === "return" ? { leg } : {}),
        };
        const patch = {
            revision: (0, bookingRevision_1.nextBookingRevision)(booking),
            amountReceivedPence, outstandingPence: buckets.outstandingPence,
            overpaymentPence: Math.max(0, amountReceivedPence - finalFarePence(booking)),
            paymentMethod: method, paymentStatus: buckets.stored, paymentVerified,
            lastPaymentSource: "office",
            depositStatus: booking.depositRequired ? (amountReceivedPence >= Math.round(Number(booking.depositAmount || 0) * 100) && Number(booking.depositAmount || 0) > 0 ? "paid" : "pending") : (booking.depositStatus || "not_required"),
            paymentEntries: [...entries, entry].slice(-50),
            paymentRecordedAt: firestore_1.FieldValue.serverTimestamp(),
            paymentRecordedBy: actor, updatedAt: firestore_1.FieldValue.serverTimestamp(),
            paidAt: buckets.stored === "paid" ? (booking.paidAt || firestore_1.FieldValue.serverTimestamp()) : firestore_1.FieldValue.delete(),
        };
        if (move) {
            patch.status = "confirmed";
            patch.customerStatus = "confirmed";
            patch.adminStatus = "confirmed";
            patch.quoteAcceptanceSubstatus = firestore_1.FieldValue.delete();
        }
        if (Number(booking.amountReceivedPence || 0) !== amountReceivedPence || booking.paymentMethod !== method || move || mode === "correct") {
            tx.set(ref, patch, { merge: true });
            tx.set(auditRef, {
                action: mode === "correct" ? "payment_corrected" : "payment_recorded",
                actorEmail: actor, at: firestore_1.FieldValue.serverTimestamp(),
                previousAmountReceivedPence: Number(booking.amountReceivedPence || 0), amountReceivedPence,
                outstandingPence: buckets.outstandingPence, method, paymentStatus: buckets.stored, movedToConfirmed: move,
                reason: str(body.reason).slice(0, 240),
                overpaymentPence: patch.overpaymentPence,
            });
        }
        return { ok: true, duplicate: false, label: buckets.label, paymentStatus: buckets.stored, confirmed: move, overpaymentPence: patch.overpaymentPence };
    });
});
exports.recordManualAcceptance = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const bookingId = str(data?.bookingId);
    const ref = db().collection("bookings").doc(bookingId);
    const result = await applyAcceptance(ref, {
        authorised: true,
        actor: actor,
        onBehalf: true,
    });
    return result;
});
function requireCustomerConfirm(booking, confirm) {
    if (!confirm || confirm.journeyConfirmed !== true) {
        throw httpsError("failed-precondition", "Confirm that you requested this journey and that the booking details are correct.");
    }
    if (confirm.termsAccepted !== true) {
        throw httpsError("failed-precondition", "Accept the quoted fare and the booking terms, waiting charges and cancellation policy.");
    }
    const typed = (0, guestPhone_1.requireGuestPhone)(str(confirm.phoneConfirmed));
    if (!typed)
        throw httpsError("invalid-argument", guestPhone_1.GUEST_PHONE_INVALID_MESSAGE);
    const stored = str(booking.hirerPhone) || str(booking.phone);
    if (stored && !(0, guestPhone_1.guestPhonesMatch)(stored, typed)) {
        throw httpsError("failed-precondition", "Enter the telephone number saved on this booking.");
    }
    return typed;
}
async function applyAcceptance(ref, input) {
    const outcome = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw httpsError("not-found", "Booking not found.");
        const booking = snap.data() || {};
        if ((0, executiveService_1.executiveCommerceBlocked)(booking))
            throw httpsError("failed-precondition", executiveService_1.EXECUTIVE_COMMERCE_MESSAGE);
        const confirmedPhone = input.onBehalf ? "" : requireCustomerConfirm(booking, input.confirm);
        const issued = Number(booking.quoteIssuedVersion) || 0;
        const requested = input.version || issued;
        const issuedQuote = (booking.issuedQuote || {});
        const validUntil = str(issuedQuote.validUntil);
        const decision = (0, quoteWorkflow_1.decideAcceptance)({
            status: str(booking.status),
            customerStatus: str(booking.customerStatus),
            quoteIssuedVersion: issued,
            quoteAcceptedVersion: Number(booking.quoteAcceptedVersion) || null,
            quoteRejectedVersion: Number(booking.quoteRejectedVersion) || null,
            validUntilMs: validUntil ? new Date(validUntil).getTime() : null,
            nowMs: Date.now(),
            requestedVersion: requested,
            paymentRequirement: str(issuedQuote.paymentRequirement || booking.paymentRequirement),
            authorised: input.authorised,
            advancePaymentSatisfied: Number(booking.amountReceivedPence || 0) >= (Number(issuedQuote.amountRequestedPence) || Number(booking.amountRequestedPence) || finalFarePence(booking)) && (Number(issuedQuote.amountRequestedPence) || Number(booking.amountRequestedPence) || finalFarePence(booking)) > 0,
        });
        if (!decision.ok) {
            const messages = {
                forbidden: "You cannot accept this quote.",
                cancelled: "This quote has been cancelled.",
                rejected: "This quote was declined.",
                not_issued: "There is no quote to accept yet.",
                stale: "This quote has been replaced. Open the latest quote email.",
                expired: "This quote has expired.",
                disputed: "This booking is disputed and cannot be accepted.",
            };
            throw httpsError("failed-precondition", messages[decision.code]);
        }
        const followUpBlock = decision.nextStatus === "confirmed" ? (0, guestRequest_1.confirmationBlockReason)(booking) : "";
        if (followUpBlock)
            throw httpsError("failed-precondition", followUpBlock);
        let mail = null;
        if (!decision.already || (decision.nextStatus === "confirmed" && !["confirmed", "allocated", "completed"].includes(str(booking.status)))) {
            const patch = {
                quoteAcceptedVersion: issued,
                acceptedServiceTerms: booking.issuedQuote?.serviceTerms || booking.acceptedServiceTerms || {},
                quoteAcceptedAt: firestore_1.FieldValue.serverTimestamp(),
                quoteAcceptedBy: input.onBehalf ? `admin:${input.actor}` : input.actor || "customer",
                quoteAcceptanceMethod: input.onBehalf ? "admin" : "customer_confirm",
                termsAcceptedAtQuote: true,
                termsVersionAccepted: str(booking.termsVersion) || bookingTerms_1.CURRENT_BOOKING_TERMS.version,
                fareAcceptedPence: finalFarePence(booking),
                telephoneConfirmed: input.onBehalf ? booking.telephoneConfirmed === true : true,
                customerAccepted: true,
                status: decision.nextStatus,
                customerStatus: decision.nextStatus,
                adminStatus: decision.nextStatus,
                revision: (0, bookingRevision_1.nextBookingRevision)(booking),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
                ...(confirmedPhone && !(str(booking.hirerPhone) || str(booking.phone))
                    ? { phone: confirmedPhone, hirerPhone: confirmedPhone }
                    : {}),
            };
            if (decision.substatus)
                patch.quoteAcceptanceSubstatus = decision.substatus;
            else
                patch.quoteAcceptanceSubstatus = firestore_1.FieldValue.delete();
            tx.set(ref, patch, { merge: true });
            if (input.tokenHash) {
                tx.set(db().collection("quoteTokens").doc(input.tokenHash), {
                    consumedAction: "accept",
                    consumedAt: firestore_1.FieldValue.serverTimestamp(),
                }, { merge: true });
            }
            mail = {
                to: customerEmail(booking),
                confirmed: decision.nextStatus === "confirmed",
                bookingNumber: str(booking.bookingNumber),
                name: customerName(booking),
                final: (0, halfTerm_1.formatPence)(finalFarePence(booking)),
                bookingId: ref.id,
                version: issued,
                international: booking.brand === "spires_international",
                vehicleNote: (0, executiveService_1.isExecutiveVehicle)(str(booking.vehicleType))
                    ? `${executiveService_1.EXECUTIVE_CUSTOMER_WORDING} ${executiveService_1.EXECUTIVE_PARTNER_NOTE}`
                    : "",
                fareAcceptedPence: finalFarePence(booking),
            };
        }
        return { decision, mail };
    });
    const row = outcome.mail;
    if (row && !outcome.decision.already) {
        if (row.to) {
            await enqueueJob({
                bookingId: row.bookingId,
                event: row.confirmed ? "acceptance_confirmed" : "acceptance_waiting",
                version: String(row.version),
                to: row.to,
                subject: row.confirmed
                    ? (row.international
                        ? `Your Spires International booking ${row.bookingNumber} is confirmed`
                        : `Your Spires Taxis booking ${row.bookingNumber} is confirmed`)
                    : `Quote accepted, awaiting payment · ${row.bookingNumber}`,
                html: (0, emails_1.acceptanceCustomerHtml)({
                    bookingNumber: row.bookingNumber,
                    customerName: row.name,
                    confirmed: row.confirmed,
                    finalFare: row.final,
                    vehicleNote: row.vehicleNote,
                }),
                kind: "acceptance_customer",
            });
        }
        await enqueueJob({
            bookingId: row.bookingId,
            event: "acceptance_admin",
            version: String(row.version),
            to: "bookings@spires-taxis.com",
            subject: `Quote accepted · ${row.bookingNumber}`,
            html: (0, emails_1.acceptanceAdminHtml)({
                bookingNumber: row.bookingNumber,
                customerName: row.name,
                outcome: row.confirmed ? "The booking is confirmed." : "Quote accepted and awaiting payment.",
            }),
            kind: "acceptance_admin",
        });
        await audit(row.bookingId, input.onBehalf ? "acceptance_recorded_by_admin" : "quote_accepted", input.actor, {
            version: row.version,
            confirmed: row.confirmed,
            fareAcceptedPence: row.fareAcceptedPence,
            termsAccepted: true,
            termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
            telephoneConfirmed: !input.onBehalf,
        });
        if (!input.onBehalf) {
            await audit(row.bookingId, "telephone_confirmed", input.actor, { version: row.version });
            await audit(row.bookingId, "terms_accepted_at_quote", input.actor, {
                version: row.version,
                termsVersion: bookingTerms_1.CURRENT_BOOKING_TERMS.version,
            });
        }
    }
    return {
        ok: true,
        already: outcome.decision.already,
        status: outcome.decision.nextStatus,
        substatus: outcome.decision.substatus,
    };
}
exports.acceptQuote = functions.https.onCall(async (data, context) => {
    const body = (data || {});
    if (body.token) {
        return acceptWithToken(body.token, body);
    }
    if (!context.auth)
        throw httpsError("unauthenticated", "Sign in required.");
    const bookingId = str(body.bookingId);
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const allowed = (0, quoteWorkflow_1.canCustomerAccept)({
        authUid: context.auth.uid,
        bookingUid: str(snap.data()?.uid),
        tokenValid: false,
    });
    if (!allowed)
        throw httpsError("permission-denied", "You cannot accept this quote.");
    return applyAcceptance(ref, { authorised: true, actor: context.auth.uid, confirm: body });
});
async function loadQuoteToken(token) {
    const hash = (0, emails_1.hashQuoteToken)(token);
    const tokenSnap = await db().collection("quoteTokens").doc(hash).get();
    if (!tokenSnap.exists)
        throw httpsError("permission-denied", "This quote link is not valid.");
    const row = tokenSnap.data() || {};
    const expires = row.expiresAt?.toDate?.();
    if (expires && expires.getTime() < Date.now())
        throw httpsError("failed-precondition", "This quote link has expired.");
    return { hash, row };
}
async function acceptWithToken(token, confirm) {
    const { hash, row } = await loadQuoteToken(token);
    if (str(row.consumedAction) && str(row.consumedAction) !== "accept") {
        throw httpsError("failed-precondition", "This quote link has already been used.");
    }
    const ref = db().collection("bookings").doc(str(row.bookingId));
    return applyAcceptance(ref, { authorised: true, actor: "quote_link", version: Number(row.version) || undefined, confirm, tokenHash: hash });
}
async function applyRejection(ref, input) {
    const outcome = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw httpsError("not-found", "Booking not found.");
        const booking = snap.data() || {};
        if ((0, executiveService_1.executiveCommerceBlocked)(booking))
            throw httpsError("failed-precondition", executiveService_1.EXECUTIVE_COMMERCE_MESSAGE);
        const issued = Number(booking.quoteIssuedVersion) || 0;
        const requested = input.version || issued;
        const issuedQuote = (booking.issuedQuote || {});
        const validUntil = str(issuedQuote.validUntil);
        const decision = (0, quoteWorkflow_1.decideRejection)({
            status: str(booking.status),
            customerStatus: str(booking.customerStatus),
            quoteIssuedVersion: issued,
            quoteAcceptedVersion: Number(booking.quoteAcceptedVersion) || null,
            quoteRejectedVersion: Number(booking.quoteRejectedVersion) || null,
            validUntilMs: validUntil ? new Date(validUntil).getTime() : null,
            nowMs: Date.now(),
            requestedVersion: requested,
            authorised: input.authorised,
        });
        if (!decision.ok) {
            const messages = {
                forbidden: "You cannot decline this quote.",
                cancelled: "This quote has been cancelled.",
                accepted: "This quote was already accepted.",
                not_issued: "There is no quote to decline yet.",
                stale: "This quote has been replaced. Open the latest quote email.",
                expired: "This quote has expired.",
                disputed: "This booking is disputed and cannot be declined.",
            };
            throw httpsError("failed-precondition", messages[decision.code]);
        }
        let mail = null;
        if (!decision.already) {
            tx.set(ref, {
                quoteRejectedVersion: issued,
                quoteRejectedAt: firestore_1.FieldValue.serverTimestamp(),
                quoteRejectedBy: input.actor || "customer",
                quoteAcceptanceSubstatus: firestore_1.FieldValue.delete(),
                status: decision.nextStatus,
                customerStatus: decision.nextStatus,
                adminStatus: decision.nextStatus,
                revision: (0, bookingRevision_1.nextBookingRevision)(booking),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            }, { merge: true });
            mail = {
                to: customerEmail(booking),
                bookingNumber: str(booking.bookingNumber),
                name: customerName(booking),
                bookingId: ref.id,
                version: issued,
            };
        }
        return { decision, mail };
    });
    const row = outcome.mail;
    if (row && !outcome.decision.already) {
        if (row.to) {
            await enqueueJob({
                bookingId: row.bookingId,
                event: "rejection_customer",
                version: String(row.version),
                to: row.to,
                subject: `Quote declined · ${row.bookingNumber}`,
                html: (0, emails_1.rejectionCustomerHtml)({
                    bookingNumber: row.bookingNumber,
                    customerName: row.name,
                }),
                kind: "rejection_customer",
            });
        }
        await enqueueJob({
            bookingId: row.bookingId,
            event: "rejection_admin",
            version: String(row.version),
            to: "bookings@spires-taxis.com",
            subject: `Quote declined · ${row.bookingNumber}`,
            html: (0, emails_1.rejectionAdminHtml)({
                bookingNumber: row.bookingNumber,
                customerName: row.name,
            }),
            kind: "rejection_admin",
        });
        await audit(row.bookingId, "quote_rejected", input.actor, { version: row.version });
    }
    return {
        ok: true,
        already: outcome.decision.already,
        status: outcome.decision.nextStatus,
    };
}
exports.rejectQuote = functions.https.onCall(async (data, context) => {
    const body = (data || {});
    if (body.declineConfirmed !== true)
        throw httpsError("failed-precondition", "Confirm that you want to decline this quote.");
    if (body.token) {
        return rejectWithToken(body.token);
    }
    if (!context.auth)
        throw httpsError("unauthenticated", "Sign in required.");
    const bookingId = str(body.bookingId);
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const allowed = (0, quoteWorkflow_1.canCustomerAccept)({
        authUid: context.auth.uid,
        bookingUid: str(snap.data()?.uid),
        tokenValid: false,
    });
    if (!allowed)
        throw httpsError("permission-denied", "You cannot decline this quote.");
    return applyRejection(ref, { authorised: true, actor: context.auth.uid });
});
async function rejectWithToken(token) {
    const { hash, row } = await loadQuoteToken(token);
    if (str(row.consumedAction) && str(row.consumedAction) !== "reject") {
        throw httpsError("failed-precondition", "This quote link has already been used.");
    }
    const ref = db().collection("bookings").doc(str(row.bookingId));
    const result = await applyRejection(ref, { authorised: true, actor: "quote_link", version: Number(row.version) || undefined });
    await db().collection("quoteTokens").doc(hash).set({ consumedAction: "reject", consumedAt: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
    return result;
}
async function applyDispute(ref, actor, version) {
    const bookingSnap = await ref.get();
    if (!bookingSnap.exists)
        throw httpsError("not-found", "Booking not found.");
    const booking = bookingSnap.data() || {};
    if (version && Number(booking.quoteIssuedVersion) && version !== Number(booking.quoteIssuedVersion)) {
        throw httpsError("failed-precondition", "This quote has been replaced. Open the latest quote email.");
    }
    if (str(booking.status) === "disputed") {
        return { ok: true, already: true, status: "disputed" };
    }
    if (["cancelled", "completed"].includes(str(booking.status))) {
        throw httpsError("failed-precondition", "This booking cannot be disputed from this link.");
    }
    await ref.set({
        status: "disputed",
        customerStatus: "disputed",
        adminStatus: "disputed",
        disputeReportedAt: firestore_1.FieldValue.serverTimestamp(),
        disputeReportedBy: actor,
        disputePreviousStatus: str(booking.status),
        disputePreviousDriverId: str(booking.driverId),
        disputePreviousReturnDriverId: str(booking.returnDriverId),
        driverId: "",
        returnDriverId: "",
        revision: (0, bookingRevision_1.nextBookingRevision)(booking),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
    await enqueueJob({
        bookingId: ref.id,
        event: "dispute_admin",
        version: String(Number(booking.quoteIssuedVersion) || 1),
        to: "bookings@spires-taxis.com",
        subject: `Booking disputed · ${str(booking.bookingNumber)}`,
        html: (0, emails_1.disputeAdminHtml)({ bookingNumber: str(booking.bookingNumber), customerName: customerName(booking) }),
        kind: "dispute_admin",
    });
    await audit(ref.id, "dispute_submitted", actor, { previousStatus: str(booking.status) });
    return { ok: true, already: false, status: "disputed" };
}
exports.recordDispatchOverride = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const bookingId = str(data?.bookingId);
    const reason = str(data?.reason).slice(0, 240);
    if (!bookingId || bookingId.includes("/"))
        throw httpsError("invalid-argument", "A booking ID is required.");
    if (reason.length < 3)
        throw httpsError("invalid-argument", "Record a reason for this override.");
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    await ref.set({
        dispatchOverrideReason: reason,
        dispatchOverrideBy: actor,
        dispatchOverrideAt: firestore_1.FieldValue.serverTimestamp(),
        revision: (0, bookingRevision_1.nextBookingRevision)(snap.data()),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
    await audit(bookingId, "dispatch_override", actor, { reason });
    return { ok: true };
});
exports.retryEmailJob = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    const jobId = str(body.jobId);
    if ((!bookingId && !jobId) || bookingId.includes("/") || jobId.includes("/")) {
        throw httpsError("invalid-argument", "A booking ID or email job ID is required.");
    }
    const candidates = bookingId
        ? (await db().collection("emailJobs").where("bookingId", "==", bookingId).get()).docs
        : [await db().collection("emailJobs").doc(jobId).get()];
    let retried = 0;
    for (const candidate of candidates) {
        if (!candidate.exists || candidate.data()?.status !== "failed")
            continue;
        const changed = await db().runTransaction(async (tx) => {
            const snap = await tx.get(candidate.ref);
            if (snap.data()?.status !== "failed")
                return false;
            tx.update(candidate.ref, { status: "queued", queuedAt: firestore_1.FieldValue.serverTimestamp(), error: firestore_1.FieldValue.delete() });
            return true;
        });
        if (changed) {
            retried++;
            await audit(str(candidate.data()?.bookingId), "email_retried", actor, { jobId: candidate.id });
        }
    }
    return { ok: true, state: retried ? "requeued" : "skipped", retried };
});
exports.listBookingEmails = functions.https.onCall(async (data, context) => {
    requireAdmin(context);
    const bookingId = str(data?.bookingId);
    if (!bookingId || bookingId.includes("/"))
        throw httpsError("invalid-argument", "A booking ID is required.");
    const snap = await db().collection("emailJobs").where("bookingId", "==", bookingId).limit(20).get();
    const emails = snap.docs.map((job) => {
        const row = job.data() || {};
        const raw = row.sentAt || row.queuedAt || row.sendingAt;
        const date = raw?.toDate ? raw.toDate() : raw ? new Date(raw) : null;
        return {
            id: job.id,
            kind: str(row.kind) || str(row.event) || "email",
            status: str(row.status) || "unknown",
            at: date && !Number.isNaN(date.getTime()) ? date.toISOString() : "",
        };
    });
    emails.sort((a, b) => (a.at < b.at ? 1 : -1));
    return { ok: true, emails };
});
exports.resendQuoteEmail = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    const snap = await db().collection("bookings").doc(bookingId).get();
    if (!snap.exists)
        throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    const version = Number(booking.quoteIssuedVersion) || 0;
    if (!version)
        throw httpsError("failed-precondition", "Send the quote before resending it.");
    const to = customerEmail(booking);
    if (!to)
        throw httpsError("failed-precondition", "This booking has no email address. Call the customer on the phone number saved on the booking.");
    const token = (0, emails_1.newQuoteToken)();
    const expires = str(booking.issuedQuote?.validUntil);
    await db().collection("quoteTokens").doc(token.hash).set({
        bookingId,
        version,
        expiresAt: firestore_1.Timestamp.fromDate(expires ? new Date(expires) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
    const resend = Number(booking.quoteResendCount || 0) + 1;
    const model = quoteModel(booking, token.token);
    const queued = await enqueueJob({
        bookingId,
        event: "quote",
        version: String(version),
        mode: "resend",
        resend,
        to,
        subject: `Your Spires Taxis quote ${model.bookingNumber}`,
        html: (0, emails_1.quoteEmailHtml)(model),
        kind: "quote",
        copyTo: quoteCopyRecipients(actor, to),
    });
    await snap.ref.set({ quoteResendCount: resend, quoteEmailStatus: "queued", revision: firestore_1.FieldValue.increment(1) }, { merge: true });
    await audit(bookingId, "quote_resent", actor, { version, resend });
    return { ok: true, emailState: queued.state, version };
});
function publicView(data, id) {
    const quote = (data.issuedQuote || {});
    let paymentUrl = "";
    if (str(data.paymentLinkUrl) && data.paymentStatus !== "paid") {
        try {
            paymentUrl = (0, paymentLink_1.validatePaymentLinkUrl)(str(data.paymentLinkUrl), allowlist());
        }
        catch {
            paymentUrl = "";
        }
    }
    const buckets = (0, quoteWorkflow_1.paymentBuckets)({
        finalFarePence: finalFarePence(data),
        amountReceivedPence: Number(data.amountReceivedPence) || 0,
        paymentRequirement: str(quote.paymentRequirement),
        substatus: str(data.quoteAcceptanceSubstatus),
        hasPaymentLink: Boolean(paymentUrl),
    });
    return {
        bookingId: id,
        bookingNumber: str(data.bookingNumber),
        status: str(data.status),
        substatus: str(data.quoteAcceptanceSubstatus),
        customerName: customerName(data),
        vehicle: (0, emails_1.vehicleLabel)(str(quote.vehicleType) || str(data.vehicleType)),
        pickup: str(quote.pickup) || str(data.pickupLocation) || str(data.pickup),
        destination: str(quote.destination) || str(data.destination),
        dateTime: str(quote.dateTime) || str(data.dateTime),
        returnPickupLocation: str(quote.returnPickupLocation) || str(data.returnPickupLocation),
        returnDestination: str(quote.returnDestination) || str(data.returnDestination),
        returnPickupTime: str(quote.returnPickupTime) || str(data.returnPickupTime),
        openReturn: data.openReturn === true,
        returnDate: str(data.returnDate),
        returnNoticeNote: str(data.returnNoticeNote),
        stops: (0, journeyStops_1.normaliseStops)(data.stops, str(data.pickupLocation) || str(data.pickup), str(data.destination)).map((stop) => ({
            type: stop.type,
            address: stop.address,
            notes: stop.notes,
        })),
        returnStops: (0, journeyStops_1.normaliseStops)(data.returnStops, str(data.returnPickupLocation), str(data.returnDestination)).map((stop) => ({
            type: stop.type,
            address: stop.address,
            notes: stop.notes,
        })),
        bookingType: str(quote.bookingType) || str(data.bookingType),
        passengers: Number(data.passengers) || Number(quote.passengers) || "",
        luggage: data.luggage == null ? "" : Number(data.luggage),
        phoneOnBooking: Boolean(str(data.hirerPhone) || str(data.phone)),
        phoneMasked: (() => {
            const phone = str(data.hirerPhone) || str(data.phone);
            if (!phone)
                return "";
            const digits = phone.replace(/\D/g, "");
            return digits.length >= 4 ? `Number ending ${digits.slice(-4)}` : "Telephone number on file";
        })(),
        flightNumber: str(data.flightNumber),
        collectionArrangement: str(data.collectionArrangement),
        collectionLocation: str(data.collectionLocation),
        airportCollection: data.airportCollection === true,
        remainingBalance: (0, halfTerm_1.formatPence)(Math.max(0, finalFarePence(data) - (Number(data.amountReceivedPence) || 0))),
        depositRequired: str(quote.paymentRequirement) === "advance",
        normalFare: (0, halfTerm_1.formatPence)(Number(quote.normalFarePence) || 0),
        discount: (0, halfTerm_1.formatPence)(Number(quote.discountPence) || 0),
        finalFare: (0, halfTerm_1.formatPence)(finalFarePence(data)),
        validUntil: str(quote.validUntil),
        terms: str(quote.terms),
        collectionNote: collectionNote({ ...data, ...(quote.serviceTerms || {}) }),
        paymentRequirement: str(quote.paymentRequirement) || "later",
        paymentDescription: str(quote.paymentDescription) === "deposit" ? "Deposit" : "Full payment",
        amountRequested: (0, halfTerm_1.formatPence)(Number(quote.amountRequestedPence) || Number(quote.finalFarePence) || 0),
        paymentLabel: buckets.label,
        paymentUrl,
        paymentLinkPending: !paymentUrl && str(quote.paymentRequirement) === "advance" && buckets.stored !== "paid",
        accepted: Number(data.quoteAcceptedVersion) > 0 && Number(data.quoteAcceptedVersion) === Number(data.quoteIssuedVersion),
        rejected: Number(data.quoteRejectedVersion) > 0 && Number(data.quoteRejectedVersion) === Number(data.quoteIssuedVersion),
    };
}
function setCors(res) {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type");
}
exports.quotePublic = functions.https.onRequest(async (req, res) => {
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
        const action = str(req.body?.action);
        const token = str(req.body?.token);
        if (!token) {
            res.status(400).json({ error: "A quote link is required." });
            return;
        }
        const tokenSnap = await db().collection("quoteTokens").doc((0, emails_1.hashQuoteToken)(token)).get();
        if (!tokenSnap.exists) {
            res.status(403).json({ error: "This quote link is not valid." });
            return;
        }
        const tokenRow = tokenSnap.data() || {};
        const bookingSnap = await db().collection("bookings").doc(str(tokenRow.bookingId)).get();
        if (!bookingSnap.exists) {
            res.status(404).json({ error: "Booking not found." });
            return;
        }
        const expires = tokenRow.expiresAt?.toDate?.();
        if (expires && expires.getTime() < Date.now()) {
            res.status(400).json({ error: "This quote link has expired." });
            return;
        }
        const issuedVersion = Number(bookingSnap.data()?.quoteIssuedVersion) || 0;
        if (Number(tokenRow.version) && issuedVersion && Number(tokenRow.version) !== issuedVersion) {
            res.status(400).json({ error: "This quote has been replaced. Open the latest quote email." });
            return;
        }
        if (action === "view") {
            res.json({ ok: true, quote: publicView(bookingSnap.data() || {}, bookingSnap.id) });
            return;
        }
        if (action === "accept") {
            const result = await acceptWithToken(token, {
                phoneConfirmed: req.body?.phoneConfirmed,
                journeyConfirmed: req.body?.journeyConfirmed === true,
                termsAccepted: req.body?.termsAccepted === true,
            });
            const fresh = await bookingSnap.ref.get();
            res.json({ ...result, quote: publicView(fresh.data() || {}, fresh.id) });
            return;
        }
        if (action === "reject") {
            if (req.body?.declineConfirmed !== true) {
                res.status(400).json({ error: "Confirm that you want to decline this quote." });
                return;
            }
            const result = await rejectWithToken(token);
            const fresh = await bookingSnap.ref.get();
            res.json({ ...result, quote: publicView(fresh.data() || {}, fresh.id) });
            return;
        }
        if (action === "dispute") {
            if (req.body?.disputeConfirmed !== true) {
                res.status(400).json({ error: "Confirm that you did not request this booking." });
                return;
            }
            const loaded = await loadQuoteToken(token);
            const result = await applyDispute(bookingSnap.ref, "quote_link", Number(loaded.row.version) || undefined);
            await db().collection("quoteTokens").doc(loaded.hash).set({
                consumedAction: "dispute",
                consumedAt: firestore_1.FieldValue.serverTimestamp(),
            }, { merge: true });
            const fresh = await bookingSnap.ref.get();
            res.json({ ...result, quote: publicView(fresh.data() || {}, fresh.id) });
            return;
        }
        res.status(400).json({ error: "Unknown action." });
    }
    catch (err) {
        const message = err instanceof Error ? err.message : "Could not update the quote.";
        res.status(400).json({ error: message });
    }
});
exports.submitWebsiteQuote = functions.https.onRequest((req, res) => (0, guestHandlers_1.handleGuestBookingHttp)(req, res));
async function stampPromotionOnCreate(snap) {
    const data = snap.data() || {};
    const source = str(data.source) || (data.uid ? "customer_app" : "");
    const journey = journeyFrom({ ...data, source });
    const promotion = (0, halfTerm_1.decideHalfTermPromotion)(journey, snap.createTime?.toMillis?.() || Date.now());
    const patch = { promotion };
    if (!data.source && data.uid)
        patch.source = "customer_app";
    const customerClientWrite = (source === "customer_app" || source === "website") && data.createdByFunction !== true;
    if (customerClientWrite) {
        patch.quoteAcceptedAt = firestore_1.FieldValue.delete();
        patch.quoteAcceptedVersion = firestore_1.FieldValue.delete();
        patch.paymentLinkUrl = firestore_1.FieldValue.delete();
        patch.amountReceivedPence = firestore_1.FieldValue.delete();
        if (data.paymentStatus && data.paymentStatus !== "pending")
            patch.paymentStatus = "pending";
        const terms = (0, bookingTerms_1.onlineTermsAcceptance)({
            termsAccepted: data.termsAccepted,
            termsVersion: data.termsVersion,
            channel: source === "website" ? "website" : "customer_portal",
        });
        if (!terms.ok || data.acceptanceMethod !== terms.method) {
            patch.termsAccepted = false;
            patch.termsVersion = firestore_1.FieldValue.delete();
            patch.termsAcceptedAt = firestore_1.FieldValue.delete();
            patch.acceptanceMethod = firestore_1.FieldValue.delete();
        }
        else {
            patch.termsAccepted = true;
            patch.termsVersion = bookingTerms_1.CURRENT_BOOKING_TERMS.version;
            patch.acceptanceMethod = terms.method;
            patch.termsAcceptedAt = firestore_1.FieldValue.serverTimestamp();
        }
    }
    patch.revision = firestore_1.FieldValue.increment(1);
    await snap.ref.set(patch, { merge: true });
}
exports.recordAdditionalCharge = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    if (!bookingId || bookingId.includes("/"))
        throw httpsError("invalid-argument", "A booking ID is required.");
    const ref = db().collection("bookings").doc(bookingId);
    const result = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw httpsError("not-found", "Booking not found.");
        const booking = snap.data() || {};
        const revision = Number(booking.revision || 0);
        if (body.expectedRevision != null && Number(body.expectedRevision) !== revision) {
            throw httpsError("aborted", "The office saved this booking first. Your charge was not added. Review the latest booking and try again.");
        }
        const decision = (0, airportWaitingPolicy_2.addAdditionalCharge)(booking.additionalCharges, {
            id: str(body.id),
            amountPence: Number(body.amountPence),
            reason: str(body.reason),
        });
        if (!decision.ok)
            throw httpsError("failed-precondition", decision.error);
        const position = (0, fareMath_1.paymentPosition)((0, paymentAmount_1.agreedFarePence)({ ...booking, additionalCharges: decision.charges }), Number(booking.amountReceivedPence || 0), '');
        tx.set(ref, {
            additionalCharges: decision.charges,
            outstandingPence: position.outstandingPence,
            paymentStatus: position.stored,
            revision: revision + 1,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        return { revision: revision + 1, charges: decision.charges };
    });
    await audit(bookingId, "additional_charge_recorded", actor, { id: str(body.id), amountPence: Number(body.amountPence) });
    return { ok: true, ...result };
});
exports.recordFlightVerification = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const body = (data || {});
    const bookingId = str(body.bookingId);
    const when = str(body.verifiedLandingAt);
    const source = str(body.source);
    if (!bookingId || Number.isNaN(new Date(when).getTime()) || !source) {
        throw httpsError("invalid-argument", "A verified landing time and the source are required.");
    }
    const leg = body.leg === "return" ? "return" : "outbound";
    const prefix = leg === "return" ? "return" : "";
    const atField = prefix ? "returnVerifiedLandingAt" : "verifiedLandingAt";
    const ref = db().collection("bookings").doc(bookingId);
    await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw httpsError("not-found", "Booking not found.");
        const booking = snap.data() || {};
        const revision = Number(booking.revision || 0);
        if (body.expectedRevision != null && Number(body.expectedRevision) !== revision) {
            throw httpsError("aborted", "The office saved this booking first. The landing time was not changed.");
        }
        const previous = str(booking[atField]);
        if (previous && !str(body.reason))
            throw httpsError("failed-precondition", "A correction needs a reason.");
        const history = Array.isArray(booking.landingVerificationHistory) ? booking.landingVerificationHistory.slice(-19) : [];
        history.push({ leg, at: when, source, reason: str(body.reason), actorUid: context.auth?.uid || "", actorEmail: actor, recordedAt: new Date().toISOString() });
        const patch = {
            landingVerificationHistory: history,
            revision: revision + 1,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        };
        patch[atField] = when;
        patch[prefix ? "returnLandingStatus" : "landingStatus"] = "actual";
        patch[prefix ? "returnVerifiedLandingSource" : "verifiedLandingSource"] = source;
        patch[prefix ? "returnVerifiedLandingByUid" : "verifiedLandingByUid"] = context.auth?.uid || "";
        tx.set(ref, patch, { merge: true });
    });
    return { ok: true };
});
exports.EMAIL_SETUP_MESSAGE = emails_1.EMAIL_CONFIG_HELP;
