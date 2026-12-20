"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const dispatchGuard_1 = require("./dispatchGuard");
(0, node_test_1.describe)("dispatch guards", () => {
    (0, node_test_1.it)("leaves existing confirmed bookings dispatchable even without a telephone number", () => {
        strict_1.default.equal((0, dispatchGuard_1.dispatchBlockReason)({ status: "confirmed", guestRequest: true, source: "website" }), "");
        strict_1.default.equal((0, dispatchGuard_1.dispatchBlockReason)({ status: "allocated", adminStatus: "allocated" }), "");
    });
    (0, node_test_1.it)("blocks disputed bookings, unverified acceptance, and unpaid deposits", () => {
        strict_1.default.match((0, dispatchGuard_1.dispatchBlockReason)({ status: "disputed" }), /disputed/);
        strict_1.default.match((0, dispatchGuard_1.dispatchBlockReason)({
            status: "awaiting_customer_confirmation",
            quoteIssuedVersion: 2,
            quoteAcceptedVersion: 0,
        }), /not verified/);
        strict_1.default.match((0, dispatchGuard_1.dispatchBlockReason)({
            status: "awaiting_deposit",
            quoteIssuedVersion: 1,
            quoteAcceptedVersion: 1,
            paymentRequirement: "advance",
            amountRequestedPence: 1250,
            amountReceivedPence: 0,
        }), /deposit/);
    });
    (0, node_test_1.it)("allows an authorised override with a recorded reason", () => {
        strict_1.default.equal((0, dispatchGuard_1.dispatchBlockReason)({ status: "disputed", dispatchOverrideReason: "Office reviewed the dispute" }), "");
    });
    (0, node_test_1.it)("warns when a telephone number is missing", () => {
        strict_1.default.ok((0, dispatchGuard_1.dispatchWarnings)({ status: "pending", guestRequest: true }).some((line) => /telephone/i.test(line)));
    });
});
