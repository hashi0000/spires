"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const rav4Upgrade_1 = require("./rav4Upgrade");
(0, node_test_1.describe)("RAV4 upgrade", () => {
    (0, node_test_1.it)("keeps Standard Car fare unchanged when the upgrade is off", () => {
        strict_1.default.equal((0, rav4Upgrade_1.buildRav4Upgrade)({ vehicleType: "standard", bookingType: "one_way", requested: false }), null);
        strict_1.default.equal((0, rav4Upgrade_1.rav4UpgradePayablePence)({}), 0);
    });
    (0, node_test_1.it)("charges £10 one way and £15 once for a return", () => {
        strict_1.default.equal((0, rav4Upgrade_1.rav4UpgradeFeePounds)("one_way"), rav4Upgrade_1.RAV4_UPGRADE_ONE_WAY_POUNDS);
        strict_1.default.equal((0, rav4Upgrade_1.rav4UpgradeFeePounds)("return"), rav4Upgrade_1.RAV4_UPGRADE_RETURN_POUNDS);
        const oneWay = (0, rav4Upgrade_1.requestedRav4Upgrade)("standard", "one_way");
        const returning = (0, rav4Upgrade_1.requestedRav4Upgrade)("standard", "return");
        strict_1.default.equal(oneWay?.feePounds, 10);
        strict_1.default.equal(returning?.feePounds, 15);
        strict_1.default.equal(oneWay?.includedInPayable, false);
        strict_1.default.equal((0, rav4Upgrade_1.rav4UpgradePayablePence)({ rav4Upgrade: oneWay }), 0);
    });
    (0, node_test_1.it)("ignores the upgrade on other vehicle classes", () => {
        strict_1.default.equal((0, rav4Upgrade_1.requestedRav4Upgrade)("8_seater", "return"), null);
        strict_1.default.equal((0, rav4Upgrade_1.requestedRav4Upgrade)("executive", "one_way"), null);
    });
    (0, node_test_1.it)("adds the fee to payable only after staff confirmation", () => {
        const requested = (0, rav4Upgrade_1.requestedRav4Upgrade)("standard", "return");
        const confirmed = (0, rav4Upgrade_1.confirmRav4Upgrade)(requested, "office@spires-taxis.com", "2026-12-09T12:00:00.000Z");
        strict_1.default.equal(confirmed?.status, "confirmed");
        strict_1.default.equal(confirmed?.includedInPayable, true);
        strict_1.default.equal((0, rav4Upgrade_1.rav4UpgradePayablePence)({ rav4Upgrade: confirmed }), 1500);
    });
    (0, node_test_1.it)("records a substitution refund path without inventing a payment-provider refund", () => {
        const confirmed = (0, rav4Upgrade_1.confirmRav4Upgrade)((0, rav4Upgrade_1.requestedRav4Upgrade)("standard", "one_way"), "staff", "2026-12-09T12:00:00.000Z");
        const refunded = (0, rav4Upgrade_1.recordRav4SubstitutionRefund)(confirmed, "Sent Corolla instead; refund upgrade fee.", "2026-12-09T13:00:00.000Z");
        strict_1.default.equal(refunded?.status, "substituted_refunded");
        strict_1.default.equal(refunded?.includedInPayable, false);
        strict_1.default.equal(refunded?.refundRecorded, true);
        strict_1.default.equal((0, rav4Upgrade_1.rav4UpgradePayablePence)({ rav4Upgrade: refunded }), 0);
    });
    (0, node_test_1.it)("recognises RAV4 fleet vehicles for allocators", () => {
        strict_1.default.equal((0, rav4Upgrade_1.isRav4FleetVehicle)({ make: "Toyota", model: "RAV4 Hybrid" }), true);
        strict_1.default.equal((0, rav4Upgrade_1.isRav4FleetVehicle)({ make: "Hyundai", model: "Ioniq" }), false);
    });
});
