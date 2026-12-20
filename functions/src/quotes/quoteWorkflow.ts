export const WORKFLOW_STATUSES = [
  "pending",
  "awaiting_customer_confirmation",
  "customer_accepted",
  "awaiting_deposit",
  "quote_rejected",
  "confirmed",
  "allocated",
  "completed",
  "cancelled",
  "disputed",
  "no_show",
] as const;

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const ADMIN_EMAILS = ["spirestaxis24@gmail.com", "hashim@spires.com"];

export function isQuoteAdmin(email: string | null | undefined): boolean {
  return ADMIN_EMAILS.includes(String(email || "").trim().toLowerCase());
}

export function canCustomerAccept(input: {
  authUid?: string | null;
  bookingUid?: string | null;
  tokenValid: boolean;
}): boolean {
  if (input.tokenValid) return true;
  return Boolean(input.authUid && input.bookingUid && input.authUid === input.bookingUid);
}

export type AcceptDecision =
  | { ok: false; code: "cancelled" | "rejected" | "not_issued" | "stale" | "expired" | "forbidden" | "disputed" }
  | {
      ok: true;
      already: boolean;
      nextStatus: "confirmed" | "awaiting_customer_confirmation" | "awaiting_deposit" | "customer_accepted";
      substatus: "" | "awaiting_payment";
    };

export type RejectDecision =
  | { ok: false; code: "cancelled" | "accepted" | "not_issued" | "stale" | "expired" | "forbidden" | "disputed" }
  | {
      ok: true;
      already: boolean;
      nextStatus: "quote_rejected";
    };

export function decideAcceptance(input: {
  status?: string | null;
  customerStatus?: string | null;
  quoteIssuedVersion?: number | null;
  quoteAcceptedVersion?: number | null;
  quoteRejectedVersion?: number | null;
  validUntilMs?: number | null;
  nowMs: number;
  requestedVersion: number;
  paymentRequirement?: string | null;
  authorised: boolean;
  advancePaymentSatisfied?: boolean;
}): AcceptDecision {
  if (!input.authorised) return { ok: false, code: "forbidden" };
  if ((input.status || input.customerStatus) === "cancelled") return { ok: false, code: "cancelled" };
  if ((input.status || input.customerStatus) === "disputed") return { ok: false, code: "disputed" };
  if (!input.quoteIssuedVersion) return { ok: false, code: "not_issued" };
  if (input.requestedVersion !== input.quoteIssuedVersion) return { ok: false, code: "stale" };
  if (input.validUntilMs != null && input.nowMs > input.validUntilMs) return { ok: false, code: "expired" };
  if (
    input.quoteRejectedVersion === input.quoteIssuedVersion ||
    (input.status || input.customerStatus) === "quote_rejected"
  ) {
    return { ok: false, code: "rejected" };
  }
  const locked = input.status === "confirmed" || input.status === "allocated" || input.status === "completed";
  if (input.quoteAcceptedVersion === input.quoteIssuedVersion) {
    if (locked || input.paymentRequirement !== "advance" || input.advancePaymentSatisfied === true) {
      return { ok: true, already: true, nextStatus: "confirmed", substatus: "" };
    }
    return {
      ok: true,
      already: true,
      nextStatus: "awaiting_deposit",
      substatus: "awaiting_payment",
    };
  }
  if (locked) return { ok: false, code: "stale" };
  if (input.paymentRequirement === "advance" && input.advancePaymentSatisfied !== true) {
    return { ok: true, already: false, nextStatus: "awaiting_deposit", substatus: "awaiting_payment" };
  }
  return { ok: true, already: false, nextStatus: "confirmed", substatus: "" };
}

export function decideRejection(input: {
  status?: string | null;
  customerStatus?: string | null;
  quoteIssuedVersion?: number | null;
  quoteAcceptedVersion?: number | null;
  quoteRejectedVersion?: number | null;
  validUntilMs?: number | null;
  nowMs: number;
  requestedVersion: number;
  authorised: boolean;
}): RejectDecision {
  if (!input.authorised) return { ok: false, code: "forbidden" };
  if ((input.status || input.customerStatus) === "cancelled") return { ok: false, code: "cancelled" };
  if ((input.status || input.customerStatus) === "disputed") return { ok: false, code: "disputed" };
  if (!input.quoteIssuedVersion) return { ok: false, code: "not_issued" };
  if (input.requestedVersion !== input.quoteIssuedVersion) return { ok: false, code: "stale" };
  if (input.validUntilMs != null && input.nowMs > input.validUntilMs) return { ok: false, code: "expired" };
  if (input.quoteAcceptedVersion === input.quoteIssuedVersion) return { ok: false, code: "accepted" };
  const locked = input.status === "confirmed" || input.status === "allocated" || input.status === "completed";
  if (locked) return { ok: false, code: "accepted" };
  if (
    input.quoteRejectedVersion === input.quoteIssuedVersion ||
    (input.status || input.customerStatus) === "quote_rejected"
  ) {
    return { ok: true, already: true, nextStatus: "quote_rejected" };
  }
  return { ok: true, already: false, nextStatus: "quote_rejected" };
}

