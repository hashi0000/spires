import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fareChanged, unauthorisedClientCorrection, unauthorisedClientFareChange } from "./fareGuard";

describe("agreed fare guard", () => {
  it("treats a changed actualFare as a fare correction", () => {
    assert.equal(fareChanged({ actualFare: 92 }, { actualFare: 92 }), false);
    assert.equal(fareChanged({ actualFare: 92 }, { actualFare: 1 }), true);
    assert.equal(fareChanged({}, { actualFare: 40 }), true);
  });

  it("blocks family PIN and driver clients from changing an agreed fare", () => {
    assert.equal(unauthorisedClientFareChange("USER", { familyJobs: true }), true);
    assert.equal(unauthorisedClientFareChange("USER", { driverJobs: true }), true);
    assert.equal(unauthorisedClientFareChange("USER", { email: "driver@example.com" }), true);
    assert.equal(unauthorisedClientFareChange("USER", { email: "hashim@spires.com" }), false);
    assert.equal(unauthorisedClientFareChange("ADMIN", { familyJobs: true }), false);
  });

  it("blocks family PIN and driver clients from using a completion correction reason", () => {
    assert.equal(unauthorisedClientCorrection("USER", { familyJobs: true }), true);
    assert.equal(unauthorisedClientCorrection("USER", { email: "spirestaxis24@gmail.com" }), false);
  });
});
