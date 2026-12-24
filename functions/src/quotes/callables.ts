import * as admin from "firebase-admin";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import * as functions from "firebase-functions/v1";
import { ADMIN_EMAIL, escapeHtml } from "../driverReminderEmail";
import { sendBookingReceipt } from "../sendBookingReceipt";
import {
  acceptanceAdminHtml,
  acceptanceCustomerHtml,
  EMAIL_CONFIG_HELP,
  hashQuoteToken,
  moneyOrZero,
  newQuoteToken,
  paymentRequestHtml,
  QUOTE_PAGE_ORIGIN,
  quoteEmailHtml,
  disputeAdminHtml,
  rejectionAdminHtml,
  rejectionCustomerHtml,
  sendHtmlEmail,
  vehicleLabel,
} from "./emails";
import { decideHalfTermPromotion, formatPence, poundsToPence, qualifyingReturnNow, quoteTotals, JourneyShape } from "./halfTerm";
import { handleGuestBookingHttp } from "../bookings/guestHandlers";
import { confirmationBlockReason } from "../bookings/guestRequest";
import { guestPhonesMatch, GUEST_PHONE_INVALID_MESSAGE, requireGuestPhone } from "../bookings/guestPhone";
import { leaveEnquiryQueue, restoreQuoteQueue } from "../bookings/enquiryQueueHandlers";
import { collectionMode } from "../bookings/collectionMode";
import { normaliseStops, openReturnSummary, routeSentence } from "../bookings/journeyStops";
import { quotePublicJourney } from "./quotePublicJourney";
import { onlineTermsAcceptance, CURRENT_BOOKING_TERMS } from "../terms/bookingTerms";
import { paymentLinkAllowlist, validatePaymentLinkUrl } from "./paymentLink";
import { nextReceivedPence, paymentPosition } from "./fareMath";
import { paymentDisplay, paymentDisplayRows } from "../bookings/paymentDisplay";
import { agreedFarePence, effectiveReceivedPence } from "../paymentAmount";
import {
  applyCompleteLegPatch,
  buildPaymentPatch,
  completeRecordPlan,
  type CompleteLeg,
} from "../bookings/completeAndRecord";
import { bankTransferDetailsPlainText, isBankTransferMethod } from "../bankDetails";
import { quoteCustomerTerms, withoutExpiredSignupOffer } from "../offers/messages";
import { EXECUTIVE_COMMERCE_MESSAGE, EXECUTIVE_CUSTOMER_WORDING, EXECUTIVE_PARTNER_NOTE, executiveCommerceBlocked, isExecutiveVehicle } from "./executiveService";
import { bookingRevisionDecision, nextBookingRevision } from "../bookings/bookingRevision";
import { airportWaitingTextForBooking, bookingHasAirportCollection } from "../airportWaitingPolicy";
import { timedHireAcknowledgement, timedHireIssueError } from "../timedHire";
import { addAdditionalCharge } from "../airportWaitingPolicy";
import {
  bookingMatchesStatusFilter,
  canCustomerAccept,
  canIssueQuote,
  decideAcceptance,
  decideRejection,
  emailEnqueueDecision,
  emailJobDocId,
  isQuoteAdmin,
  paymentBuckets,
  shouldMoveToConfirmedAfterPayment,
  shouldSendConfirmation,
} from "./quoteWorkflow";

export { bookingMatchesStatusFilter, shouldSendConfirmation };

const db = () => admin.firestore();

function allowlist(): string[] {
  let extra = process.env.PAYMENT_LINK_HOST_ALLOWLIST || "";
  try {
    const configured = functions.config().payments?.hosts;
    if (!extra && configured) extra = String(configured);
  } catch {
    /* config is unavailable outside the functions runtime */
  }
  return paymentLinkAllowlist(extra);
}

function httpsError(code: functions.https.FunctionsErrorCode, message: string): functions.https.HttpsError {
  return new functions.https.HttpsError(code, message);
}

function requireAdmin(context: functions.https.CallableContext): string {
  if (!context.auth) throw httpsError("unauthenticated", "Sign in required.");
  const email = String(context.auth.token.email || "");
  if (!isQuoteAdmin(email)) throw httpsError("permission-denied", "Admin access required.");
  return email.trim().toLowerCase();
}

async function audit(bookingId: string, action: string, actorEmail: string, extra: Record<string, unknown> = {}) {
  await db().collection("bookings").doc(bookingId).collection("audit").add({
    action,
    actorEmail,
    at: FieldValue.serverTimestamp(),
    ...extra,
  });
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Office copies, not a hidden copy to the sending mailbox. */
function quoteCopyRecipients(actor: string, customerTo: string): string[] {
  const customer = customerTo.trim().toLowerCase();
  const recipients = new Set<string>();
  const actorEmail = actor.trim().toLowerCase();
  if (actorEmail.includes("@") && actorEmail !== customer) recipients.add(actorEmail);
  const office = ADMIN_EMAIL.toLowerCase();
  if (office !== customer) recipients.add(office);
  return Array.from(recipients);
}

function journeyFrom(data: FirebaseFirestore.DocumentData): JourneyShape {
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

function customerEmail(data: FirebaseFirestore.DocumentData): string {
  return str(data.hirerEmail) || str(data.email);
}

function customerName(data: FirebaseFirestore.DocumentData): string {
  return str(data.hirerName) || str(data.name) || "Customer";
}

function finalFarePence(data: FirebaseFirestore.DocumentData): number {
  return agreedFarePence(data);
}

async function enqueueJob(input: {
  bookingId: string;
  event: string;
  version: string;
  mode?: "auto" | "retry" | "resend";
  resend?: number;
  to: string;
  subject: string;
  html: string;
  kind: string;
  copyTo?: string[];
}): Promise<{ jobId: string; state: "queued" | "skipped" | "requeued" }> {
  const mode = input.mode || "auto";
  const jobId = emailJobDocId(input.bookingId, input.event, input.version, input.resend || 0);
  const ref = db().collection("emailJobs").doc(jobId);
  return db().runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    const decision = emailEnqueueDecision(existing.exists ? existing.data() || {} : null, mode);
    if (decision === "skip") return { jobId, state: "skipped" as const };
    const payload = {
      bookingId: input.bookingId, event: input.event, version: input.version,
      kind: input.kind, to: input.to, subject: input.subject, html: input.html,
      copyTo: input.copyTo || [], status: "queued",
      queuedAt: FieldValue.serverTimestamp(), error: FieldValue.delete(),
    };
    tx.set(ref, payload, { merge: true });
    return { jobId, state: decision === "requeue" ? "requeued" as const : "queued" as const };
  });
}

