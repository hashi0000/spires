"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const customerPaymentMethod_1 = require("./customerPaymentMethod");
(0, node_test_1.describe)("customer payment method", () => {
    (0, node_test_1.it)("requires an explicit choice", () => {
        strict_1.default.equal((0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)("").ok, false);
        strict_1.default.equal((0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)(undefined).ok, false);
        strict_1.default.equal((0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)(" ").ok, false);
        const empty = (0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)("");
        strict_1.default.equal(empty.ok, false);
        if (!empty.ok)
            strict_1.default.equal(empty.error, customerPaymentMethod_1.CUSTOMER_PAYMENT_REQUIRED_MESSAGE);
    });
    (0, node_test_1.it)("accepts the existing customer options", () => {
        for (const method of ["cash", "card", "bank transfer", "undecided", "Cash", "Bank Transfer"]) {
            const result = (0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)(method);
            strict_1.default.equal(result.ok, true);
            if (result.ok)
                strict_1.default.equal(result.method, method.trim().toLowerCase());
        }
    });
    (0, node_test_1.it)("rejects unknown values instead of inventing undecided", () => {
        strict_1.default.equal((0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)("paypal").ok, false);
        strict_1.default.equal((0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)("account").ok, false);
    });
});
