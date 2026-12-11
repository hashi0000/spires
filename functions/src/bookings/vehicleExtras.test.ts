import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EXCESS_LUGGAGE_LINE,
  EXCESS_LUGGAGE_PENCE,
  customerRav4Request,
  rav4Quote,
  readJourneyCounts,
  syncVehicleExtras,
} from "./vehicleExtras";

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

describe("passenger and luggage counts", () => {
  it("rejects a blank passenger or luggage count and accepts no luggage", () => {
    assert.equal(readJourneyCounts({ vehicleType: "standard", bookingType: "one_way", passengers: "", luggage: "0" }).ok, false);
    assert.equal(readJourneyCounts({ vehicleType: "standard", bookingType: "one_way", passengers: "1", luggage: "" }).ok, false);
    const none = readJourneyCounts({ vehicleType: "standard", bookingType: "one_way", passengers: "1", luggage: "0" });
    assert.equal(none.ok && none.fields.luggage, 0);
  });

  it("checks the vehicle capacity and return counts", () => {
    const tooMany = readJourneyCounts({ vehicleType: "standard", bookingType: "one_way", passengers: "5", luggage: "1" });
    assert.equal(tooMany.ok, false);
    const missingReturn = readJourneyCounts({ vehicleType: "8_seater", bookingType: "return", passengers: "2", luggage: "1", reuseOutboundCounts: false });
    assert.equal(missingReturn.ok, false);
    const reused = readJourneyCounts({ vehicleType: "standard", bookingType: "return", passengers: "2", luggage: "0", reuseOutboundCounts: "yes" });
    assert.equal(reused.ok && reused.fields.returnPassengers, 2);
    assert.equal(reused.ok && reused.fields.returnLuggage, 0);
  });
});

describe("RAV4 request and excess luggage", () => {
  it("keeps a new request out of the amount payable", () => {
    const fields = customerRav4Request({
      vehicleType: "standard",
      bookingType: "return",
      requested: "yes",
      dateTime: "2026-12-20T10:00",
      returnDateTime: "2026-12-22T16:00",
    });
    assert.equal(fields.rav4UpgradeStatus, "requested");
    assert.equal(fields.rav4SupplementPence, 1500);
    const saved = syncVehicleExtras(null, { ...requested, ...fields, bookingType: "return", returnDateTime: "2026-12-22T16:00" });
    assert.equal(saved.rav4UpgradeStatus, "requested");
    assert.deepEqual(saved.additionalCharges, []);
  });

  it("adds the return supplement for both journeys only after approval", () => {
    const approved = syncVehicleExtras(requested, { ...requested, rav4ApproveNow: true });
    const charges = approved.additionalCharges as Array<{ amountPence: number; reason: string; leg: string }>;
    assert.equal(approved.rav4UpgradeStatus, "approved");
    assert.equal(charges[0].amountPence, 1000);
    const asReturn = syncVehicleExtras(
      { ...requested, bookingType: "return", rav4CheckedBookingType: "return", rav4CheckedReturnDateTime: "2026-12-22T16:00" },
      { ...requested, bookingType: "return", dateTime: "2026-12-20T10:00", returnDateTime: "2026-12-22T16:00", rav4ApproveNow: true }
    );
    const returnCharge = (asReturn.additionalCharges as Array<{ amountPence: number; leg: string }>)[0];
    assert.equal(returnCharge.amountPence, 1500);
    assert.equal(returnCharge.leg, "both");
  });

  it("removes an approved supplement when the time changes until it is checked again", () => {
    const approved = syncVehicleExtras(requested, { ...requested, rav4ApproveNow: true });
    const moved = syncVehicleExtras(approved, { ...requested, ...approved, dateTime: "2026-12-21T09:00" });
    assert.equal(moved.rav4UpgradeStatus, "requested");
    assert.deepEqual(moved.additionalCharges, []);
    assert.equal(moved.rav4SupplementPence, 1000);
  });

  it("refunds an approved upgrade when the car is substituted", () => {
    const approved = syncVehicleExtras(requested, { ...requested, rav4ApproveNow: true });
    const substituted = syncVehicleExtras(approved, { ...approved, vehicleType: "8_seater" });
    assert.equal(substituted.rav4UpgradeStatus, "refunded");
    assert.equal(substituted.rav4RefundDuePence, 1000);
    assert.equal(substituted.rav4UpgradeRequested, false);
    assert.deepEqual(substituted.additionalCharges, []);
  });

  it("prices the RAV4 from the pickup and journey type", () => {
    assert.equal(rav4Quote({ bookingType: "one_way", pickup: "Heathrow Airport", destination: "Estelle Manor" }).pence, 1000);
    assert.equal(rav4Quote({ bookingType: "one_way", pickup: "Estelle Manor, OX29 6PN", destination: "Heathrow Airport" }).pence, 1500);
    assert.equal(rav4Quote({ bookingType: "one_way", pickup: "Soho Farmhouse", destination: "Oxford Railway Station" }).pence, 1500);
    assert.equal(rav4Quote({ bookingType: "return", pickup: "Heathrow Airport", destination: "Soho Farmhouse" }).pence, 2500);
    assert.equal(rav4Quote({ bookingType: "return", pickup: "Oxford", destination: "Heathrow Airport" }).pence, 1500);
    const reversed = syncVehicleExtras(
      { ...requested, pickup: "Heathrow Airport", destination: "Estelle Manor", rav4SupplementPence: 1000, rav4UpgradeStatus: "approved" },
      { ...requested, pickup: "Estelle Manor", destination: "Heathrow Airport", rav4SupplementPence: 1000, rav4UpgradeStatus: "approved", additionalCharges: [{ id: "rav4-upgrade", kind: "rav4", amountPence: 1000 }] }
    );
    assert.equal(reversed.rav4UpgradeStatus, "requested");
    assert.equal(reversed.rav4SupplementPence, 1500);
  });

  it("records excess luggage per leg without mixing it into the RAV4 charge", () => {
    const recorded = syncVehicleExtras(requested, {
      ...requested,
      bookingType: "return",
      returnDateTime: "2026-12-22T16:00",
      excessLuggageOutbound: true,
      excessLuggageReturn: true,
    });
    const charges = recorded.additionalCharges as Array<{ kind: string; reason: string; amountPence: number; leg: string }>;
    assert.equal(charges.length, 2);
    assert.equal(charges.every((row) => row.kind === "excess_luggage" && row.reason === EXCESS_LUGGAGE_LINE && row.amountPence === EXCESS_LUGGAGE_PENCE), true);
    assert.deepEqual(charges.map((row) => row.leg), ["outbound", "return"]);
  });
});