export const processEmailJob = functions.firestore.document("emailJobs/{jobId}").onWrite(async (change) => {
  const after = change.after.exists ? change.after.data() : null;
  if (!after || after.status !== "queued") return;
  const ref = change.after.ref;
  const claimed = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.data()?.status !== "queued") return false;
    tx.update(ref, { status: "sending", sendingAt: FieldValue.serverTimestamp() });
    return true;
  });
  if (!claimed) return;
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
      if (!bookingSnap.exists) throw new Error("Booking no longer exists.");
      await sendBookingReceipt(
        bookingSnap.data(),
        after.kind === "payment_receipt" ? "payment" : "confirmation",
        String(after.bookingId),
        { throwOnError: true }
      );
      await ref.set(
        { status: "sent", sentAt: FieldValue.serverTimestamp(), providerAccepted: true },
        { merge: true }
      );
      const stamp =
        after.kind === "payment_receipt"
          ? { paymentReceiptEmailSentAt: FieldValue.serverTimestamp(), paymentReceiptEmailStatus: "sent" }
          : { confirmationEmailSentAt: FieldValue.serverTimestamp(), confirmationEmailStatus: "sent" };
      await bookingSnap.ref.set({ ...stamp, revision: FieldValue.increment(1) }, { merge: true });
      return;
    }
    const copyTo = Array.isArray(after.copyTo)
      ? after.copyTo.map((item: unknown) => String(item || "").trim()).filter(Boolean)
      : [];
    const html = withoutExpiredSignupOffer(String(after.html || ""), Date.now());
    const info = await sendHtmlEmail({
      to: String(after.to || ""),
      subject: String(after.subject || "Spires Taxis"),
      html,
      bccAdmin: after.kind !== "acceptance_admin" && after.kind !== "rejection_admin" && copyTo.length === 0,
    });
    if (after.kind === "quote") {
      const note = `<p style="font-family:Georgia,serif;color:#1a2332;">This copy confirms the quote was sent to ${escapeHtml(String(after.to || ""))}.</p>`;
      for (const copy of copyTo) {
        try {
          await sendHtmlEmail({
            to: copy,
            subject: `Copy: ${String(after.subject || "Spires Taxis quote")} sent to ${String(after.to || "")}`,
            html: note + html,
            bccAdmin: false,
          });
        } catch (copyErr) {
          const copyMessage = copyErr instanceof Error ? copyErr.message : "Quote copy failed";
          functions.logger.error("quote copy failed", { to: copy, message: copyMessage });
        }
      }
    }
    await ref.set(
      {
        status: "sent",
        sentAt: FieldValue.serverTimestamp(),
        providerAccepted: true,
        providerMessageId: info.messageId || "",
      },
      { merge: true }
    );
    if (after.kind === "payment_request") {
      await db().collection("bookings").doc(String(after.bookingId)).set(
        {
          paymentLinkEmailStatus: "sent",
          emailError: FieldValue.delete(),
          paymentLinkSentAt: FieldValue.serverTimestamp(),
          revision: FieldValue.increment(1),
        },
        { merge: true }
      );
    }
    if (after.kind === "quote") {
      await db().collection("bookings").doc(String(after.bookingId)).set(
        { quoteEmailStatus: "sent", quoteEmailSentAt: FieldValue.serverTimestamp(), emailError: FieldValue.delete(), revision: FieldValue.increment(1) },
        { merge: true }
      );
      try {
        await leaveEnquiryQueue(String(after.bookingId), {
          staffRespondedAt: FieldValue.serverTimestamp(),
          staffRespondedBy: "quote",
          staffResponseMethod: "quote",
        });
      } catch (queueErr) {
        functions.logger.error("enquiry queue update failed", queueErr);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Email failed";
    functions.logger.error("email job failed", { jobId: change.after.id, bookingId: after.bookingId, message });
    await ref.set(
      { status: "failed", failedAt: FieldValue.serverTimestamp(), error: message.slice(0, 500) },
      { merge: true }
    );
    if (["quote", "payment_request", "booking_confirmed", "payment_receipt"].includes(after.kind)) {
      const fields: Record<string, string> = { quote: "quoteEmailStatus", payment_request: "paymentLinkEmailStatus", booking_confirmed: "confirmationEmailStatus", payment_receipt: "paymentReceiptEmailStatus" };
      const field = fields[after.kind];
      await db()
        .collection("bookings")
        .doc(String(after.bookingId))
        .set({ [field]: "failed", emailError: message.slice(0, 300), revision: FieldValue.increment(1) }, { merge: true });
      if (after.kind === "quote") {
        try {
          await restoreQuoteQueue(String(after.bookingId));
        } catch (queueErr) {
          functions.logger.error("enquiry queue restore failed", queueErr);
        }
      }
    }
  }
});