export function canIssueQuote(status: string | null | undefined, reissue: boolean): { ok: boolean; reason?: string } {
  if (status === "cancelled" || status === "completed" || status === "allocated" || status === "confirmed" || status === "disputed" || status === "no_show") {
    return { ok: false, reason: "This booking is already confirmed, allocated, completed, cancelled, disputed or marked as a no show. It was not reset." };
  }
  if ((status === "awaiting_customer_confirmation" || status === "awaiting_deposit" || status === "customer_accepted" || status === "quote_rejected") && !reissue) {
    return {
      ok: false,
      reason:
        status === "quote_rejected"
          ? "This quote was declined. Tick reissue to send a new version."
          : "This quote was already sent. Tick reissue to send a new version.",
    };
  }
  return { ok: true };
}

export function paymentBuckets(input: {
  finalFarePence: number;
  amountReceivedPence: number;
  paymentRequirement?: string | null;
  substatus?: string | null;
  hasPaymentLink?: boolean;
}): { stored: "pending" | "partial" | "paid"; label: "Unpaid" | "Awaiting payment" | "Part paid" | "Paid"; outstandingPence: number } {
  const finalFare = Math.max(0, Math.round(input.finalFarePence || 0));
  const received = Math.max(0, Math.round(input.amountReceivedPence || 0));
  const outstandingPence = Math.max(0, finalFare - received);
  if (finalFare > 0 && received >= finalFare) {
    return { stored: "paid", label: "Paid", outstandingPence: 0 };
  }
  if (received > 0) {
    return { stored: "partial", label: "Part paid", outstandingPence };
  }
  const awaiting =
    input.paymentRequirement === "advance" ||
    input.substatus === "awaiting_payment" ||
    input.hasPaymentLink === true;
  return {
    stored: "pending",
    label: awaiting ? "Awaiting payment" : "Unpaid",
    outstandingPence,
  };
}

export function shouldMoveToConfirmedAfterPayment(input: {
  acceptedVersion?: number | null;
  issuedVersion?: number | null;
  paymentVerified: boolean;
  status?: string | null;
}): boolean {
  if (!input.paymentVerified) return false;
  if (!input.acceptedVersion || input.acceptedVersion !== input.issuedVersion) return false;
  return (
    input.status === "awaiting_customer_confirmation" ||
    input.status === "awaiting_deposit" ||
    input.status === "customer_accepted" ||
    input.status === "pending"
  );
}

type BookingWorkflow = {
  status?: string | null;
  adminStatus?: string | null;
  customerStatus?: string | null;
  outboundStatus?: string | null;
  returnStatus?: string | null;
  bookingType?: string | null;
  returnTrip?: boolean | null;
};

/** Main status wins. Preserve the historical confirmed/admin-allocated representation. */
export function effectiveWorkflowStatus(data: BookingWorkflow): string {
  const primary = data.status || data.adminStatus || data.customerStatus || "pending";
  if (primary === "cancelled" || data.status === "cancelled" || data.customerStatus === "cancelled" || data.adminStatus === "cancelled") {
    return "cancelled";
  }
  if (primary === "disputed" || data.adminStatus === "disputed" || data.customerStatus === "disputed") return "disputed";
  if (primary === "completed") return "completed";
  const hasReturn = data.bookingType === "return" || data.returnTrip === true;
  if (!hasReturn && data.outboundStatus === "completed") return "completed";
  if (hasReturn && data.outboundStatus === "completed" && (data.returnStatus === "completed" || data.returnStatus === "cancelled")) {
    return "completed";
  }
  if (primary === "paid") return "needs_review";
  if (primary === "confirmed" && ["allocated", "completed"].includes(data.adminStatus || "")) {
    return data.adminStatus!;
  }
  return primary;
}

