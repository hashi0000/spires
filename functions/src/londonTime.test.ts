import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { londonWallTimeToUtcMs, parseJourneyInstant } from "./londonTime";

describe("Europe/London journey times", () => {
  it("keeps a winter UK morning at 08:00 regardless of the process zone", () => {
    const parsed = parseJourneyInstant("2026-12-25T08:00");
    assert.equal(parsed?.toISOString(), "2026-12-25T08:00:00.000Z");
    assert.equal(londonWallTimeToUtcMs("2026-12-25T08:00"), Date.parse("2026-12-25T08:00:00.000Z"));
  });

  it("keeps an ISO instant unchanged", () => {
    assert.equal(parseJourneyInstant("2026-12-25T08:00:00.000Z")?.toISOString(), "2026-12-25T08:00:00.000Z");
  });

  it("handles the spring and autumn clock changes", () => {
    assert.equal(parseJourneyInstant("2026-03-29T00:30")?.toISOString(), "2026-03-29T00:30:00.000Z");
    assert.equal(parseJourneyInstant("2026-03-29T03:30")?.toISOString(), "2026-03-29T02:30:00.000Z");
    assert.equal(parseJourneyInstant("2026-10-25T00:30")?.toISOString(), "2026-10-24T23:30:00.000Z");
  });

  it("keeps an overnight arrival on the London calendar date", () => {
    const arrival = parseJourneyInstant("2027-02-05T06:50");
    assert.equal(arrival?.toISOString(), "2027-02-05T06:50:00.000Z");
  });
});
