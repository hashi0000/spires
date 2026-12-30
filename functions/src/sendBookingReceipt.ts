import * as functions from "firebase-functions";
import { generateBookingPDF } from "./pdfGenerator";
import {
  ADMIN_EMAIL,
  getTransporter,
  mailFrom,
  escapeHtml,
  reminderConfigOk,
} from "./driverReminderEmail";
import {
  bankTransferDetailsPlainText,
  isBankTransferMethod,
  normalizeBookingForEmail,
} from "./bankDetails";
import { executiveRequestNote, formatVehicleTypeLabel, vehicleClassExamples } from "./vehicleTypes";
import {
  airportWaitingTextForBooking,
  bookingHasAirportCollection,
} from "./airportWaitingPolicy";
import { confirmationTermsParagraph } from "./terms/bookingTerms";
import { emailJourneyText } from "./bookings/journeyStops";
import { heardAboutLabel } from "./bookings/guestRequest";
import { resolveCustomerDocument } from "./documentType";

type EmailDocType =
  | "confirmation"
  | "booking_confirmation"
  | "payment"
  | "payment_receipt"
  | "payment_request"
  | "quote_request"
  | "quote"
  | "quote_accepted_payment"
  | "quote_accepted"
  | "cancelled"
  | "quote_rejected"
  | "disputed";

function internationalBrand(booking: { brand?: unknown } | null | undefined): boolean {
  return booking?.brand === "spires_international";
}

const getSubjectLine = (type: EmailDocType, bookingNumber?: string, booking?: { brand?: unknown }) => {
  if (!internationalBrand(booking)) {
    switch (type) {
      case "payment":
      case "payment_receipt":
        return "Your Spires Taxis Payment Receipt";
      case "payment_request":
        return `Payment Request - Spires Taxis Booking ${bookingNumber || ""}`.trim();
      default:
        return "Your Spires Taxis Booking Confirmation";
    }
  }
  switch (type) {
    case "payment":
    case "payment_receipt":
      return "Your Spires International payment receipt";
    case "payment_request":
      return `Payment request for Spires International booking ${bookingNumber || ""}`.trim();
    default:
      return "Your Spires International booking confirmation";
  }
};

const getIntroCopy = (type: EmailDocType, booking: any) => {
  const bankNote =
    isBankTransferMethod(booking.paymentMethod) &&
    booking.paymentStatus !== "paid"
      ? `<p style="margin-top:12px;padding:12px;border:1px solid #C5A572;background:#faf8f4;border-radius:8px;white-space:pre-line;">${escapeHtml(
          bankTransferDetailsPlainText()
        )}</p>`
      : "";

  const depAmt = Number(booking.depositAmount);
  const depositNote =
    booking.depositRequired && booking.depositStatus !== "paid"
      ? `<p style="margin-top:12px;padding:12px;border:1px solid #C5A572;background:#fff8eb;border-radius:8px;">A deposit${
          Number.isFinite(depAmt) ? ` of <strong>£${depAmt.toFixed(2)}</strong>` : ""
        } is required. Please use your booking number as the payment reference.</p>`
      : "";

  switch (type) {
    case "payment":
    case "payment_receipt":
      return `<p>We've received your payment. Your receipt is attached below.</p>`;
    case "payment_request":
      return internationalBrand(booking)
        ? `<p>This is a payment request for your booking with Spires International, operated by Spires Taxis Ltd. Please arrange payment for the fare shown in the attached document. Paying does not allocate a driver.</p>${bankNote}${depositNote}`
        : `<p>This is a payment request for your booking with Spires Taxis. Please arrange payment for the fare amount shown in the attached document.</p>${bankNote}${depositNote}`;
    case "quote_request":
      return `<p>We have received your quote request. The attached document is not a booking confirmation.</p>`;
    case "quote":
      return `<p>Your quotation is attached. Please review it before accepting. This is not a booking confirmation.</p>`;
    case "quote_accepted_payment":
      return `<p>Your quote has been accepted. Payment is still required before the journey can be confirmed.</p>${bankNote}${depositNote}`;
    case "quote_accepted":
      return `<p>Your quote has been accepted. The journey is not confirmed until any outstanding requirement is complete.</p>`;
    case "cancelled":
    case "quote_rejected":
    case "disputed":
      return `<p>The attached document records the current status of this journey. It is not a booking confirmation.</p>`;
    default: {
      const collectionNote = !internationalBrand(booking) && bookingHasAirportCollection(booking)
        ? `<p style="margin-top:12px;padding:12px;border:1px solid #e8e4da;background:#fbfaf7;border-radius:8px;white-space:pre-line;">${escapeHtml(
            airportWaitingTextForBooking(booking)
          )}</p>`
        : "";
      const thanks = internationalBrand(booking)
        ? "Thank you for booking with Spires International, operated by Spires Taxis Ltd. This confirms the booking. It does not mean a driver has been allocated. Pickup, waiting and cancellation terms are the ones agreed on your quote."
        : "Thank you for booking with Spires Taxis. Your confirmed booking details are attached below.";
      return `<p>${thanks}</p>${bankNote}${depositNote}${collectionNote}<p>${escapeHtml(confirmationTermsParagraph(booking))}</p>`;
    }
  }
};