export async function enqueueConfirmationIfNeeded(
  before: FirebaseFirestore.DocumentData | null,
  after: FirebaseFirestore.DocumentData,
  bookingId: string
): Promise<void> {
  if (!shouldSendConfirmation(before, after)) return;
  const to = customerEmail(after);
  if (!to) return;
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

function journeyLine(data: FirebaseFirestore.DocumentData, leg: "out" | "return"): string {
  const quote = (data.issuedQuote || {}) as Record<string, unknown>;
  if (leg === "return") {
    const flightMonitored = collectionMode(data, "return") === "flight_monitored";
    if (flightMonitored && !str(data.returnPickupTime)) {
      const date = str(data.returnArrivalDate) || str(data.returnDate);
      const flight = str(data.returnFlightNumber);
      const landing = str(data.returnLandingTime);
      const terminal = str(data.returnTerminal);
      return [
        date ? `Return on ${date}.` : "Return date not recorded.",
        "Flight-monitored collection.",
        flight ? `Flight ${flight}.` : "Flight number not recorded.",
        terminal ? `Terminal ${terminal}.` : "",
        landing ? `Scheduled arrival ${landing}.` : "",
      ].filter(Boolean).join(" ");
    }
    if (data.openReturn === true && !str(data.returnPickupTime)) return openReturnSummary(data);
    const stops = normaliseStops(data.returnStops, str(quote.returnPickupLocation) || str(data.returnPickupLocation), str(quote.returnDestination) || str(data.returnDestination));
    const when = str(quote.returnPickupTime) || str(data.returnPickupTime);
    const sentence = routeSentence(stops, when);
    return data.openReturn === true ? `${openReturnSummary(data)} ${sentence}` : sentence;
  }
  const stops = normaliseStops(data.stops, str(quote.pickup) || str(data.pickupLocation) || str(data.pickup), str(quote.destination) || str(data.destination));
  return routeSentence(stops, str(quote.dateTime) || str(data.dateTime) || str(data.pickupTime));
}

function collectionNote(data: FirebaseFirestore.DocumentData): string {
  const parts: string[] = [];
  if (bookingHasAirportCollection(data)) parts.push(airportWaitingTextForBooking(data));
  const hire = data.timedHire as { startAt?: string; includedMinutes?: number; extraRatePounds?: number; extraIntervalMinutes?: number } | undefined;
  if (hire && !timedHireIssueError({ timedHire: hire })) parts.push(timedHireAcknowledgement(hire));
  return parts.join(" ");
}

function quoteModel(data: FirebaseFirestore.DocumentData, token: string) {
  const quote = (data.issuedQuote || {}) as Record<string, unknown>;
  const paymentUrl = str(data.paymentLinkUrl);
  let safePay = "";
  if (paymentUrl && data.paymentStatus !== "paid") {
    try {
      safePay = validatePaymentLinkUrl(paymentUrl, allowlist());
    } catch {
      safePay = "";
    }
  }
  const requirement = str(quote.paymentRequirement) === "advance" ? "advance" : "later";
  return {
    bookingNumber: str(data.bookingNumber) || "Quote",
    customerName: customerName(data),
    vehicleLabel: vehicleLabel(str(quote.vehicleType) || str(data.vehicleType)),
    outbound: journeyLine(data, "out"),
    returnLeg: data.bookingType === "return" || str((data.issuedQuote as Record<string, unknown> | undefined)?.bookingType) === "return" ? journeyLine(data, "return") : "",
    normalFare: moneyOrZero(Number(quote.baseFarePence) || Number(quote.normalFarePence) || 0),
    discount: moneyOrZero(Number(quote.discountPence) || 0),
    seasonalSurcharge: moneyOrZero(Number(quote.seasonalSurchargePence) || 0),
    supplementDescription: str(quote.supplementDescription),
    supplementAmount: moneyOrZero(Number(quote.supplementAmountPence) || 0),
    finalFare: moneyOrZero(Number(quote.finalFarePence) || 0),
    validUntil: str(quote.validUntil),
    paymentRequirement: requirement as "advance" | "later",
    paymentDescription: str(quote.paymentDescription) === "deposit" ? "Deposit" : "Full payment",
    amountRequested: moneyOrZero(Number(quote.amountRequestedPence) || Number(quote.finalFarePence) || 0),
    quoteUrl: `${QUOTE_PAGE_ORIGIN}?t=${encodeURIComponent(token)}`,
    paymentUrl: safePay,
    terms: str(quote.terms),
    collectionNote: collectionNote({ ...data, ...((quote.serviceTerms || {}) as Record<string, unknown>) }),
    paymentRows: paymentDisplayRows(data),
  };
}

function readQuoteInput(data: Record<string, unknown>, booking: FirebaseFirestore.DocumentData) {
  const baseFarePence = poundsToPence(String(data.normalFarePounds ?? ""));
  const seasonalSurchargePence = str(data.seasonalSurchargePounds) ? poundsToPence(String(data.seasonalSurchargePounds)) : 0;
  const supplementAmountPence = str(data.supplementAmountPounds) ? poundsToPence(String(data.supplementAmountPounds)) : 0;
  const supplementDescription = str(data.supplementDescription).slice(0, 120);
  if (seasonalSurchargePence < 0 || supplementAmountPence < 0) {
    throw httpsError("invalid-argument", "Supplements cannot be negative.");
  }
  if (supplementAmountPence > 0 && supplementDescription.length < 3) {
    throw httpsError("invalid-argument", "Describe the custom supplement before adding it.");
  }
  const normalFarePence = baseFarePence;
  const bookingType = str(data.bookingType) || str(booking.bookingType);
  const merged: JourneyShape = {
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
  const promotion = (booking.promotion || {}) as { eligible?: boolean };
  const totals = quoteTotals({
    normalFarePence,
    promotionEligible: promotion.eligible === true,
    stillQualifyingReturn: qualifyingReturnNow(merged),
  });
  totals.finalFarePence += seasonalSurchargePence + supplementAmountPence;
  const waived = data.depositWaived === true || str(data.paymentRequirement) === "waived";
  const waiveReason = str(data.depositWaiveReason).slice(0, 240);
  if (waived && waiveReason.length < 3) {
    throw httpsError("invalid-argument", "Record a reason before waiving the deposit.");
  }
  const paymentRequirement = waived ? "later" : str(data.paymentRequirement) === "advance" ? "advance" : "later";
  const paymentDescription = str(data.paymentDescription) === "deposit" ? "deposit" : "full";
  let amountRequestedPence = totals.finalFarePence;
  if (str(data.amountRequestedPounds)) amountRequestedPence = poundsToPence(String(data.amountRequestedPounds));
  if (paymentDescription === "full") amountRequestedPence = totals.finalFarePence;
  if (paymentRequirement === "advance" && (amountRequestedPence <= 0 || amountRequestedPence > totals.finalFarePence)) {
    throw httpsError("invalid-argument", "The advance payment must be greater than zero and no more than the total fare.");
  }
  if (str(data.validUntil) && !Number.isFinite(Date.parse(str(data.validUntil)))) {
    throw httpsError("invalid-argument", "Enter a valid quote expiry date and time.");
  }
  let paymentLinkUrl = "";
  if (str(data.paymentLinkUrl)) paymentLinkUrl = validatePaymentLinkUrl(str(data.paymentLinkUrl), allowlist());
  const validUntil = str(data.validUntil);
  const standardTerms = str(data.terms) || quoteCustomerTerms(totals.discountPence);
  const customerMessage = str(data.customerMessage).slice(0, 400);
  const terms = customerMessage ? `${standardTerms} ${customerMessage}` : standardTerms;
  return { merged, totals, paymentRequirement, paymentDescription, amountRequestedPence, paymentLinkUrl, validUntil, terms, depositWaived: waived, depositWaiveReason: waived ? waiveReason : "", baseFarePence, seasonalSurchargePence, supplementAmountPence, supplementDescription };
}

function journeyPatch(input: ReturnType<typeof readQuoteInput>, raw: Record<string, unknown>, booking: FirebaseFirestore.DocumentData) {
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
    returnDate: bookingType === "return" ? (str(raw.returnDate) || str(booking.returnDate) || str(raw.returnPickupTime).slice(0, 10)) : "",
    returnArrivalDate: bookingType === "return" ? (str(raw.returnArrivalDate) || str(booking.returnArrivalDate) || str(booking.returnDate)) : "",
    vehicleType: str(raw.vehicleType) || str(input.merged.vehicleType),
    flightNumber: str(raw.flightNumber ?? booking.flightNumber),
    returnFlightNumber: bookingType === "return" ? str(raw.returnFlightNumber ?? booking.returnFlightNumber) : "",
    airportCollection: raw.airportCollection === undefined ? booking.airportCollection === true : raw.airportCollection === true,
    returnAirportCollection: bookingType === "return" && (raw.returnAirportCollection === undefined ? booking.returnAirportCollection === true : raw.returnAirportCollection === true),
    passengers: Number(raw.passengers) || undefined,
  };
}

function quoteInputError(err: unknown): never {
  if (err instanceof functions.https.HttpsError) throw err;
  const message = err instanceof Error && err.message ? err.message : "Could not save the quote.";
  throw httpsError("invalid-argument", message);
}

async function saveDraftOrIssue(data: Record<string, unknown>, context: functions.https.CallableContext, issue: boolean) {
  const actor = requireAdmin(context);
  const bookingId = str(data.bookingId);
  if (!bookingId) throw httpsError("invalid-argument", "bookingId is required.");
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const booking = snap.data() || {};
  let parsed: ReturnType<typeof readQuoteInput>;
  try {
    const fare = str(data.normalFarePounds) || String(booking.actualFare ?? "").trim();
    parsed = readQuoteInput({ ...data, normalFarePounds: fare }, booking);
  } catch (err) {
    quoteInputError(err);
  }
  const patch = journeyPatch(parsed, data, booking);
  const draft = {
    ...parsed.totals,
    baseFarePence: parsed.baseFarePence,
    seasonalSurchargePence: parsed.seasonalSurchargePence,
    supplementAmountPence: parsed.supplementAmountPence,
    supplementDescription: parsed.supplementDescription,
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
    await ref.set({ quoteDraft: draft, revision: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await audit(bookingId, "quote_draft_saved", actor, { finalFarePence: parsed.totals.finalFarePence });
    return { ok: true, emailed: false, ...parsed.totals, formatted: {
      normal: formatPence(parsed.totals.normalFarePence),
      discount: formatPence(parsed.totals.discountPence),
      final: formatPence(parsed.totals.finalFarePence),
    } };
  }
  const hireError = timedHireIssueError(booking as { timedHire?: { startAt?: string; includedMinutes?: number; itinerary?: string; extraRatePounds?: number; extraIntervalMinutes?: number } });
  if (issue && hireError) throw httpsError("failed-precondition", hireError);
  if (issue && executiveCommerceBlocked({ ...booking, vehicleType: str(data.vehicleType) || str(booking.vehicleType) })) {
    throw httpsError("failed-precondition", EXECUTIVE_COMMERCE_MESSAGE);
  }
  const gate = canIssueQuote(str(booking.status), data.reissue === true);
  if (!gate.ok) throw httpsError("failed-precondition", gate.reason || "Quote cannot be issued.");
  const version = Number(booking.quoteIssuedVersion || 0) + 1;
  const token = newQuoteToken();
  const serviceTerms = Object.fromEntries(['waitingPolicyVersion','airportCollection','returnAirportCollection','collectionArrangement','collectionLocationKind','returnCollectionArrangement','returnCollectionLocationKind','timedHire','journeyType'].filter(key => booking[key] !== undefined).map(key => [key, booking[key]]));
  const issuedQuote = { ...draft, version, issuedAt: new Date().toISOString(), serviceTerms };
  const quotes = Array.isArray(booking.quotes) ? booking.quotes.slice(-19) : [];
  quotes.push(issuedQuote);
  const buckets = paymentBuckets({
    finalFarePence: parsed.totals.finalFarePence,
    amountReceivedPence: Number(booking.amountReceivedPence) || 0,
    paymentRequirement: parsed.paymentRequirement,
    hasPaymentLink: Boolean(parsed.paymentLinkUrl || booking.paymentLinkUrl),
  });
  await db().runTransaction(async (tx) => {
    const latest = await tx.get(ref);
    if (!latest.exists || !latest.updateTime?.isEqual(snap.updateTime!)) {
      throw httpsError("aborted", "This booking changed while you were preparing the quote. Review the latest booking and try again.");
    }
    tx.set(ref,
    {
      ...patch,
      quoteDraft: draft,
      issuedQuote,
      quotes,
      quoteIssuedVersion: version,
      quoteAcceptedVersion: FieldValue.delete(),
      quoteAcceptedAt: FieldValue.delete(),
      quoteAcceptanceSubstatus: FieldValue.delete(),
      quoteAcceptedBy: FieldValue.delete(),
      quoteRejectedVersion: FieldValue.delete(),
      quoteRejectedAt: FieldValue.delete(),
      quoteRejectedBy: FieldValue.delete(),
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
      depositWaiveReason: parsed.depositWaived ? parsed.depositWaiveReason : FieldValue.delete(),
      officeNotes: str(data.officeNotes).slice(0, 500) || FieldValue.delete(),
      depositStatus: parsed.depositWaived
        ? "waived"
        : parsed.paymentDescription === "deposit" && parsed.paymentRequirement === "advance"
        ? (Number(booking.amountReceivedPence || 0) >= parsed.amountRequestedPence ? "paid" : "pending") : "not_required",
      paymentLinkUrl: parsed.paymentLinkUrl || str(booking.paymentLinkUrl) || FieldValue.delete(),
      paymentStatus: buckets.stored,
      quoteEmailStatus: "queued",
      revision: nextBookingRevision(latest.data()),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  const expiresAt = parsed.validUntil ? new Date(parsed.validUntil) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  tx.set(db().collection("quoteTokens").doc(token.hash), {
    bookingId,
    version,
    expiresAt: Timestamp.fromDate(expiresAt),
    createdAt: FieldValue.serverTimestamp(),
  });
  });
  const fresh = { ...booking, ...patch, issuedQuote, bookingNumber: booking.bookingNumber, paymentLinkUrl: parsed.paymentLinkUrl || booking.paymentLinkUrl, paymentStatus: buckets.stored };
  const model = quoteModel(fresh, token.token);
  const to = customerEmail(booking);
  let emailState: "queued" | "failed" | "skipped" = "skipped";
  if (!to) {
    emailState = "skipped";
    await ref.set(
      { quoteEmailStatus: "skipped", emailError: "No customer email. Contact the customer by phone.", revision: FieldValue.increment(1) },
      { merge: true }
    );
  } else {
    try {
      const queued = await enqueueJob({
        bookingId,
        event: "quote",
        version: String(version),
        to,
        subject: `Your Spires Taxis quote ${model.bookingNumber}`,
        html: quoteEmailHtml(model),
        kind: "quote",
        copyTo: quoteCopyRecipients(actor, to),
      });
      emailState = queued.state === "skipped" ? "skipped" : "queued";
    } catch (err) {
      emailState = "failed";
      await ref.set(
        { quoteEmailStatus: "failed", emailError: err instanceof Error ? err.message : "Could not queue email", revision: FieldValue.increment(1) },
        { merge: true }
      );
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
    } else if (parsed.paymentRequirement === "advance") {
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
      normal: formatPence(parsed.totals.normalFarePence),
      discount: formatPence(parsed.totals.discountPence),
      final: formatPence(parsed.totals.finalFarePence),
    },
  };
}

export const saveQuoteDraft = functions.https.onCall(async (data, context) => {
  return saveDraftOrIssue((data || {}) as Record<string, unknown>, context, false);
});

export const issueQuote = functions.https.onCall(async (data, context) => {
  return saveDraftOrIssue((data || {}) as Record<string, unknown>, context, true);
});

export const savePaymentLink = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as Record<string, unknown>;
  const bookingId = str(body.bookingId);
  if (!bookingId) throw httpsError("invalid-argument", "bookingId is required.");
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const clear = body.clear === true || !str(body.paymentLinkUrl);
  if (!clear && executiveCommerceBlocked(snap.data() || {})) {
    throw httpsError("failed-precondition", EXECUTIVE_COMMERCE_MESSAGE);
  }
  let paymentLinkUrl = "";
  let amountRequestedPence = 0;
  try {
    if (!clear) paymentLinkUrl = validatePaymentLinkUrl(str(body.paymentLinkUrl), allowlist());
    amountRequestedPence = str(body.amountRequestedPounds) ? poundsToPence(String(body.amountRequestedPounds)) : Number(snap.data()?.amountRequestedPence) || finalFarePence(snap.data() || {});
    if (!clear && (amountRequestedPence <= 0 || amountRequestedPence > finalFarePence(snap.data() || {}))) {
      throw new Error("The amount requested must be greater than zero and no more than the total fare.");
    }
  } catch (err) {
    quoteInputError(err);
  }
  const paymentDescription = str(body.paymentDescription) === "deposit" ? "deposit" : "full";
  await ref.set(
    {
      paymentLinkUrl: clear ? FieldValue.delete() : paymentLinkUrl,
      amountRequestedPence,
      paymentDescription,
      paymentLinkUpdatedAt: FieldValue.serverTimestamp(),
      revision: FieldValue.increment(1),
    },
    { merge: true }
  );
  await audit(bookingId, clear ? "payment_link_removed" : "payment_link_saved", actor, {
    amountRequestedPence,
    paymentDescription,
  });
  return { ok: true, saved: !clear };
});

export const sendPaymentRequest = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as Record<string, unknown>;
  const bookingId = str(body.bookingId);
  if (!bookingId) throw httpsError("invalid-argument", "bookingId is required.");
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const booking = snap.data() || {};
  if (executiveCommerceBlocked(booking)) throw httpsError("failed-precondition", EXECUTIVE_COMMERCE_MESSAGE);
  const to = customerEmail(booking);
  if (!to) throw httpsError("failed-precondition", "This booking has no email address. Call the customer on the phone number saved on the booking.");
  let paymentLinkUrl = str(body.paymentLinkUrl) || str(booking.paymentLinkUrl);
  if (body.clearLink === true) paymentLinkUrl = "";
  if (paymentLinkUrl) {
    try {
      paymentLinkUrl = validatePaymentLinkUrl(paymentLinkUrl, allowlist());
    } catch (err) {
      quoteInputError(err);
    }
  }
  const description = str(body.paymentDescription) === "deposit" || str(booking.paymentDescription) === "deposit" ? "deposit" : "full";
  let amount = Number(booking.amountRequestedPence) || finalFarePence(booking);
  if (str(body.amountRequestedPounds)) {
    try {
      amount = poundsToPence(String(body.amountRequestedPounds));
    } catch (err) {
      quoteInputError(err);
    }
  }
  const fare = finalFarePence(booking);
  const received = effectiveReceivedPence(booking);
  const outstanding = Math.max(0, fare - received);
  if (amount <= 0 || (fare > 0 && amount > outstanding)) {
    throw httpsError("invalid-argument", "The request must be greater than zero and no more than the outstanding balance.");
  }
  const method = str(body.method) || str(booking.paymentMethod);
  let instructions = "";
  if (!paymentLinkUrl && isBankTransferMethod(method)) instructions = bankTransferDetailsPlainText();
  else if (!paymentLinkUrl && method) instructions = `Please pay by ${method}. Use the booking number as the reference.`;
  else if (!paymentLinkUrl) {
    throw httpsError("failed-precondition", "Add a payment link, or choose bank transfer, cash or card, before sending the request.");
  }
  const requestId = str(body.clientRequestId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || String(Date.now());
  await ref.set(
    {
      amountRequestedPence: amount,
      paymentDescription: description,
      paymentLinkUrl: paymentLinkUrl || FieldValue.delete(),
      paymentLinkEmailStatus: "queued",
      paymentLinkUpdatedAt: FieldValue.serverTimestamp(),
      revision: FieldValue.increment(1),
    },
    { merge: true }
  );
  const confirmed = ["confirmed", "allocated", "completed"].includes(str(booking.status)) || ["confirmed", "allocated", "completed"].includes(str(booking.adminStatus));
  const queued = await enqueueJob({
    bookingId,
    event: "payment_request",
    version: requestId,
    to,
    subject: `Payment request for Spires Taxis booking ${str(booking.bookingNumber)}`,
    html: paymentRequestHtml({
      bookingNumber: str(booking.bookingNumber),
      customerName: customerName(booking),
      amount: formatPence(amount),
      description: description === "deposit" ? "Deposit" : "Payment",
      paymentUrl: paymentLinkUrl,
      instructions,
      bookingUrl: QUOTE_PAGE_ORIGIN,
      confirmed,
    }),
    kind: "payment_request",
  });
  await audit(bookingId, "payment_request_queued", actor, { emailState: queued.state, amountRequestedPence: amount });
  return { ok: true, emailState: queued.state, paid: false };
});

export const completeAndRecordPayment = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as Record<string, unknown>;
  const bookingId = str(body.bookingId);
  if (!bookingId || bookingId.includes("/")) throw httpsError("invalid-argument", "A booking ID is required.");
  const leg: CompleteLeg = str(body.leg) === "return" ? "return" : "outbound";
  const mode = str(body.mode) === "complete_only" ? "complete_only" : "complete_and_record";
  const confirmChanged = body.confirmChangedAmount === true;
  const expectedAmountRaw = body.expectedAmountPence;
  const expectedAmountPence =
    expectedAmountRaw === undefined || expectedAmountRaw === null || expectedAmountRaw === ""
      ? null
      : Math.max(0, Math.round(Number(expectedAmountRaw)));
  const requestId = str(body.clientRequestId).slice(0, 80) || `complete_${bookingId}_${leg}`;
  const differentAmountPence =
    body.amountPounds != null && String(body.amountPounds) !== ""
      ? (() => {
          try {
            return poundsToPence(String(body.amountPounds));
          } catch {
            throw httpsError("invalid-argument", "Enter the amount received.");
          }
        })()
      : null;

  const ref = db().collection("bookings").doc(bookingId);
  const auditRef = ref.collection("audit").doc();

  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw httpsError("not-found", "Booking not found.");
    const booking = (snap.data() || {}) as Record<string, unknown>;
    if (executiveCommerceBlocked(booking)) throw httpsError("failed-precondition", EXECUTIVE_COMMERCE_MESSAGE);
    if (body.expectedRevision != null && body.expectedRevision !== "") {
      const revision = bookingRevisionDecision(booking, body.expectedRevision);
      if (!revision.ok) throw httpsError("aborted", revision.reason);
    }
    if (str(booking.status) === "cancelled") {
      throw httpsError("failed-precondition", "This booking is cancelled.");
    }

    const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
    if (requestId && entries.some((entry: any) => entry && entry.clientRequestId === requestId)) {
      const plan = completeRecordPlan(booking, leg);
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

    const plan = completeRecordPlan(booking, leg);
    booking.completionOverrideReason = str(body.completionOverrideReason);
    const completeDecision = applyCompleteLegPatch(booking, leg);
    if (!completeDecision.ok) throw httpsError("failed-precondition", completeDecision.error);

    let recordAmount = 0;
    let recordMode: "complete_only" | "complete_and_record" = "complete_only";

    if (mode === "complete_only" || plan.reason === "account" || plan.reason === "paid") {
      recordMode = "complete_only";
      recordAmount = 0;
    } else if (differentAmountPence != null) {
      if (differentAmountPence <= 0) throw httpsError("invalid-argument", "Enter an amount greater than zero.");
      if (plan.reason === "fare_unknown") {
        throw httpsError("failed-precondition", "Set the fare before recording payment.");
      }
      recordMode = "complete_and_record";
      recordAmount = Math.min(differentAmountPence, Math.max(differentAmountPence, plan.outstandingPence));
      if (plan.outstandingPence > 0) {
        recordAmount = Math.min(differentAmountPence, plan.outstandingPence);
      }
    } else if (plan.mode === "complete_and_record") {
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
    } else {
      recordMode = "complete_only";
      recordAmount = 0;
    }

    const method = plan.methodKnown ? plan.paymentMethod : str(body.method);
    const patch: Record<string, unknown> = {
      ...completeDecision.patch,
      revision: nextBookingRevision(booking),
      updatedAt: FieldValue.serverTimestamp(),
      [completeDecision.completedAtField]: new Date().toISOString(),
      [`${leg}CompletedByUid`]: context.auth?.uid || "",
    };

    if (recordMode === "complete_and_record" && recordAmount > 0) {
      const pay = buildPaymentPatch(booking, recordAmount, method, leg, requestId, actor);
      if (!pay.ok) throw httpsError("failed-precondition", pay.error);
      Object.assign(patch, pay.patch);
      patch.paymentRecordedAt = FieldValue.serverTimestamp();
      if (pay.position.stored === "paid") {
        patch.paidAt = booking.paidAt || FieldValue.serverTimestamp();
      }
    }

    tx.set(ref, patch, { merge: true });
    tx.set(auditRef, {
      action: recordMode === "complete_and_record" ? "complete_and_record_payment" : "leg_completed",
      actorEmail: actor,
      at: FieldValue.serverTimestamp(),
      leg,
      amountRecordedPence: recordAmount,
      paymentMethod: method || "",
      bookingStatus: completeDecision.nextStatus,
      clientRequestId: requestId,
      completionOverrideReason: str(body.completionOverrideReason),
    });

    const journeyLabel = leg === "return" ? "Return" : "Outbound";
    const amountLabel =
      recordAmount > 0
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

export const recordManualPayment = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as Record<string, unknown>;
  const bookingId = str(body.bookingId);
  if (!bookingId || bookingId.includes("/")) throw httpsError("invalid-argument", "A booking ID is required.");
  const mode = str(body.mode) === "add" || str(body.mode) === "correct" ? str(body.mode) : "set_total";
  if (mode === "correct" && str(body.reason).length < 3) {
    throw httpsError("invalid-argument", "Add a short reason for this correction.");
  }
  let amountReceivedPence: number;
  try {
    amountReceivedPence = poundsToPence(String(mode === "set_total" ? body.amountReceivedPounds ?? "" : body.amountPounds ?? ""));
  } catch {
    throw httpsError(
      "invalid-argument",
      mode === "add" ? "Enter the amount received." : mode === "correct" ? "Enter the corrected total received." : "Enter the total received so far in pounds and pence."
    );
  }
  const method = str(body.method) || "bank transfer";
  const ref = db().collection("bookings").doc(bookingId);
  const auditRef = ref.collection("audit").doc();
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    if (executiveCommerceBlocked(booking)) throw httpsError("failed-precondition", EXECUTIVE_COMMERCE_MESSAGE);
    if (body.expectedRevision != null && body.expectedRevision !== "") {
      const revision = bookingRevisionDecision(booking, body.expectedRevision);
      if (!revision.ok) throw httpsError("aborted", revision.reason);
    }
    if (booking.status === "cancelled") throw httpsError("failed-precondition", "This booking is cancelled. Review its payments before making changes.");
    if (finalFarePence(booking) <= 0) throw httpsError("failed-precondition", "Set the fare before recording payment.");
    const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
    const requestId = str(body.clientRequestId).slice(0, 80);
    if (requestId && entries.some((entry) => entry && entry.clientRequestId === requestId)) {
      const existing = paymentPosition(finalFarePence(booking), Number(booking.amountReceivedPence) || 0, str(booking.paymentStatus));
      return { ok: true, duplicate: true, label: existing.label, paymentStatus: existing.stored, confirmed: false };
    }
    const next = mode === "set_total"
      ? { ok: true as const, next: amountReceivedPence }
      : nextReceivedPence({
          mode: mode === "correct" ? "correct" : "add",
          currentReceivedPence: Number(booking.amountReceivedPence) || 0,
          amountPence: amountReceivedPence,
        });
    if (!next.ok) throw httpsError("invalid-argument", next.error);
    amountReceivedPence = next.next;
    const position = paymentPosition(finalFarePence(booking), amountReceivedPence, str(body.statusOverride) === "refunded" ? "refunded" : "");
    const buckets = {
      stored: position.stored,
      label: position.label,
      outstandingPence: position.outstandingPence,
    };
    const required = Number(booking.issuedQuote?.amountRequestedPence) || Number(booking.amountRequestedPence) || finalFarePence(booking);
    const paymentVerified = amountReceivedPence >= required && required > 0;
    const move = !confirmationBlockReason(booking) && shouldMoveToConfirmedAfterPayment({
      acceptedVersion: Number(booking.quoteAcceptedVersion) || null,
      issuedVersion: Number(booking.quoteIssuedVersion) || null,
      paymentVerified, status: str(booking.status),
    });
    const leg = str(body.leg);
    const entry = {
      clientRequestId: requestId,
      mode,
      amountPence: mode === "add" ? poundsToPence(String(body.amountPounds ?? "0")) : amountReceivedPence,
      method,
      paidOn: str(body.paidOn).slice(0, 10),
      note: str(body.note).slice(0, 240),
      reason: str(body.reason).slice(0, 240),
      at: new Date().toISOString(),
      ...(leg === "outbound" || leg === "return" ? { leg } : {}),
    };
    const patch: Record<string, unknown> = {
      revision: nextBookingRevision(booking),
      amountReceivedPence, outstandingPence: buckets.outstandingPence,
      overpaymentPence: Math.max(0, amountReceivedPence - finalFarePence(booking)),
      paymentMethod: method, paymentStatus: buckets.stored, paymentVerified,
        lastPaymentSource: "office",
      depositStatus: booking.depositRequired ? (amountReceivedPence >= Math.round(Number(booking.depositAmount || 0) * 100) && Number(booking.depositAmount || 0) > 0 ? "paid" : "pending") : (booking.depositStatus || "not_required"),
      paymentEntries: [...entries, entry].slice(-50),
      paymentRecordedAt: FieldValue.serverTimestamp(),
      paymentRecordedBy: actor, updatedAt: FieldValue.serverTimestamp(),
      paidAt: buckets.stored === "paid" ? (booking.paidAt || FieldValue.serverTimestamp()) : FieldValue.delete(),
    };
    if (move) {
      patch.status = "confirmed";
      patch.customerStatus = "confirmed";
      patch.adminStatus = "confirmed";
      patch.quoteAcceptanceSubstatus = FieldValue.delete();
    }
    if (Number(booking.amountReceivedPence || 0) !== amountReceivedPence || booking.paymentMethod !== method || move || mode === "correct") {
      tx.set(ref, patch, { merge: true });
      tx.set(auditRef, {
        action: mode === "correct" ? "payment_corrected" : "payment_recorded",
        actorEmail: actor, at: FieldValue.serverTimestamp(),
        previousAmountReceivedPence: Number(booking.amountReceivedPence || 0), amountReceivedPence,
        outstandingPence: buckets.outstandingPence, method, paymentStatus: buckets.stored, movedToConfirmed: move,
        reason: str(body.reason).slice(0, 240),
        overpaymentPence: patch.overpaymentPence,
      });
    }
    return { ok: true, duplicate: false, label: buckets.label, paymentStatus: buckets.stored, confirmed: move, overpaymentPence: patch.overpaymentPence };
  });
});

