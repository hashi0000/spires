import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RAV4_UPGRADE_ONE_WAY_POUNDS,
  RAV4_UPGRADE_RETURN_POUNDS,
  buildRav4Upgrade,
  confirmRav4Upgrade,
  isRav4FleetVehicle,
  recordRav4SubstitutionRefund,
  requestedRav4Upgrade,
  rav4UpgradeFeePounds,
  rav4UpgradePayablePence,
} from "./rav4Upgrade";

describe("RAV4 upgrade", () => {
  it("keeps Standard Car fare unchanged when the upgrade is off", () => {
    assert.equal(buildRav4Upgrade({ vehicleType: "standard", bookingType: "one_way", requested: false }), null);
    assert.equal(rav4UpgradePayablePence({}), 0);
  });

  it("charges £10 one way and £15 once for a return", () => {
    assert.equal(rav4UpgradeFeePounds("one_way"), RAV4_UPGRADE_ONE_WAY_POUNDS);
    assert.equal(rav4UpgradeFeePounds("return"), RAV4_UPGRADE_RETURN_POUNDS);
    const oneWay = requestedRav4Upgrade("standard", "one_way");
    const returning = requestedRav4Upgrade("standard", "return");
    assert.equal(oneWay?.feePounds, 10);
    assert.equal(returning?.feePounds, 15);
    assert.equal(oneWay?.includedInPayable, false);
    assert.equal(rav4UpgradePayablePence({ rav4Upgrade: oneWay }), 0);
  });

  it("ignores the upgrade on other vehicle classes", () => {
    assert.equal(requestedRav4Upgrade("8_seater", "return"), null);
    assert.equal(requestedRav4Upgrade("executive", "one_way"), null);
  });

  it("adds the fee to payable only after staff confirmation", () => {
    const requested = requestedRav4Upgrade("standard", "return");
    const confirmed = confirmRav4Upgrade(requested, "office@spires-taxis.com", "2026-12-09T12:00:00.000Z");
    assert.equal(confirmed?.status, "confirmed");
    assert.equal(confirmed?.includedInPayable, true);
    assert.equal(rav4UpgradePayablePence({ rav4Upgrade: confirmed }), 1500);
  });

  it("records a substitution refund path without inventing a payment-provider refund", () => {
    const confirmed = confirmRav4Upgrade(requestedRav4Upgrade("standard", "one_way"), "staff", "2026-12-09T12:00:00.000Z");
    const refunded = recordRav4SubstitutionRefund(confirmed, "Sent Corolla instead; refund upgrade fee.", "2026-12-09T13:00:00.000Z");
    assert.equal(refunded?.status, "substituted_refunded");
    assert.equal(refunded?.includedInPayable, false);
    assert.equal(refunded?.refundRecorded, true);
    assert.equal(rav4UpgradePayablePence({ rav4Upgrade: refunded }), 0);
  });

  it("recognises RAV4 fleet vehicles for allocators", () => {
    assert.equal(isRav4FleetVehicle({ make: "Toyota", model: "RAV4 Hybrid" }), true);
    assert.equal(isRav4FleetVehicle({ make: "Hyundai", model: "Ioniq" }), false);
  });
});
