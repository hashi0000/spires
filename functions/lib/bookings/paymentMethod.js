"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PAYMENT_REQUIRED_MESSAGE = exports.RETAIL_PAYMENT_METHODS = void 0;
exports.normalisePaymentMethod = normalisePaymentMethod;
exports.savedAccountBilling = savedAccountBilling;
exports.resolveRetailPayment = resolveRetailPayment;
exports.RETAIL_PAYMENT_METHODS = ["cash", "card", "bank transfer", "undecided"];
exports.PAYMENT_REQUIRED_MESSAGE = "Please choose how you'd like to pay.";
function text(value) {
    return typeof value === "string" ? value.trim() : "";
}
function normalisePaymentMethod(value) {
    return text(value).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
}
function accountText(record) {
    return ["name", "company", "organisation", "organization", "accountName", "billingAccount", "accountCode", "firstName", "lastName", "displayName"]
        .map((key) => text(record[key]))
        .join(" ")
        .toLowerCase();
}
/** UKG and EduGuard are invoiced on their saved account arrangement, not a retail payment choice. */
function savedAccountBilling(record) {
    if (!record)
        return null;
    const label = accountText(record);
    const account = /\bedu\s*guard\b/.test(label) || /\bukg\b/.test(label);
    if (!account)
        return null;
    return text(record.billingArrangement) || text(record.paymentTerms) || "account";
}
function resolveRetailPayment(value) {
    const paymentMethod = normalisePaymentMethod(value);
    if (!exports.RETAIL_PAYMENT_METHODS.includes(paymentMethod)) {
        return { ok: false, error: exports.PAYMENT_REQUIRED_MESSAGE };
    }
    return { ok: true, paymentMethod };
}