export const recordManualAcceptance = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const bookingId = str((data as { bookingId?: string })?.bookingId);
  const reason = str((data as { reason?: string })?.reason).slice(0, 240);
  if (reason.length < 3) throw httpsError("invalid-argument", "Record why staff are confirming this booking.");
  const ref = db().collection("bookings").doc(bookingId);
  await ref.set({
    staffConfirmationReason: reason,
    staffConfirmedAt: FieldValue.serverTimestamp(),
    staffConfirmedBy: actor,
  }, { merge: true });
  const result = await applyAcceptance(ref, {
    authorised: true,
    actor: actor,
    onBehalf: true,
  });
  await audit(bookingId, "staff_confirmation", actor, { reason });
  return result;
});

type AcceptanceMail = {
  to: string;
  confirmed: boolean;
  bookingNumber: string;
  name: string;
  final: string;
  bookingId: string;
  version: number;
  international: boolean;
  vehicleNote: string;
  fareAcceptedPence: number;
};

type CustomerConfirm = {
  phoneConfirmed?: unknown;
  journeyConfirmed?: unknown;
  termsAccepted?: unknown;
};

function requireCustomerConfirm(booking: FirebaseFirestore.DocumentData, confirm: CustomerConfirm | undefined): string {
  if (!confirm || confirm.journeyConfirmed !== true) {
    throw httpsError("failed-precondition", "Confirm that you requested this journey and that the booking details are correct.");
  }
  if (confirm.termsAccepted !== true) {
    throw httpsError("failed-precondition", "Accept the quoted fare and the booking terms, waiting charges and cancellation policy.");
  }
  const typed = requireGuestPhone(str(confirm.phoneConfirmed));
  if (!typed) throw httpsError("invalid-argument", GUEST_PHONE_INVALID_MESSAGE);
  const stored = str(booking.hirerPhone) || str(booking.phone);
  if (stored && !guestPhonesMatch(stored, typed)) {
    throw httpsError("failed-precondition", "Enter the telephone number saved on this booking.");
  }
  return typed;
}

