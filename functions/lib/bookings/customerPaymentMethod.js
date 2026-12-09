"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CUSTOMER_PAYMENT_REQUIRED_MESSAGE = exports.CUSTOMER_PAYMENT_METHODS = void 0;
exports.normaliseCustomerPaymentMethod = normaliseCustomerPaymentMethod;
/** Payment methods a customer may choose on the portal or website booking form. */
exports.CUSTOMER_PAYMENT_METHODS = ["cash", "card", "bank transfer", "undecided"];
exports.CUSTOMER_PAYMENT_REQUIRED_MESSAGE = "Please choose how you'd like to pay.";
function normaliseCustomerPaymentMethod(value) {
    const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (!raw)
        return { ok: false, error: exports.CUSTOMER_PAYMENT_REQUIRED_MESSAGE };
    if (exports.CUSTOMER_PAYMENT_METHODS.includes(raw)) {
        return { ok: true, method: raw };
    }
    return { ok: false, error: exports.CUSTOMER_PAYMENT_REQUIRED_MESSAGE };
}
