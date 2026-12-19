import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(resolve(root, "js/seasonal-notice.js"), "utf8");
const context = { window: {}, document: { readyState: "loading", addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } }, Intl, Date };
vm.runInNewContext(source, context);
const notice = context.window.SpiresSeasonalNotice;

assert.equal(notice.isSeasonalDate("2026-12-25"), true);
assert.equal(notice.isSeasonalDate("2026-12-26"), true);
assert.equal(notice.isSeasonalDate("2026-12-31"), true);
assert.equal(notice.isSeasonalDate("2027-01-01"), true);
assert.equal(notice.isSeasonalDate("2026-12-24"), false);
assert.equal(notice.isSeasonalDate("2026-12-27"), false);
assert.equal(notice.isSeasonalDate("2027-01-02"), false);
assert.equal(notice.seasonOpen(new Date("2027-01-01T12:00:00Z")), true);
assert.equal(notice.seasonOpen(new Date("2027-01-02T00:30:00Z")), false);
assert.match(notice.wording, /Christmas Day, Boxing Day, New Year's Eve and New Year's Day/);
assert.match(notice.wording, /included in your quotation before your booking is confirmed/);

console.log("seasonal notice ok");
