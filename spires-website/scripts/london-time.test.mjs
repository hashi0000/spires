import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const london = require("../js/london-time.js");

assert.equal(london.parseJourneyInstant("2026-12-25T08:00").toISOString(), "2026-12-25T08:00:00.000Z");
assert.match(london.formatLondon("2026-12-25T08:00"), /08:00/);
assert.equal(london.formatLondon("2026-12-25T08:00").includes("13:00"), false);
assert.equal(london.parseJourneyInstant("2026-12-25T08:00:00.000Z").toISOString(), "2026-12-25T08:00:00.000Z");
assert.equal(london.londonIso("2026-12-25", "08:00"), "2026-12-25T08:00:00.000Z");
assert.equal(london.parseJourneyInstant("2026-03-29T03:30").toISOString(), "2026-03-29T02:30:00.000Z");
assert.equal(london.parseJourneyInstant("2026-10-25T00:30").toISOString(), "2026-10-24T23:30:00.000Z");
assert.match(london.formatLondon("2027-02-05T06:50"), /06:50/);
console.log("london time ok", process.env.TZ || "system");
