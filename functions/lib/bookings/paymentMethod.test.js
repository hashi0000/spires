"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const paymentMethod_1 = require("./paymentMethod");
(0, node_test_1.describe)("retail payment method", () => {
    (0, node_test_1.it)("rejects the empty placeholder and unknown values", () => {
        strict_1.default.deepEqual((0, paymentMethod_1.resolveRetailPayment)(""), { ok: false, error: paymentMethod_1.PAYMENT_REQUIRED_MESSAGE });
        strict_1.default.deepEqual((0, paymentMethod_1.resolveRetailPayment)("Please choose"), { ok: false, error: paymentMethod_1.PAYMENT_REQUIRED_MESSAGE });
        strict_1.default.deepEqual((0, paymentMethod_1.resolveRetailPayment)("bitcoin"), { ok: false, error: paymentMethod_1.PAYMENT_REQUIRED_MESSAGE });
    });
    (0, node_test_1.it)("accepts a chosen retail method", () => {
        strict_1.default.deepEqual((0, paymentMethod_1.resolveRetailPayment)("Cash"), { ok: true, paymentMethod: "cash" });
        strict_1.default.deepEqual((0, paymentMethod_1.resolveRetailPayment)("bank_transfer"), { ok: true, paymentMethod: "bank transfer" });
        strict_1.default.deepEqual((0, paymentMethod_1.resolveRetailPayment)("undecided"), { ok: true, paymentMethod: "undecided" });
    });
    (0, node_test_1.it)("uses the saved billing arrangement for UKG and EduGuard", () => {
        strict_1.default.equal((0, paymentMethod_1.savedAccountBilling)({ accountName: "UKG", billingArrangement: "Monthly invoice" }), "Monthly invoice");
        strict_1.default.equal((0, paymentMethod_1.savedAccountBilling)({ company: "EduGuard" }), "account");
        strict_1.default.equal((0, paymentMethod_1.savedAccountBilling)({ name: "Alex Stone", billingArrangement: "Monthly invoice" }), null);
    });
});