export function isWorkflowConfirmed(data: BookingWorkflow): boolean {
  return ["confirmed", "allocated", "completed"].includes(effectiveWorkflowStatus(data));
}

type ConfirmationBooking = BookingWorkflow & {
  confirmationEmailSentAt?: unknown;
  hirerEmail?: string | null;
  email?: string | null;
  pickupTime?: unknown;
  dateTime?: unknown;
  quoteIssuedVersion?: unknown;
  quoteAcceptedVersion?: unknown;
  staffConfirmationReason?: unknown;
  source?: unknown;
  guestRequest?: unknown;
};

function confirmationEvidence(data: ConfirmationBooking): boolean {
  const issued = Number(data.quoteIssuedVersion) || 0;
  const accepted = Number(data.quoteAcceptedVersion) || 0;
  if (issued > 0 && accepted === issued) return true;
  if (String(data.staffConfirmationReason || "").trim().length >= 3) return true;
  const source = String(data.source || "");
  const guest = data.guestRequest === true || source === "website" || source === "customer_app";
  return !guest && issued === 0;
}

/** Earliest known outbound pickup instant, or null when missing/invalid. */
export function bookingPickupMs(data: { pickupTime?: unknown; dateTime?: unknown }): number | null {
  for (const key of ["pickupTime", "dateTime"] as const) {
    const raw = data[key];
    if (raw == null || raw === "") continue;
    if (typeof (raw as { toDate?: () => Date }).toDate === "function") {
      const ms = (raw as { toDate: () => Date }).toDate().getTime();
      if (Number.isFinite(ms)) return ms;
      continue;
    }
    if (typeof (raw as { toMillis?: () => number }).toMillis === "function") {
      const ms = (raw as { toMillis: () => number }).toMillis();
      if (Number.isFinite(ms)) return ms;
      continue;
    }
    const ms = new Date(String(raw)).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

/** True when the journey pickup is already in the past (office catch-up must stay silent). */
export function bookingPickupHasPassed(
  data: { pickupTime?: unknown; dateTime?: unknown },
  nowMs: number = Date.now()
): boolean {
  const pickupMs = bookingPickupMs(data);
  return pickupMs != null && pickupMs < nowMs;
}

export function shouldSendConfirmation(
  before: ConfirmationBooking | null,
  after: ConfirmationBooking,
  nowMs: number = Date.now()
): boolean {
  if (effectiveWorkflowStatus(after) === "completed" || effectiveWorkflowStatus(after) === "cancelled" || effectiveWorkflowStatus(after) === "disputed") return false;
  if (after.confirmationEmailSentAt || !isWorkflowConfirmed(after)) return false;
  if (!confirmationEvidence(after)) return false;
  // Catching up past journeys (assign driver, confirm late, fill contacts) must not email.
  if (bookingPickupHasPassed(after, nowMs)) return false;
  // Only when the booking newly becomes confirmed. Contact merges and email corrections stay silent.
  if (!before) return true;
  return !isWorkflowConfirmed(before);
}

export function bookingMatchesStatusFilter(booking: BookingWorkflow, filter: string): boolean {
  return !filter || filter === "all" || effectiveWorkflowStatus(booking) === filter;
}

export function workflowStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "awaiting_customer_confirmation":
      return "Awaiting customer acceptance";
    case "customer_accepted":
      return "Customer accepted";
    case "awaiting_deposit":
      return "Awaiting deposit";
    case "quote_rejected":
      return "Quote declined";
    case "confirmed":
      return "Confirmed";
    case "allocated":
      return "Allocated";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "disputed":
      return "Disputed";
    case "no_show":
      return "No show";
    case "paid":
      return "Paid";
    default:
      return status ? status.charAt(0).toUpperCase() + status.slice(1) : "Pending";
  }
}

export type EmailEnqueueMode = "auto" | "retry" | "resend";

export function emailEnqueueDecision(
  existing: { status?: string | null } | null,
  mode: EmailEnqueueMode
): "create" | "requeue" | "skip" {
  if (mode === "resend") return "create";
  if (!existing) return "create";
  if (mode === "retry" && existing.status === "failed") return "requeue";
  return "skip";
}

export function emailJobDocId(bookingId: string, event: string, version: string, resend = 0): string {
  const base = `${bookingId}__${event}__${version}`.replace(/[^a-zA-Z0-9_-]+/g, "_");
  return resend > 0 ? `${base}__resend_${resend}` : base;
}
