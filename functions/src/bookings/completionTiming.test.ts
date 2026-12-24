import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { completionTimingDecision } from "./completionTiming";

const now = new Date("2026-12-20T15:00:00Z");

describe("completion timing", () => {
  it("refuses a journey dated after today in UK time", () => {
    const decision = completionTimingDecision({ when: "2027-01-02T09:00:00Z", now });
    assert.equal(decision.ok, false);
    if (!decision.ok) assert.match(decision.error, /future date/);
  });

  it("requires a recorded reason before the same-day pickup time", () => {
    const missing = completionTimingDecision({ when: "2026-12-20T18:00:00Z", now });
    assert.equal(missing.ok, false);
    const allowed = completionTimingDecision({
      when: "2026-12-20T18:00:00Z",
      now,
      overrideReason: "Customer asked to close the job early",
    });
    assert.equal(allowed.ok, true);
    if (allowed.ok) assert.equal(allowed.early, true);
  });

  it("allows a pickup time that has already passed", () => {
    const decision = completionTimingDecision({ when: "2026-12-20T12:30:00Z", now });
    assert.deepEqual(decision, { ok: true, early: false });
  });

  it("uses a date-only journey date without inventing a pickup time", () => {
    const future = completionTimingDecision({ when: "2027-02-05", now });
    assert.equal(future.ok, false);
    const today = completionTimingDecision({ when: "2026-12-20", now });
    assert.deepEqual(today, { ok: true, early: false });
  });
});
