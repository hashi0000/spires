"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dispatchWarnings = dispatchWarnings;
exports.dispatchBlockReason = dispatchBlockReason;
const quoteWorkflow_1 = require("../quotes/quoteWorkflow");
function str(value) {
    return typeof value === "string" ? value.trim() : "";
}
function workflowStatus(data) {
    return str(data.status) || str(data.adminStatus) || str(data.customerStatus) || "pending";
}
function storedPhone(data) {
    return str(data.hirerPhone) || str(data.phone);
}
function paymentRequired(data) {
    if (data.depositWaived === true)
        return false;
    const requirement = str(data.issuedQuote?.paymentRequirement) || str(data.paymentRequirement);
    return requirement === "advance";
}
function paymentSatisfied(data) {
    if (!paymentRequired(data))
        return true;
    const required = Number(data.issuedQuote?.amountRequestedPence) || Number(data.amountRequestedPence) || 0;
    return required > 0 && Number(data.amountReceivedPence || 0) >= required;
}
function quoteIssued(data) {
    return Number(data.quoteIssuedVersion) > 0;
}
function quoteAccepted(data) {
    const issued = Number(data.quoteIssuedVersion) || 0;
    const accepted = Number(data.quoteAcceptedVersion) || 0;
    return issued > 0 && accepted === issued;
}
function historicalConfirmed(data) {
    return (0, quoteWorkflow_1.isWorkflowConfirmed)({
        status: str(data.status),
        adminStatus: str(data.adminStatus),
        customerStatus: str(data.customerStatus),
    });
}
/** Warnings for the office screen. Missing details stay visible even on older bookings. */
function dispatchWarnings(data) {
    const warnings = [];
    const status = workflowStatus(data);
    if (!storedPhone(data))
        warnings.push("Missing telephone number.");
    if (paymentRequired(data) && !paymentSatisfied(data))
        warnings.push("Outstanding deposit.");
    if (quoteIssued(data) && !quoteAccepted(data) && status !== "quote_rejected" && status !== "cancelled") {
        warnings.push("Customer acceptance is not verified.");
    }
    if (status === "disputed")
        warnings.push("This booking is disputed and needs manual review.");
    if (status === "awaiting_deposit" || (status === "awaiting_customer_confirmation" && str(data.quoteAcceptanceSubstatus) === "awaiting_payment")) {
        warnings.push("The customer accepted. The booking is awaiting deposit.");
    }
    return warnings;
}
/**
 * Why driver allocation is blocked.
 * Existing confirmed, allocated and completed bookings stay dispatchable unless they are disputed.
 */
function dispatchBlockReason(data) {
    const status = workflowStatus(data);
    if (str(data.dispatchOverrideReason).length >= 3)
        return "";
    if (status === "cancelled" || status === "no_show") {
        return "This booking is cancelled or marked as a no show. Driver allocation stays blocked.";
    }
    if (status === "disputed") {
        return "This booking is disputed. Driver dispatch stays blocked until an admin reviews it.";
    }
    if (historicalConfirmed(data))
        return "";
    if (quoteIssued(data) && !quoteAccepted(data) && status !== "quote_rejected") {
        return "Customer acceptance is not verified. Driver allocation stays blocked.";
    }
    if (paymentRequired(data) && !paymentSatisfied(data) && quoteAccepted(data)) {
        return "The required deposit has not been recorded. Driver allocation stays blocked.";
    }
    if (!historicalConfirmed(data) && ["pending", "awaiting_customer_confirmation", "awaiting_deposit", "customer_accepted", "quote_rejected"].includes(status)) {
        return "This booking is not confirmed. Driver allocation stays blocked.";
    }
    const guest = data.guestRequest === true || str(data.source) === "website";
    if (guest && !storedPhone(data) && !historicalConfirmed(data)) {
        return "A telephone number is required before a driver can be allocated.";
    }
    return "";
}
