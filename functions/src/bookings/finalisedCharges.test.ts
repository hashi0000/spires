import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { finalisedChargesBlock, timingPatchTouchesMoney } from "./finalisedCharges";

describe("finalised waiting charges", () => {
  it("blocks ordinary timing actions and still allows closeout and payment", () => {
    const booking = { outboundChargesFinalisedAt: "2026-12-24T10:00:00.000Z" };
    assert.match(finalisedChargesBlock(booking, "outbound", "driver_ready"), /office/);
    assert.match(finalisedChargesBlock(booking, "outbound", "passenger_ready"), /office/);
    assert.match(finalisedChargesBlock(booking, "outbound", "onboard"), /office/);
    assert.match(finalisedChargesBlock(booking, "outbound", "departed"), /office/);
    assert.match(finalisedChargesBlock(booking, "outbound", "job_started"), /office/);
    assert.match(finalisedChargesBlock(booking, "outbound", "landing"), /office/);
    assert.match(finalisedChargesBlock(booking, "outbound", "finalise"), /office/);
    assert.equal(finalisedChargesBlock(booking, "outbound", "complete_closeout"), "");
    assert.equal(finalisedChargesBlock(booking, "outbound", "payment"), "");
    assert.equal(finalisedChargesBlock({}, "outbound", "driver_ready"), "");
  });

  it("does not treat a timing patch as a fare or payment change", () => {
    assert.equal(timingPatchTouchesMoney({ outboundDriverReadyAt: "2026-12-24T10:00:00.000Z", revision: 2 }), false);
    assert.equal(timingPatchTouchesMoney({ actualFare: 212 }), true);
    assert.equal(timingPatchTouchesMoney({ additionalCharges: [] }), true);
  });

  it("uses the shared guard on both Family and driver action paths", () => {
    const source = readFileSync(join(__dirname, "../driverTrips.js"), "utf8");
    const guard = readFileSync(join(__dirname, "./finalisedCharges.js"), "utf8");
    const matches = source.match(/finalisedChargesBlock/g) || [];
    assert.equal(matches.length >= 2, true);
    assert.match(guard, /Ask the office to correct the timing record/);
  });
});
