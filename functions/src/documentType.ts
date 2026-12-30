import {
  hasAuthorisedConfirmation,
  operationalJourneyStatus,
  quoteAcceptanceRecorded,
  type JourneyRecord,
} from "./bookings/journeyStatus";

export type CustomerDocumentType =
  | "quote_request"
  | "quote"
  | "quote_accepted_payment"
  | "quote_accepted"
  | "booking_confirmation"
  | "confirmation"
  | "payment_receipt"
  | "payment"
  | "payment_request"
  | "cancelled"
  | "quote_rejected"
  | "disputed";

export type ResolvedCustomerDocument = {
  type: CustomerDocumentType;
  title: string;
  filenamePrefix: string;
  subject: string;
  confirmed: boolean;
  showReviewInvite: boolean;
  paymentPanelTitle: string;
};

type BookingLike = JourneyRecord & {
  paymentStatus?: unknown;
  actualFare?: unknown;
  amountReceivedPence?: unknown;
  quoteAcceptanceSubstatus?: unknown;
  paymentMethod?: unknown;
  brand?: unknown;
  bookingNumber?: unknown;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function fareRecorded(booking: BookingLike): boolean {
  const fare = Number(booking.actualFare);
  return Number.isFinite(fare) && fare > 0;
}

function international(booking: BookingLike): boolean {
  return booking.brand === "spires_international";
}

function issuedQuote(booking: BookingLike): boolean {
  return (Number(booking.quoteIssuedVersion) || 0) > 0;
}

function awaitingPayment(booking: BookingLike): boolean {
  const status = operationalJourneyStatus(booking);
  return status === "awaiting_deposit" || text(booking.quoteAcceptanceSubstatus) === "awaiting_payment";
}

function paymentRecorded(booking: BookingLike): boolean {
  if (text(booking.paymentStatus) === "paid") return true;
  const received = Number(booking.amountReceivedPence);
  return Number.isFinite(received) && received > 0;
}

function confirmedJourney(booking: BookingLike, status: string): boolean {
  return (status === "confirmed" || status === "allocated" || status === "completed") && hasAuthorisedConfirmation(booking);
}

function requestedPurpose(requested: string): "confirmation" | "receipt" | "payment_request" | "" {
  if (requested === "booking_confirmation" || requested === "confirmation") return "confirmation";
  if (requested === "payment_receipt" || requested === "payment") return "receipt";
  if (requested === "payment_request") return "payment_request";
  return "";
}

function documentMeta(type: CustomerDocumentType, booking: BookingLike): ResolvedCustomerDocument {
  const number = text(booking.bookingNumber);
  const intl = international(booking);
  const titles: Record<CustomerDocumentType, string> = {
    quote_request: "Quote Request",
    quote: "Quote",
    quote_accepted_payment: "Quote accepted. Payment required",
    quote_accepted: "Quote accepted. Awaiting confirmation",
    booking_confirmation: "Booking Confirmation",
    confirmation: "Booking Confirmation",
    payment_receipt: "Payment Receipt",
    payment: "Payment Receipt",
    payment_request: "Payment Request",
    cancelled: "Cancelled journey",
    quote_rejected: "Quote declined",
    disputed: "Disputed journey",
  };
  const prefixes: Record<CustomerDocumentType, string> = {
    quote_request: "Quote_Request",
    quote: "Quote",
    quote_accepted_payment: "Quote_Accepted_Payment_Required",
    quote_accepted: "Quote_Accepted",
    booking_confirmation: "Booking_Confirmation",
    confirmation: "Booking_Confirmation",
    payment_receipt: "Payment_Receipt",
    payment: "Payment_Receipt",
    payment_request: "Payment_Request",
    cancelled: "Cancelled_Journey",
    quote_rejected: "Quote_Declined",
    disputed: "Disputed_Journey",
  };
  const title = titles[type];
  const confirmed = type === "booking_confirmation" || type === "confirmation";
  let subject = intl ? `Your Spires International ${title.toLowerCase()}` : `Your Spires Taxis ${title}`;
  if (type === "payment_request") {
    subject = intl
      ? `Payment request for Spires International booking ${number}`.trim()
      : `Payment Request - Spires Taxis Booking ${number}`.trim();
  }
  if (type === "payment_receipt" || type === "payment") {
    subject = intl ? "Your Spires International payment receipt" : "Your Spires Taxis Payment Receipt";
  }
  if (confirmed) {
    subject = intl ? "Your Spires International booking confirmation" : "Your Spires Taxis Booking Confirmation";
  }
  const resolved = {
    type,
    title,
    filenamePrefix: prefixes[type],
    subject,
    confirmed,
    showReviewInvite: false,
    paymentPanelTitle: title,
  };
  return resolved;
}

function withReview(resolved: ResolvedCustomerDocument, booking: BookingLike): ResolvedCustomerDocument {
  return { ...resolved, showReviewInvite: operationalJourneyStatus(booking) === "completed" };
}

/** Status aware customer document. Callers must not default unconfirmed requests to Booking Confirmation. */
export function resolveCustomerDocument(booking: BookingLike, requested?: string): ResolvedCustomerDocument {
  const status = operationalJourneyStatus(booking);
  const purpose = requestedPurpose(text(requested));
  const paid = paymentRecorded(booking);

  if (purpose === "receipt" && paid) return withReview(documentMeta("payment_receipt", booking), booking);

  if (status === "cancelled") return withReview(documentMeta("cancelled", booking), booking);
  if (status === "disputed") return withReview(documentMeta("disputed", booking), booking);
  if (status === "quote_rejected" || text(booking.status) === "quote_rejected") {
    return withReview(documentMeta("quote_rejected", booking), booking);
  }

  if (purpose === "confirmation" && confirmedJourney(booking, status)) {
    return withReview(documentMeta("booking_confirmation", booking), booking);
  }

  if (purpose === "payment_request") {
    if (awaitingPayment(booking)) return withReview(documentMeta("quote_accepted_payment", booking), booking);
    if (status === "completed" || status === "confirmed" || status === "allocated") {
      return withReview(documentMeta(paid ? "payment_receipt" : "payment_request", booking), booking);
    }
  }

  if (paid && confirmedJourney(booking, status) && purpose === "") {
    return withReview(documentMeta("payment_receipt", booking), booking);
  }
  if (status === "completed" && !paid) return withReview(documentMeta("payment_request", booking), booking);

  if (awaitingPayment(booking) || (quoteAcceptanceRecorded(booking) && status !== "confirmed" && status !== "allocated" && status !== "completed")) {
    return withReview(documentMeta(awaitingPayment(booking) ? "quote_accepted_payment" : "quote_accepted", booking), booking);
  }
  if (status === "customer_accepted") {
    return withReview(documentMeta("quote_accepted", booking), booking);
  }

  if (issuedQuote(booking) && (status === "awaiting_customer_confirmation" || status === "pending")) {
    return withReview(documentMeta("quote", booking), booking);
  }

  if (confirmedJourney(booking, status)) {
    return withReview(documentMeta(paid ? "payment_receipt" : "booking_confirmation", booking), booking);
  }

  if (status === "pending" || (status === "awaiting_customer_confirmation" && !issuedQuote(booking)) || !fareRecorded(booking)) {
    return withReview(documentMeta("quote_request", booking), booking);
  }

  if (status === "confirmed" || status === "allocated") {
    return withReview(documentMeta("quote_accepted", booking), booking);
  }

  return withReview(documentMeta(issuedQuote(booking) ? "quote" : "quote_request", booking), booking);
}

export function customerDocumentTitle(booking: BookingLike, requested?: string): string {
  return resolveCustomerDocument(booking, requested).title;
}