const getFilenamePrefix = (type: EmailDocType) => {
  switch (type) {
    case "payment":
    case "payment_receipt":
      return "Payment_Receipt";
    case "payment_request":
      return "Payment_Request";
    default:
      return "Booking_Confirmation";
  }
};

export async function sendBookingReceipt(
  booking: any,
  type: EmailDocType = "booking_confirmation",
  bookingId?: string,
  options?: { throwOnError?: boolean }
) {
  try {
    const normalized = normalizeBookingForEmail(booking, bookingId);
    const to = normalized.hirerEmail || normalized.email;
    if (!to) {
      const message = `No customer email for booking ${normalized.bookingNumber}; skipping receipt`;
      if (options?.throwOnError) throw new Error(message);
      functions.logger.warn(message);
      return;
    }
    if (options?.throwOnError && process.env.FUNCTIONS_EMULATOR !== "true" && !reminderConfigOk()) {
      throw new Error(
        "Email is not configured. Set firebase functions:config:set email.user=\"bookings@spires-taxis.com\" email.pass=\"YOUR_SMTP_PASSWORD\" smtp.host=\"smtp.ionos.co.uk\" smtp.port=\"587\" and redeploy functions."
      );
    }

    const requested = type;
    const resolved = resolveCustomerDocument(normalized, type);
    if (
      (requested === "confirmation" || requested === "booking_confirmation") &&
      resolved.type !== "booking_confirmation" &&
      resolved.type !== "confirmation"
    ) {
      const message = `Refusing to send a confirmation for booking ${normalized.bookingNumber || bookingId || ""} because the journey is not confirmed.`;
      if (options?.throwOnError) throw new Error(message);
      functions.logger.warn(message);
      return;
    }
    type = resolved.type as EmailDocType;
    const pdfBuffer = await generateBookingPDF(normalized, type);
    const subject = resolved.subject;
    const introCopy = getIntroCopy(type, normalized);
    const filenamePrefix = resolved.filenamePrefix;
    const journey = emailJourneyText(normalized);

    const html = `
      <div style="font-family:sans-serif;font-size:16px;color:#333;">
        <p>Dear ${escapeHtml(normalized.hirerName || "Customer")},</p>
        ${introCopy}
        ${journey ? `<div style="margin-top:12px;padding:12px;border:1px solid #C5A572;background:#faf8f4;border-radius:8px;white-space:pre-line;">${escapeHtml(journey)}</div>` : ""}
        <p>
          <a href="tel:07776897772">07776 897772</a><br>
          <a href="mailto:bookings@spires-taxis.com">bookings@spires-taxis.com</a><br>
          <a href="https://www.spires-taxis.com">www.spires-taxis.com</a>${
            resolved.showReviewInvite
              ? `<br>\n          <a href="https://uk.trustpilot.com/evaluate/spires-taxis.com">Leave a review on Trustpilot</a>`
              : ""
          }
        </p>
      </div>`;

    await getTransporter().sendMail({
      from: mailFrom(),
      to,
      bcc: ADMIN_EMAIL,
      subject,
      html,
      attachments: [
        {
          filename: `${filenamePrefix}_${normalized.bookingNumber || "Spires"}.pdf`,
          content: pdfBuffer,
        },
      ],
    });

    functions.logger.info(
      `Email accepted by provider (${type}) for booking ${normalized.bookingNumber} to ${to}`
    );
  } catch (err) {
    functions.logger.error("Failed to send booking email", err);
    if (options?.throwOnError) throw err;
  }
}

