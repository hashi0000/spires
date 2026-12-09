/**
 * Fail when published booking-terms copies disagree on the current version.
 * Historical version URLs in the same files are allowed.
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const sourcePath = "functions/src/terms/bookingTerms.ts";
const source = fs.readFileSync(path.join(root, sourcePath), "utf8");
const current = source.match(/export const CURRENT_BOOKING_TERMS = \{[\s\S]*?version:\s*"(\d{4}-\d{2}-\d{2})"/);
if (!current) {
  console.error(sourcePath + " has no CURRENT_BOOKING_TERMS version");
  process.exit(1);
}
const version = current[1];
let failed = false;

function fail(message) {
  console.error(message);
  failed = true;
}

const generated = [
  "spires-admin-fresh/src/generatedDocuments/bookingTerms.js",
  "customer-app/src/generatedDocuments/bookingTerms.js",
];
for (const file of generated) {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  const found = text.match(/export const CURRENT_BOOKING_TERMS = \{[\s\S]*?version:\s*"(\d{4}-\d{2}-\d{2})"/);
  if (!found || found[1] !== version) fail(file + " current version is " + (found && found[1]) + ", expected " + version);
}

const adminHand = fs.readFileSync(path.join(root, "spires-admin-fresh/src/utils/bookingTerms.ts"), "utf8");
if (/version:\s*"\d{4}-\d{2}-\d{2}"/.test(adminHand)) {
  fail("spires-admin-fresh/src/utils/bookingTerms.ts declares its own terms version");
}
if (!adminHand.includes("generatedDocuments/bookingTerms")) {
  fail("admin terms module does not re-export generatedDocuments/bookingTerms");
}

const needles = [
  ["spires-website/js/main.js", 'termsVersion: "' + version + '"'],
  ["spires-website/js/guest-booking.js", 'termsVersion: "' + version + '"'],
  ["spires-website/js/quote-form.js", 'termsVersion: "' + version + '"'],
  ["firestore.rules", "termsVersion == '" + version + "'"],
];
for (const [file, needle] of needles) {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  if (!text.includes(needle)) fail(file + " does not use current terms version " + version);
}

if (failed) process.exit(1);
console.log("Terms version check OK — current version " + version);