async function applyAcceptance(
  ref: FirebaseFirestore.DocumentReference,
  input: { authorised: boolean; actor: string; onBehalf?: boolean; version?: number; confirm?: CustomerConfirm; tokenHash?: string }
) {
  const outcome = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    if (executiveCommerceBlocked(booking)) throw httpsError("failed-precondition", EXECUTIVE_COMMERCE_MESSAGE);
    const confirmedPhone = input.onBehalf ? "" : requireCustomerConfirm(booking, input.confirm);
    const issued = Number(booking.quoteIssuedVersion) || 0;
    const requested = input.version || issued;
    const issuedQuote = (booking.issuedQuote || {}) as { validUntil?: string; paymentRequirement?: string; amountRequestedPence?: number };
    const validUntil = str(issuedQuote.validUntil);
    const decision = decideAcceptance({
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
    const followUpBlock = decision.nextStatus === "confirmed" ? confirmationBlockReason(booking) : "";
    if (followUpBlock) throw httpsError("failed-precondition", followUpBlock);
    let mail: AcceptanceMail | null = null;
    if (!decision.already || (decision.nextStatus === "confirmed" && !["confirmed", "allocated", "completed"].includes(str(booking.status)))) {
      const patch: Record<string, unknown> = {
        quoteAcceptedVersion: issued,
        acceptedServiceTerms: booking.issuedQuote?.serviceTerms || booking.acceptedServiceTerms || {},
        quoteAcceptedAt: FieldValue.serverTimestamp(),
        quoteAcceptedBy: input.onBehalf ? `admin:${input.actor}` : input.actor || "customer",
        quoteAcceptanceMethod: input.onBehalf ? "admin" : "customer_confirm",
        termsAcceptedAtQuote: true,
        termsVersionAccepted: str(booking.termsVersion) || CURRENT_BOOKING_TERMS.version,
        fareAcceptedPence: finalFarePence(booking),
        telephoneConfirmed: input.onBehalf ? booking.telephoneConfirmed === true : true,
        customerAccepted: true,
        status: decision.nextStatus,
        customerStatus: decision.nextStatus,
        adminStatus: decision.nextStatus,
        revision: nextBookingRevision(booking),
        updatedAt: FieldValue.serverTimestamp(),
        ...(confirmedPhone && !(str(booking.hirerPhone) || str(booking.phone))
          ? { phone: confirmedPhone, hirerPhone: confirmedPhone }
          : {}),
      };
      if (decision.substatus) patch.quoteAcceptanceSubstatus = decision.substatus;
      else patch.quoteAcceptanceSubstatus = FieldValue.delete();
      tx.set(ref, patch, { merge: true });
      if (input.tokenHash) {
        tx.set(db().collection("quoteTokens").doc(input.tokenHash), {
          consumedAction: "accept",
          consumedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      mail = {
        to: customerEmail(booking),
        confirmed: decision.nextStatus === "confirmed",
        bookingNumber: str(booking.bookingNumber),
        name: customerName(booking),
        final: formatPence(finalFarePence(booking)),
        bookingId: ref.id,
        version: issued,
        international: booking.brand === "spires_international",
        vehicleNote: isExecutiveVehicle(str(booking.vehicleType))
          ? `${EXECUTIVE_CUSTOMER_WORDING} ${EXECUTIVE_PARTNER_NOTE}`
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
        html: acceptanceCustomerHtml({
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
      html: acceptanceAdminHtml({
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
      termsVersion: CURRENT_BOOKING_TERMS.version,
      telephoneConfirmed: !input.onBehalf,
    });
    if (!input.onBehalf) {
      await audit(row.bookingId, "telephone_confirmed", input.actor, { version: row.version });
      await audit(row.bookingId, "terms_accepted_at_quote", input.actor, {
        version: row.version,
        termsVersion: CURRENT_BOOKING_TERMS.version,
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

export const acceptQuote = functions.https.onCall(async (data, context) => {
  const body = (data || {}) as CustomerConfirm & { bookingId?: string; token?: string };
  if (body.token) {
    return acceptWithToken(body.token, body);
  }
  if (!context.auth) throw httpsError("unauthenticated", "Sign in required.");
  const bookingId = str(body.bookingId);
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const allowed = canCustomerAccept({
    authUid: context.auth.uid,
    bookingUid: str(snap.data()?.uid),
    tokenValid: false,
  });
  if (!allowed) throw httpsError("permission-denied", "You cannot accept this quote.");
  return applyAcceptance(ref, { authorised: true, actor: context.auth.uid, confirm: body });
});

async function loadQuoteToken(token: string) {
  const hash = hashQuoteToken(token);
  const tokenSnap = await db().collection("quoteTokens").doc(hash).get();
  if (!tokenSnap.exists) throw httpsError("permission-denied", "This quote link is not valid.");
  const row = tokenSnap.data() || {};
  const expires = row.expiresAt?.toDate?.() as Date | undefined;
  if (expires && expires.getTime() < Date.now()) throw httpsError("failed-precondition", "This quote link has expired.");
  return { hash, row };
}

async function acceptWithToken(token: string, confirm: CustomerConfirm) {
  const { hash, row } = await loadQuoteToken(token);
  if (str(row.consumedAction) && str(row.consumedAction) !== "accept") {
    throw httpsError("failed-precondition", "This quote link has already been used.");
  }
  const ref = db().collection("bookings").doc(str(row.bookingId));
  return applyAcceptance(ref, { authorised: true, actor: "quote_link", version: Number(row.version) || undefined, confirm, tokenHash: hash });
}

type RejectionMail = {
  to: string;
  bookingNumber: string;
  name: string;
  bookingId: string;
  version: number;
};

async function applyRejection(
  ref: FirebaseFirestore.DocumentReference,
  input: { authorised: boolean; actor: string; version?: number }
) {
  const outcome = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    if (executiveCommerceBlocked(booking)) throw httpsError("failed-precondition", EXECUTIVE_COMMERCE_MESSAGE);
    const issued = Number(booking.quoteIssuedVersion) || 0;
    const requested = input.version || issued;
    const issuedQuote = (booking.issuedQuote || {}) as { validUntil?: string };
    const validUntil = str(issuedQuote.validUntil);
    const decision = decideRejection({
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
    let mail: RejectionMail | null = null;
    if (!decision.already) {
      tx.set(
        ref,
        {
          quoteRejectedVersion: issued,
          quoteRejectedAt: FieldValue.serverTimestamp(),
          quoteRejectedBy: input.actor || "customer",
          quoteAcceptanceSubstatus: FieldValue.delete(),
          status: decision.nextStatus,
          customerStatus: decision.nextStatus,
          adminStatus: decision.nextStatus,
          revision: nextBookingRevision(booking),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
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
        html: rejectionCustomerHtml({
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
      html: rejectionAdminHtml({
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

export const rejectQuote = functions.https.onCall(async (data, context) => {
  const body = (data || {}) as { bookingId?: string; token?: string; declineConfirmed?: unknown };
  if (body.declineConfirmed !== true) throw httpsError("failed-precondition", "Confirm that you want to decline this quote.");
  if (body.token) {
    return rejectWithToken(body.token);
  }
  if (!context.auth) throw httpsError("unauthenticated", "Sign in required.");
  const bookingId = str(body.bookingId);
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const allowed = canCustomerAccept({
    authUid: context.auth.uid,
    bookingUid: str(snap.data()?.uid),
    tokenValid: false,
  });
  if (!allowed) throw httpsError("permission-denied", "You cannot decline this quote.");
  return applyRejection(ref, { authorised: true, actor: context.auth.uid });
});

async function rejectWithToken(token: string) {
  const { hash, row } = await loadQuoteToken(token);
  if (str(row.consumedAction) && str(row.consumedAction) !== "reject") {
    throw httpsError("failed-precondition", "This quote link has already been used.");
  }
  const ref = db().collection("bookings").doc(str(row.bookingId));
  const result = await applyRejection(ref, { authorised: true, actor: "quote_link", version: Number(row.version) || undefined });
  await db().collection("quoteTokens").doc(hash).set({ consumedAction: "reject", consumedAt: FieldValue.serverTimestamp() }, { merge: true });
  return result;
}

async function applyDispute(ref: FirebaseFirestore.DocumentReference, actor: string, version?: number) {
  const bookingSnap = await ref.get();
  if (!bookingSnap.exists) throw httpsError("not-found", "Booking not found.");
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
    disputeReportedAt: FieldValue.serverTimestamp(),
    disputeReportedBy: actor,
    disputePreviousStatus: str(booking.status),
    disputePreviousDriverId: str(booking.driverId),
    disputePreviousReturnDriverId: str(booking.returnDriverId),
    driverId: "",
    returnDriverId: "",
    revision: nextBookingRevision(booking),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await enqueueJob({
    bookingId: ref.id,
    event: "dispute_admin",
    version: String(Number(booking.quoteIssuedVersion) || 1),
    to: "bookings@spires-taxis.com",
    subject: `Booking disputed · ${str(booking.bookingNumber)}`,
    html: disputeAdminHtml({ bookingNumber: str(booking.bookingNumber), customerName: customerName(booking) }),
    kind: "dispute_admin",
  });
  await audit(ref.id, "dispute_submitted", actor, { previousStatus: str(booking.status) });
  return { ok: true, already: false, status: "disputed" };
}

export const recordDispatchOverride = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const bookingId = str((data as { bookingId?: string })?.bookingId);
  const reason = str((data as { reason?: string })?.reason).slice(0, 240);
  if (!bookingId || bookingId.includes("/")) throw httpsError("invalid-argument", "A booking ID is required.");
  if (reason.length < 3) throw httpsError("invalid-argument", "Record a reason for this override.");
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  await ref.set({
    dispatchOverrideReason: reason,
    dispatchOverrideBy: actor,
    dispatchOverrideAt: FieldValue.serverTimestamp(),
    revision: nextBookingRevision(snap.data()),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await audit(bookingId, "dispatch_override", actor, { reason });
  return { ok: true };
});

export const retryEmailJob = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as { jobId?: string; bookingId?: string };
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
    if (!candidate.exists || candidate.data()?.status !== "failed") continue;
    const changed = await db().runTransaction(async (tx) => {
      const snap = await tx.get(candidate.ref);
      if (snap.data()?.status !== "failed") return false;
      tx.update(candidate.ref, { status: "queued", queuedAt: FieldValue.serverTimestamp(), error: FieldValue.delete() });
      return true;
    });
    if (changed) {
      retried++;
      await audit(str(candidate.data()?.bookingId), "email_retried", actor, { jobId: candidate.id });
    }
  }
  return { ok: true, state: retried ? "requeued" : "skipped", retried };
});

export const listBookingEmails = functions.https.onCall(async (data, context) => {
  requireAdmin(context);
  const bookingId = str((data as { bookingId?: string })?.bookingId);
  if (!bookingId || bookingId.includes("/")) throw httpsError("invalid-argument", "A booking ID is required.");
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

export const resendQuoteEmail = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as { bookingId?: string };
  const bookingId = str(body.bookingId);
  const snap = await db().collection("bookings").doc(bookingId).get();
  if (!snap.exists) throw httpsError("not-found", "Booking not found.");
  const booking = snap.data() || {};
  const version = Number(booking.quoteIssuedVersion) || 0;
  if (!version) throw httpsError("failed-precondition", "Send the quote before resending it.");
  const to = customerEmail(booking);
  if (!to) throw httpsError("failed-precondition", "This booking has no email address. Call the customer on the phone number saved on the booking.");
  const token = newQuoteToken();
  const expires = str(booking.issuedQuote?.validUntil);
  await db().collection("quoteTokens").doc(token.hash).set({
    bookingId,
    version,
    expiresAt: Timestamp.fromDate(expires ? new Date(expires) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
    createdAt: FieldValue.serverTimestamp(),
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
    html: quoteEmailHtml(model),
    kind: "quote",
    copyTo: quoteCopyRecipients(actor, to),
  });
  await snap.ref.set({ quoteResendCount: resend, quoteEmailStatus: "queued", revision: FieldValue.increment(1) }, { merge: true });
  await audit(bookingId, "quote_resent", actor, { version, resend });
  return { ok: true, emailState: queued.state, version };
});

function publicView(data: FirebaseFirestore.DocumentData, id: string) {
  const quote = (data.issuedQuote || {}) as Record<string, unknown>;
  let paymentUrl = "";
  if (str(data.paymentLinkUrl) && data.paymentStatus !== "paid") {
    try {
      paymentUrl = validatePaymentLinkUrl(str(data.paymentLinkUrl), allowlist());
    } catch {
      paymentUrl = "";
    }
  }
  const buckets = paymentBuckets({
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
    vehicle: vehicleLabel(str(quote.vehicleType) || str(data.vehicleType)),
    pickup: str(quote.pickup) || str(data.pickupLocation) || str(data.pickup),
    destination: str(quote.destination) || str(data.destination),
    dateTime: str(quote.dateTime) || str(data.dateTime),
    ...quotePublicJourney(data, quote),
    stops: normaliseStops(data.stops, str(data.pickupLocation) || str(data.pickup), str(data.destination)).map((stop) => ({
      type: stop.type,
      address: stop.address,
      notes: stop.notes,
    })),
    returnStops: normaliseStops(data.returnStops, str(data.returnPickupLocation), str(data.returnDestination)).map((stop) => ({
      type: stop.type,
      address: stop.address,
      notes: stop.notes,
    })),
    bookingType: str(quote.bookingType) || str(data.bookingType),
    passengers: Number(data.passengers) || Number(quote.passengers) || "",
    luggage: (() => {
      const raw = data.luggage ?? data.luggagePieces ?? quote.luggage;
      if (raw == null || raw === "") return "";
      if (typeof raw === "string") {
        const text = raw.trim();
        if (!text || text === "null" || text === "undefined") return "";
        const count = Number(text);
        return Number.isFinite(count) && String(count) === text ? count : text;
      }
      const count = Number(raw);
      return Number.isFinite(count) ? count : "";
    })(),
    phoneOnBooking: Boolean(str(data.hirerPhone) || str(data.phone)),
    phoneMasked: (() => {
      const phone = str(data.hirerPhone) || str(data.phone);
      if (!phone) return "";
      const digits = phone.replace(/\D/g, "");
      return digits.length >= 4 ? `Number ending ${digits.slice(-4)}` : "Telephone number on file";
    })(),
    flightNumber: str(data.flightNumber),
    collectionArrangement: str(data.collectionArrangement),
    collectionLocation: str(data.collectionLocation),
    airportCollection: data.airportCollection === true,
    landingTime: str(data.landingTime),
    terminal: str(data.terminal),
    remainingBalance: formatPence(paymentDisplay(data).totalOutstandingPence),
    paymentRows: paymentDisplayRows(data),
    fareLabel: paymentDisplay(data).fareLabel,
    depositRequired: str(quote.paymentRequirement) === "advance" && str(quote.paymentDescription) === "deposit",
    normalFare: formatPence(Number(quote.normalFarePence) || 0),
    discount: formatPence(Number(quote.discountPence) || 0),
    finalFare: formatPence(finalFarePence(data)),
    validUntil: str(quote.validUntil),
    terms: str(quote.terms),
    collectionNote: collectionNote({ ...data, ...((quote.serviceTerms || {}) as Record<string, unknown>) }),
    paymentRequirement: str(quote.paymentRequirement) || "later",
    paymentDescription: str(quote.paymentDescription) === "deposit" ? "Deposit" : "Full payment",
    amountRequested: formatPence(Number(quote.amountRequestedPence) || Number(quote.finalFarePence) || 0),
    paymentLabel: buckets.label,
    paymentUrl,
    paymentLinkPending: !paymentUrl && str(quote.paymentRequirement) === "advance" && buckets.stored !== "paid",
    accepted: Number(data.quoteAcceptedVersion) > 0 && Number(data.quoteAcceptedVersion) === Number(data.quoteIssuedVersion),
    rejected: Number(data.quoteRejectedVersion) > 0 && Number(data.quoteRejectedVersion) === Number(data.quoteIssuedVersion),
  };
}

function setCors(res: functions.Response) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type");
}

export const quotePublic = functions.https.onRequest(async (req, res) => {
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
    const tokenSnap = await db().collection("quoteTokens").doc(hashQuoteToken(token)).get();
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
    const expires = tokenRow.expiresAt?.toDate?.() as Date | undefined;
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
        consumedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      const fresh = await bookingSnap.ref.get();
      res.json({ ...result, quote: publicView(fresh.data() || {}, fresh.id) });
      return;
    }
    res.status(400).json({ error: "Unknown action." });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not update the quote.";
    res.status(400).json({ error: message });
  }
});

export const submitWebsiteQuote = functions.https.onRequest((req, res) => handleGuestBookingHttp(req, res));

export async function stampPromotionOnCreate(
  snap: FirebaseFirestore.DocumentSnapshot
): Promise<void> {
  const data = snap.data() || {};
  const source = str(data.source) || (data.uid ? "customer_app" : "");
  const journey = journeyFrom({ ...data, source });
  const promotion = decideHalfTermPromotion(journey, snap.createTime?.toMillis?.() || Date.now());
  const patch: Record<string, unknown> = { promotion };
  if (!data.source && data.uid) patch.source = "customer_app";
  const customerClientWrite = (source === "customer_app" || source === "website") && data.createdByFunction !== true;
  if (customerClientWrite) {
    patch.quoteAcceptedAt = FieldValue.delete();
    patch.quoteAcceptedVersion = FieldValue.delete();
    patch.paymentLinkUrl = FieldValue.delete();
    patch.amountReceivedPence = FieldValue.delete();
    if (data.paymentStatus && data.paymentStatus !== "pending") patch.paymentStatus = "pending";
    const terms = onlineTermsAcceptance({
      termsAccepted: data.termsAccepted,
      termsVersion: data.termsVersion,
      channel: source === "website" ? "website" : "customer_portal",
    });
    if (!terms.ok || data.acceptanceMethod !== terms.method) {
      patch.termsAccepted = false;
      patch.termsVersion = FieldValue.delete();
      patch.termsAcceptedAt = FieldValue.delete();
      patch.acceptanceMethod = FieldValue.delete();
    } else {
      patch.termsAccepted = true;
      patch.termsVersion = CURRENT_BOOKING_TERMS.version;
      patch.acceptanceMethod = terms.method;
      patch.termsAcceptedAt = FieldValue.serverTimestamp();
    }
  }
  patch.revision = FieldValue.increment(1);
  await snap.ref.set(patch, { merge: true });
}

export const recordAdditionalCharge = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as { bookingId?: string; id?: string; amountPence?: number; reason?: string; expectedRevision?: number };
  const bookingId = str(body.bookingId);
  if (!bookingId || bookingId.includes("/")) throw httpsError("invalid-argument", "A booking ID is required.");
  const ref = db().collection("bookings").doc(bookingId);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    const revision = Number(booking.revision || 0);
    if (body.expectedRevision != null && Number(body.expectedRevision) !== revision) {
      throw httpsError("aborted", "The office saved this booking first. Your charge was not added. Review the latest booking and try again.");
    }
    const decision = addAdditionalCharge(booking.additionalCharges as Array<{ id?: string; amountPence?: number; reason?: string }>, {
      id: str(body.id),
      amountPence: Number(body.amountPence),
      reason: str(body.reason),
    });
    if (!decision.ok) throw httpsError("failed-precondition", decision.error);
    const position = paymentPosition(agreedFarePence({ ...booking, additionalCharges: decision.charges }), Number(booking.amountReceivedPence || 0), '');
    tx.set(ref, {
      additionalCharges: decision.charges,
      outstandingPence: position.outstandingPence,
      paymentStatus: position.stored,
      revision: revision + 1,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { revision: revision + 1, charges: decision.charges };
  });
  await audit(bookingId, "additional_charge_recorded", actor, { id: str(body.id), amountPence: Number(body.amountPence) });
  return { ok: true, ...result };
});

export const recordFlightVerification = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const body = (data || {}) as { bookingId?: string; leg?: string; verifiedLandingAt?: string; source?: string; reason?: string; expectedRevision?: number };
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
    if (!snap.exists) throw httpsError("not-found", "Booking not found.");
    const booking = snap.data() || {};
    const revision = Number(booking.revision || 0);
    if (body.expectedRevision != null && Number(body.expectedRevision) !== revision) {
      throw httpsError("aborted", "The office saved this booking first. The landing time was not changed.");
    }
    const previous = str(booking[atField]);
    if (previous && !str(body.reason)) throw httpsError("failed-precondition", "A correction needs a reason.");
    const history = Array.isArray(booking.landingVerificationHistory) ? booking.landingVerificationHistory.slice(-19) : [];
    history.push({ leg, at: when, source, reason: str(body.reason), actorUid: context.auth?.uid || "", actorEmail: actor, recordedAt: new Date().toISOString() });
    const patch: Record<string, unknown> = {
      landingVerificationHistory: history,
      revision: revision + 1,
      updatedAt: FieldValue.serverTimestamp(),
    };
    patch[atField] = when;
    patch[prefix ? "returnLandingStatus" : "landingStatus"] = "actual";
    patch[prefix ? "returnVerifiedLandingSource" : "verifiedLandingSource"] = source;
    patch[prefix ? "returnVerifiedLandingByUid" : "verifiedLandingByUid"] = context.auth?.uid || "";
    tx.set(ref, patch, { merge: true });
  });
  return { ok: true };
});

export const EMAIL_SETUP_MESSAGE = EMAIL_CONFIG_HELP;