/** Notify office when a new pending customer booking arrives */
export async function notifyAdminNewBookingRequest(
  booking: any,
  bookingId: string
) {
  try {
    const n = normalizeBookingForEmail(booking, bookingId);
    const executiveNote = executiveRequestNote(booking);
    const subject = `${executiveNote ? "Executive request" : "New booking request"} · ${n.hirerName} · ${n.pickupTime || "time TBC"}`;
    const rawPay = String(n.paymentMethod || "").trim().toLowerCase().replace(/_/g, " ");
    const pay = !n.paymentMethod
      ? "Not specified"
      : rawPay === "tbc"
        ? "TBC"
        : rawPay === "undecided"
          ? "Not decided yet"
          : String(n.paymentMethod).replace(/_/g, " ");

    const html = `
      <div style="font-family:sans-serif;font-size:15px;color:#222;line-height:1.5;">
        <h2 style="color:#002147;margin:0 0 12px;">${executiveNote ? "Executive Heathrow request" : "New customer booking request"}</h2>
        ${executiveNote ? `<p style="padding:10px 12px;border:1px solid #C5A572;background:#faf8f4;"><strong>${escapeHtml(executiveNote)}</strong></p>` : ""}
        <p>${
          booking.source === "website" || booking.guestRequest === true
            ? "A guest sent this request from the website without creating an account. It is not confirmed until you quote it and the customer accepts. Use the phone number when there is no email address."
            : "A new booking was submitted via the customer portal and needs a fare and confirmation."
        }</p>
        <table style="border-collapse:collapse;width:100%;max-width:560px;">
          <tr><td style="padding:4px 8px;font-weight:600;">Customer</td><td style="padding:4px 8px;">${escapeHtml(n.hirerName)}</td></tr>
          <tr><td style="padding:4px 8px;font-weight:600;">Phone</td><td style="padding:4px 8px;">${escapeHtml(n.hirerPhone || "—")}</td></tr>
          <tr><td style="padding:4px 8px;font-weight:600;">Email</td><td style="padding:4px 8px;">${escapeHtml(n.hirerEmail || "—")}</td></tr>
          <tr><td style="padding:4px 8px;font-weight:600;">Pickup</td><td style="padding:4px 8px;">${escapeHtml(n.pickupLocation || "—")}</td></tr>
          <tr><td style="padding:4px 8px;font-weight:600;">Destination</td><td style="padding:4px 8px;">${escapeHtml(n.destination || "—")}</td></tr>
          ${Array.isArray(booking.stops) && booking.stops.length > 2 ? `<tr><td style="padding:4px 8px;font-weight:600;">Stops</td><td style="padding:4px 8px;">${escapeHtml(booking.stops.map((stop: { type?: string; address?: string; notes?: string }, index: number) => `${index + 1}. ${stop.type === "dropoff" ? "Drop off" : "Pickup"}: ${stop.address || ""}${stop.notes ? ` (${stop.notes})` : ""}`).join("; "))}. Extra stops. Agree the fare.</td></tr>` : ""}
          <tr><td style="padding:4px 8px;font-weight:600;">When</td><td style="padding:4px 8px;">${escapeHtml(String(n.pickupTime || "—"))}</td></tr>
          <tr><td style="padding:4px 8px;font-weight:600;">Passengers</td><td style="padding:4px 8px;">${escapeHtml(String(booking.passengers ?? "—"))}</td></tr>
          <tr><td style="padding:4px 8px;font-weight:600;">Vehicle Class</td><td style="padding:4px 8px;">${escapeHtml(
            formatVehicleTypeLabel(n.vehicleType)
          )}${
            vehicleClassExamples(n.vehicleType)
              ? `<br><span style="font-size:13px;color:#555;">${escapeHtml(vehicleClassExamples(n.vehicleType))}</span>`
              : ""
          }</td></tr>
          <tr><td style="padding:4px 8px;font-weight:600;">Pay by</td><td style="padding:4px 8px;">${escapeHtml(pay)}</td></tr>
          ${heardAboutLabel(booking.heardAbout, booking.heardAboutDetail) ? `<tr><td style="padding:4px 8px;font-weight:600;">Heard about us</td><td style="padding:4px 8px;">${escapeHtml(heardAboutLabel(booking.heardAbout, booking.heardAboutDetail))}</td></tr>` : ""}
          ${n.flightNumber ? `<tr><td style="padding:4px 8px;font-weight:600;">Flight</td><td style="padding:4px 8px;">${escapeHtml(n.flightNumber)}${n.terminal ? ` · Terminal ${escapeHtml(n.terminal)}` : ""}</td></tr>` : ""}
          ${n.bookingType === "return" || n.returnPickupLocation ? `<tr><td style="padding:4px 8px;font-weight:600;">Return</td><td style="padding:4px 8px;">${escapeHtml(booking.openReturn === true ? `Open return${booking.returnDate ? ` on ${booking.returnDate}` : ""}. ${booking.returnPickupTime ? `Pickup time now set for ${booking.returnPickupTime}.` : "Return time to be confirmed."} For a return pickup in Oxford, please give your driver at least 30 minutes' notice. For pickups outside Oxford, contact us to confirm the notice needed. ${booking.returnNoticeNote || ""}` : `${n.returnPickupLocation || ""} → ${n.returnDestination || ""}`)}</td></tr>` : ""}
          ${Array.isArray(booking.returnStops) && booking.returnStops.length > 2 ? `<tr><td style="padding:4px 8px;font-weight:600;">Return stops</td><td style="padding:4px 8px;">${escapeHtml(booking.returnStops.map((stop: { type?: string; address?: string; notes?: string }, index: number) => `${index + 1}. ${stop.type === "dropoff" ? "Drop off" : "Pickup"}: ${stop.address || ""}${stop.notes ? ` (${stop.notes})` : ""}`).join("; "))}. Extra stops. Agree the fare.</td></tr>` : ""}
          ${n.notes ? `<tr><td style="padding:4px 8px;font-weight:600;">Notes</td><td style="padding:4px 8px;">${escapeHtml(n.notes)}</td></tr>` : ""}
        </table>
        <p style="margin-top:16px;">Open the admin Bookings page to set the fare and confirm.</p>
      </div>`;

    await getTransporter().sendMail({
      from: mailFrom(),
      to: ADMIN_EMAIL,
      subject,
      html,
      text: [
        executiveNote || "New customer booking request",
        `Customer: ${n.hirerName}`,
        `Phone: ${n.hirerPhone}`,
        `Email: ${n.hirerEmail}`,
        emailJourneyText(booking),
        `When: ${n.pickupTime}`,
        `Pay by: ${pay}`,
        heardAboutLabel(booking.heardAbout, booking.heardAboutDetail)
          ? `Heard about us: ${heardAboutLabel(booking.heardAbout, booking.heardAboutDetail)}`
          : "",
      ].filter(Boolean).join("\n"),
    });

    functions.logger.info(`Admin notified of new booking ${bookingId}`);
  } catch (err) {
    functions.logger.error("Failed to notify admin of new booking", err);
  }
}
