"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ADMIN_EMAILS = exports.WORKFLOW_STATUSES = void 0;
exports.isQuoteAdmin = isQuoteAdmin;
exports.canCustomerAccept = canCustomerAccept;
exports.decideAcceptance = decideAcceptance;
exports.decideRejection = decideRejection;
exports.canIssueQuote = canIssueQuote;
exports.paymentBuckets = paymentBuckets;
exports.shouldMoveToConfirmedAfterPayment = shouldMoveToConfirmedAfterPayment;
exports.effectiveWorkflowStatus = effectiveWorkflowStatus;
exports.isWorkflowConfirmed = isWorkflowConfirmed;
exports.bookingPickupMs = bookingPickupMs;
exports.bookingPickupHasPassed = bookingPickupHasPassed;
exports.shouldSendConfirmation = shouldSendConfirmation;
exports.bookingMatchesStatusFilter = bookingMatchesStatusFilter;
exports.workflowStatusLabel = workflowStatusLabel;
exports.emailEnqueueDecision = emailEnqueueDecision;
exports.emailJobDocId = emailJobDocId;
exports.WORKFLOW_STATUSES = [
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
];
exports.ADMIN_EMAILS = ["spirestaxis24@gmail.com", "hashim@spires.com"];
function isQuoteAdmin(email) {
    return exports.ADMIN_EMAILS.includes(String(email || "").trim().toLowerCase());
}
function canCustomerAccept(input) {
    if (input.tokenValid)
        return true;
    return Boolean(input.authUid && input.bookingUid && input.authUid === input.bookingUid);
}
function decideAcceptance(input) {
    if (!input.authorised)
        return { ok: false, code: "forbidden" };
    if ((input.status || input.customerStatus) === "cancelled")
        return { ok: false, code: "cancelled" };
    if ((input.status || input.customerStatus) === "disputed")
        return { ok: false, code: "disputed" };
    if (!input.quoteIssuedVersion)
        return { ok: false, code: "not_issued" };
    if (input.requestedVersion !== input.quoteIssuedVersion)
        return { ok: false, code: "stale" };
    if (input.validUntilMs != null && input.nowMs > input.validUntilMs)
        return { ok: false, code: "expired" };
    if (input.quoteRejectedVersion === input.quoteIssuedVersion ||
        (input.status || input.customerStatus) === "quote_rejected") {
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
    if (locked)
        return { ok: false, code: "stale" };
    if (input.paymentRequirement === "advance" && input.advancePaymentSatisfied !== true) {
        return { ok: true, already: false, nextStatus: "awaiting_deposit", substatus: "awaiting_payment" };
    }
    return { ok: true, already: false, nextStatus: "confirmed", substatus: "" };
}
function decideRejection(input) {
    if (!input.authorised)
        return { ok: false, code: "forbidden" };
    if ((input.status || input.customerStatus) === "cancelled")
        return { ok: false, code: "cancelled" };
    if ((input.status || input.customerStatus) === "disputed")
        return { ok: false, code: "disputed" };
    if (!input.quoteIssuedVersion)
        return { ok: false, code: "not_issued" };
    if (input.requestedVersion !== input.quoteIssuedVersion)
        return { ok: false, code: "stale" };
    if (input.validUntilMs != null && input.nowMs > input.validUntilMs)
        return { ok: false, code: "expired" };
    if (input.quoteAcceptedVersion === input.quoteIssuedVersion)
        return { ok: false, code: "accepted" };
    const locked = input.status === "confirmed" || input.status === "allocated" || input.status === "completed";
    if (locked)
        return { ok: false, code: "accepted" };
    if (input.quoteRejectedVersion === input.quoteIssuedVersion ||
        (input.status || input.customerStatus) === "quote_rejected") {
        return { ok: true, already: true, nextStatus: "quote_rejected" };
    }
    return { ok: true, already: false, nextStatus: "quote_rejected" };
}
function canIssueQuote(status, reissue) {
    if (status === "cancelled" || status === "completed" || status === "allocated" || status === "confirmed" || status === "disputed" || status === "no_show") {
        return { ok: false, reason: "This booking is already confirmed, allocated, completed, cancelled, disputed or marked as a no show. It was not reset." };
    }
    if ((status === "awaiting_customer_confirmation" || status === "awaiting_deposit" || status === "customer_accepted" || status === "quote_rejected") && !reissue) {
        return {
            ok: false,
            reason: status === "quote_rejected"
                ? "This quote was declined. Tick reissue to send a new version."
                : "This quote was already sent. Tick reissue to send a new version.",
        };
    }
    return { ok: true };
}
function paymentBuckets(input) {
    const finalFare = Math.max(0, Math.round(input.finalFarePence || 0));
    const received = Math.max(0, Math.round(input.amountReceivedPence || 0));
    const outstandingPence = Math.max(0, finalFare - received);
    if (finalFare > 0 && received >= finalFare) {
        return { stored: "paid", label: "Paid", outstandingPence: 0 };
    }
    if (received > 0) {
        return { stored: "partial", label: "Part paid", outstandingPence };
    }
    const awaiting = input.paymentRequirement === "advance" ||
        input.substatus === "awaiting_payment" ||
        input.hasPaymentLink === true;
    return {
        stored: "pending",
        label: awaiting ? "Awaiting payment" : "Unpaid",
        outstandingPence,
    };
}
function shouldMoveToConfirmedAfterPayment(input) {
    if (!input.paymentVerified)
        return false;
    if (!input.acceptedVersion || input.acceptedVersion !== input.issuedVersion)
        return false;
    return (input.status === "awaiting_customer_confirmation" ||
        input.status === "awaiting_deposit" ||
        input.status === "customer_accepted" ||
        input.status === "pending");
}
/** Main status wins. Preserve the historical confirmed/admin-allocated representation. */
function effectiveWorkflowStatus(data) {
    const primary = data.status || data.adminStatus || data.customerStatus || "pending";
    if (primary === "paid")
        return "needs_review";
    if (primary === "confirmed" && ["allocated", "completed"].includes(data.adminStatus || "")) {
        return data.adminStatus;
    }
    return primary;
}
function isWorkflowConfirmed(data) {
    return ["confirmed", "allocated", "completed"].includes(effectiveWorkflowStatus(data));
}
/** Earliest known outbound pickup instant, or null when missing/invalid. */
function bookingPickupMs(data) {
    for (const key of ["pickupTime", "dateTime"]) {
        const raw = data[key];
        if (raw == null || raw === "")
            continue;
        if (typeof raw.toDate === "function") {
            const ms = raw.toDate().getTime();
            if (Number.isFinite(ms))
                return ms;
            continue;
        }
        if (typeof raw.toMillis === "function") {
            const ms = raw.toMillis();
            if (Number.isFinite(ms))
                return ms;
            continue;
        }
        const ms = new Date(String(raw)).getTime();
        if (Number.isFinite(ms))
            return ms;
    }
    return null;
}
/** True when the journey pickup is already in the past (office catch-up must stay silent). */
function bookingPickupHasPassed(data, nowMs = Date.now()) {
    const pickupMs = bookingPickupMs(data);
    return pickupMs != null && pickupMs < nowMs;
}
function shouldSendConfirmation(before, after, nowMs = Date.now()) {
    if (effectiveWorkflowStatus(after) === "completed")
        return false;
    if (after.confirmationEmailSentAt || !isWorkflowConfirmed(after))
        return false;
    // Catching up past journeys (assign driver, confirm late, fill contacts) must not email.
    if (bookingPickupHasPassed(after, nowMs))
        return false;
    // Only when the booking newly becomes confirmed. Contact merges and email corrections stay silent.
    if (!before)
        return true;
    return !isWorkflowConfirmed(before);
}
function bookingMatchesStatusFilter(booking, filter) {
    return !filter || filter === "all" || effectiveWorkflowStatus(booking) === filter;
}
function workflowStatusLabel(status) {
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
function emailEnqueueDecision(existing, mode) {
    if (mode === "resend")
        return "create";
    if (!existing)
        return "create";
    if (mode === "retry" && existing.status === "failed")
        return "requeue";
    return "skip";
}
function emailJobDocId(bookingId, event, version, resend = 0) {
    const base = `${bookingId}__${event}__${version}`.replace(/[^a-zA-Z0-9_-]+/g, "_");
    return resend > 0 ? `${base}__resend_${resend}` : base;
}
