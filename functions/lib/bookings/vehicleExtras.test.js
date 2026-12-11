"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const vehicleExtras_1 = require("./vehicleExtras");
const requested = {
    vehicleType: "standard",
    bookingType: "one_way",
    dateTime: "2026-12-20T10:00",
    rav4UpgradeRequested: true,
    rav4UpgradeStatus: "requested",
    rav4CheckedBookingType: "one_way",
    rav4CheckedDateTime: "2026-12-20T10:00",
    rav4CheckedReturnDateTime: "",
    additionalCharges: [],
};
(0, node_test_1.describe)("passenger and luggage counts", () => {
    (0, node_test_1.it)("rejects a blank passenger or luggage count and accepts no luggage", () => {
        strict_1.default.equal((0, vehicleExtras_1.readJourneyCounts)({ vehicleType: "standard", bookingType: "one_way", passengers: "", luggage: "0" }).ok, false);
        strict_1.default.equal((0, vehicleExtras_1.readJourneyCounts)({ vehicleType: "standard", bookingType: "one_way", passengers: "1", luggage: "" }).ok, false);
        const none = (0, vehicleExtras_1.readJourneyCounts)({ vehicleType: "standard", bookingType: "one_way", passengers: "1", luggage: "0" });
        strict_1.default.equal(none.ok && none.fields.luggage, 0);
    });
    (0, node_test_1.it)("checks the vehicle capacity and return counts", () => {
        const tooMany = (0, vehicleExtras_1.readJourneyCounts)({ vehicleType: "standard", bookingType: "one_way", passengers: "5", luggage: "1" });
        strict_1.default.equal(tooMany.ok, false);
        const missingReturn = (0, vehicleExtras_1.readJourneyCounts)({ vehicleType: "8_seater", bookingType: "return", passengers: "2", luggage: "1", reuseOutboundCounts: false });
        strict_1.default.equal(missingReturn.ok, false);
        const reused = (0, vehicleExtras_1.readJourneyCounts)({ vehicleType: "standard", bookingType: "return", passengers: "2", luggage: "0", reuseOutboundCounts: "yes" });
        strict_1.default.equal(reused.ok && reused.fields.returnPassengers, 2);
        strict_1.default.equal(reused.ok && reused.fields.returnLuggage, 0);
    });
});
(0, node_test_1.describe)("RAV4 request and excess luggage", () => {
    (0, node_test_1.it)("keeps a new request out of the amount payable", () => {
        const fields = (0, vehicleExtras_1.customerRav4Request)({
            vehicleType: "standard",
            bookingType: "return",
            requested: "yes",
            dateTime: "2026-12-20T10:00",
            returnDateTime: "2026-12-22T16:00",
        });
        strict_1.default.equal(fields.rav4UpgradeStatus, "requested");
        strict_1.default.equal(fields.rav4SupplementPence, 1500);
        const saved = (0, vehicleExtras_1.syncVehicleExtras)(null, { ...requested, ...fields, bookingType: "return", returnDateTime: "2026-12-22T16:00" });
        strict_1.default.equal(saved.rav4UpgradeStatus, "requested");
        strict_1.default.deepEqual(saved.additionalCharges, []);
    });
    (0, node_test_1.it)("adds the return supplement for both journeys only after approval", () => {
        const approved = (0, vehicleExtras_1.syncVehicleExtras)(requested, { ...requested, rav4ApproveNow: true });
        const charges = approved.additionalCharges;
        strict_1.default.equal(approved.rav4UpgradeStatus, "approved");
        strict_1.default.equal(charges[0].amountPence, 1000);
        const asReturn = (0, vehicleExtras_1.syncVehicleExtras)({ ...requested, bookingType: "return", rav4CheckedBookingType: "return", rav4CheckedReturnDateTime: "2026-12-22T16:00" }, { ...requested, bookingType: "return", dateTime: "2026-12-20T10:00", returnDateTime: "2026-12-22T16:00", rav4ApproveNow: true });
        const returnCharge = asReturn.additionalCharges[0];
        strict_1.default.equal(returnCharge.amountPence, 1500);
        strict_1.default.equal(returnCharge.leg, "both");
    });
    (0, node_test_1.it)("removes an approved supplement when the time changes until it is checked again", () => {
        const approved = (0, vehicleExtras_1.syncVehicleExtras)(requested, { ...requested, rav4ApproveNow: true });
        const moved = (0, vehicleExtras_1.syncVehicleExtras)(approved, { ...requested, ...approved, dateTime: "2026-12-21T09:00" });
        strict_1.default.equal(moved.rav4UpgradeStatus, "requested");
        strict_1.default.deepEqual(moved.additionalCharges, []);
        strict_1.default.equal(moved.rav4SupplementPence, 1000);
    });
    (0, node_test_1.it)("refunds an approved upgrade when the car is substituted", () => {
        const approved = (0, vehicleExtras_1.syncVehicleExtras)(requested, { ...requested, rav4ApproveNow: true });
        const substituted = (0, vehicleExtras_1.syncVehicleExtras)(approved, { ...approved, vehicleType: "8_seater" });
        strict_1.default.equal(substituted.rav4UpgradeStatus, "refunded");
        strict_1.default.equal(substituted.rav4RefundDuePence, 1000);
        strict_1.default.equal(substituted.rav4UpgradeRequested, false);
        strict_1.default.deepEqual(substituted.additionalCharges, []);
    });
    (0, node_test_1.it)("prices the RAV4 from the pickup and journey type", () => {
        strict_1.default.equal((0, vehicleExtras_1.rav4Quote)({ bookingType: "one_way", pickup: "Heathrow Airport", destination: "Estelle Manor" }).pence, 1000);
        strict_1.default.equal((0, vehicleExtras_1.rav4Quote)({ bookingType: "one_way", pickup: "Estelle Manor, OX29 6PN", destination: "Heathrow Airport" }).pence, 1500);
        strict_1.default.equal((0, vehicleExtras_1.rav4Quote)({ bookingType: "one_way", pickup: "Soho Farmhouse", destination: "Oxford Railway Station" }).pence, 1500);
        strict_1.default.equal((0, vehicleExtras_1.rav4Quote)({ bookingType: "return", pickup: "Heathrow Airport", destination: "Soho Farmhouse" }).pence, 2500);
        strict_1.default.equal((0, vehicleExtras_1.rav4Quote)({ bookingType: "return", pickup: "Oxford", destination: "Heathrow Airport" }).pence, 1500);
        const reversed = (0, vehicleExtras_1.syncVehicleExtras)({ ...requested, pickup: "Heathrow Airport", destination: "Estelle Manor", rav4SupplementPence: 1000, rav4UpgradeStatus: "approved" }, { ...requested, pickup: "Estelle Manor", destination: "Heathrow Airport", rav4SupplementPence: 1000, rav4UpgradeStatus: "approved", additionalCharges: [{ id: "rav4-upgrade", kind: "rav4", amountPence: 1000 }] });
        strict_1.default.equal(reversed.rav4UpgradeStatus, "requested");
        strict_1.default.equal(reversed.rav4SupplementPence, 1500);
    });
    (0, node_test_1.it)("records excess luggage per leg without mixing it into the RAV4 charge", () => {
        const recorded = (0, vehicleExtras_1.syncVehicleExtras)(requested, {
            ...requested,
            bookingType: "return",
            returnDateTime: "2026-12-22T16:00",
            excessLuggageOutbound: true,
            excessLuggageReturn: true,
        });
        const charges = recorded.additionalCharges;
        strict_1.default.equal(charges.length, 2);
        strict_1.default.equal(charges.every((row) => row.kind === "excess_luggage" && row.reason === vehicleExtras_1.EXCESS_LUGGAGE_LINE && row.amountPence === vehicleExtras_1.EXCESS_LUGGAGE_PENCE), true);
        strict_1.default.deepEqual(charges.map((row) => row.leg), ["outbound", "return"]);
    });
});
