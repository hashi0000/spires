import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const searchApi = require("./route-search.js");

test("Heathrow shows both directions and a published fare", () => {
  const rows = searchApi.search("Heathrow", 5);
  const directions = rows.map((row) => row.direction);
  assert.equal(directions[0], "Oxford → Heathrow");
  assert.equal(directions[1], "Heathrow → Oxford");
  assert.ok(rows[0].fare.includes("£92"));
  assert.ok(rows.length <= 5);
});

test("LHR matches the same Heathrow routes", () => {
  const rows = searchApi.search("LHR", 5);
  const hrefs = rows.map((row) => row.href);
  assert.ok(hrefs.includes("/oxford-to-heathrow-taxi"));
  assert.ok(hrefs.includes("/heathrow-to-oxford-taxi"));
});

test("Soho Farmhouse and Silverstone match their pages", () => {
  const soho = searchApi.search("soho farm house", 5)[0];
  assert.equal(soho.href, "/oxford-to-soho-farmhouse-taxi");
  assert.ok(soho.fare.includes("£55"));
  const silverstone = searchApi.search("silverston", 5)[0];
  assert.equal(silverstone.href, "/oxford-to-silverstone-taxi");
});

test("an unknown place returns no matches and the quote keeps the text", () => {
  assert.deepEqual(searchApi.search("Zebedee Marina", 5), []);
  const href = searchApi.quoteHref("Zebedee Marina");
  assert.ok(href.startsWith("/contact?"));
  assert.ok(decodeURIComponent(href).includes("Zebedee Marina"));
  assert.ok(href.endsWith("#booking"));
  assert.ok(decodeURIComponent(searchApi.whatsappHref("Zebedee Marina")).includes("Zebedee Marina"));
});
