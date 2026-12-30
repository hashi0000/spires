import * as functions from "firebase-functions/v1";
import * as admin from "firebase-admin";
import { getTransporter, mailFrom, reminderConfigOk, escapeHtml } from "./driverReminderEmail";
import { confirmationTermsParagraph } from "./terms/bookingTerms";
import { isQuoteAdmin } from "./quotes/quoteWorkflow";
import { emailJourneyText } from "./bookings/journeyStops";
import { resolveCustomerDocument, type CustomerDocumentType, type ResolvedCustomerDocument } from "./documentType";
import { generateBookingPDF } from "./pdfGenerator";

type EmailDocType = CustomerDocumentType;

const getIntroCopy = (type: EmailDocType, confirmed: boolean) => {
  switch (type) {
    case "payment":
    case "payment_receipt":
      return `<p>We've received your payment. Your receipt is attached below.</p>`;
    case "payment_request":
    case "quote_accepted_payment":
      return `<p>This is a payment request for your booking with Spires Taxis. Please arrange payment for the fare amount shown in the attached document. This does not confirm the journey.</p>`;
    case "quote_request":
      return `<p>We have received your quote request. The attached document is not a booking confirmation.</p>`;
    case "quote":
      return `<p>Your quotation is attached. Please review it before accepting. This is not a booking confirmation.</p>`;
    case "quote_accepted":
      return `<p>Your quote has been accepted. The journey is not confirmed until any outstanding requirement is complete.</p>`;
    case "cancelled":
    case "quote_rejected":
    case "disputed":
      return `<p>The attached document records the current status of this journey. It is not a booking confirmation.</p>`;
    default:
      return confirmed
        ? `<p>Thank you for booking with Spires Taxis. Your booking details are attached below.</p>`
        : `<p>Your journey details are attached. This is not a booking confirmation.</p>`;
  }
};

export function staffPdfEmailGate(
  auth: { token?: { email?: unknown } } | null | undefined,
  bookingId: string
): { ok: true } | { ok: false; code: "unauthenticated" | "permission-denied" | "invalid-argument"; message: string } {
  if (!auth) return { ok: false, code: "unauthenticated", message: "Sign in required." };
  if (!isQuoteAdmin(String(auth.token?.email || ""))) {
    return { ok: false, code: "permission-denied", message: "Staff authorisation is required." };
  }
  if (!bookingId) return { ok: false, code: "invalid-argument", message: "bookingId is required." };
  return { ok: true };
}

export async function staffCustomerPdfPayload(
  booking: Record<string, unknown>,
  requestedType?: string
): Promise<{
  resolved: ResolvedCustomerDocument;
  pdfBuffer: Buffer;
  filename: string;
  bookingNumber: string;
  hirerName: string;
}> {
  const resolved = resolveCustomerDocument(booking, requestedType);
  const bookingNumber = String(booking.bookingNumber || "").trim() || "Spires";
  const hirerName = String(booking.hirerName || "").trim() || "Customer";
  const pdfBuffer = await generateBookingPDF(booking, (requestedType || resolved.type) as CustomerDocumentType);
  return {
    resolved,
    pdfBuffer,
    filename: `${resolved.filenamePrefix}_${bookingNumber}.pdf`,
    bookingNumber,
    hirerName,
  };
}

async function sendMailWithPdf(params: {
  pdfBuffer: Buffer;
  toEmail: string;
  pdfType: EmailDocType;
  bookingNumber: string;
  hirerName: string;
  termsParagraph?: string;
  journeyText?: string;
  subject: string;
  filename: string;
  confirmed: boolean;
  showReviewInvite: boolean;
}): Promise<void> {
  const { pdfBuffer, toEmail, pdfType, bookingNumber, hirerName, termsParagraph, journeyText, subject, filename, confirmed, showReviewInvite } = params;
  const introCopy = getIntroCopy(pdfType, confirmed);

  const html = `
      <div style="font-family:sans-serif;font-size:16px;color:#333;">
        <p>Dear ${escapeHtml(hirerName)},</p>
        ${introCopy}
        ${journeyText ? `<div style="margin-top:12px;padding:12px;border:1px solid #C5A572;background:#faf8f4;border-radius:8px;white-space:pre-line;">${escapeHtml(journeyText)}</div>` : ""}
        ${termsParagraph ? `<p>${escapeHtml(termsParagraph)}</p>` : ""}
        <p style="font-size:14px;color:#555;">Attached: ${bookingNumber}</p>
        <p>
          📱 <a href="tel:07776897772">07776 897772</a><br>
          📧 <a href="mailto:bookings@spires-taxis.com">bookings@spires-taxis.com</a><br>
          🌐 <a href="https://www.spires-taxis.com">www.spires-taxis.com</a>${
            showReviewInvite
              ? `<br>\n          ⭐ <a href="https://uk.trustpilot.com/evaluate/spires-taxis.com">Leave a review on Trustpilot</a>`
              : ""
          }
        </p>
      </div>`;

  await getTransporter().sendMail({
    from: mailFrom(),
    to: toEmail,
    subject,
    html,
    attachments: [
      {
        filename,
        content: pdfBuffer,
        contentType: "application/pdf",
      },
    ],
  });
}

/**
 * Authenticated staff: email a booking PDF generated from the stored booking.
 * Older clients may still supply pdfBase64; those bytes are ignored so the
 * subject, body, PDF and filename stay aligned with the server document.
 */
export const sendBookingPdfToCustomer = functions.https.onCall(async (data, context) => {
  const bookingId = typeof data?.bookingId === "string" ? data.bookingId.trim() : "";
  const gate = staffPdfEmailGate(context.auth, bookingId);
  if (!gate.ok) {
    throw new functions.https.HttpsError(gate.code, gate.message);
  }

  if (!reminderConfigOk()) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Email is not configured. Set: firebase functions:config:set email.pass=\"...\" (and smtp.host if needed). Same as driver reminder emails."
    );
  }

  const toEmail = typeof data?.toEmail === "string" ? data.toEmail.trim() : "";
  if (!toEmail) {
    throw new functions.https.HttpsError("invalid-argument", "toEmail is required.");
  }

  const snap = await admin.firestore().collection("bookings").doc(bookingId).get();
  if (!snap.exists) {
    throw new functions.https.HttpsError("not-found", "Booking not found.");
  }
  const booking = { ...(snap.data() || {}) } as Record<string, unknown>;
  const requestedType = typeof data?.pdfType === "string" ? data.pdfType : "";
  const payload = await staffCustomerPdfPayload(booking, requestedType);
  const termsParagraph = payload.resolved.confirmed
    ? confirmationTermsParagraph(booking as { termsAccepted?: unknown; termsVersion?: unknown; acceptanceMethod?: unknown; termsAcceptedAt?: unknown })
    : "";
  const journeyText = emailJourneyText(booking);

  await sendMailWithPdf({
    pdfBuffer: payload.pdfBuffer,
    toEmail,
    pdfType: payload.resolved.type,
    bookingNumber: payload.bookingNumber,
    hirerName: payload.hirerName,
    termsParagraph,
    journeyText,
    subject: payload.resolved.subject,
    filename: payload.filename,
    confirmed: payload.resolved.confirmed,
    showReviewInvite: payload.resolved.showReviewInvite,
  });
  functions.logger.info(`Booking PDF emailed ${payload.bookingNumber} to ${toEmail}`);
  return { success: true as const, to: toEmail, via: "server" as const };
});
