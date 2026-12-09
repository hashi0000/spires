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

test("Estelle Manor opens its quote page", () => {
  const row = searchApi.search("Estelle", 5)[0];
  assert.equal(row.href, "/estelle-manor-taxi");
  assert.equal(row.fare, "Standard Car £115 one way");
});

test("Soho Farmhouse and Silverstone match their pages", () => {
  const soho = searchApi.search("soho farm house", 5)[0];
  assert.equal(soho.href, "/oxford-to-soho-farmhouse-taxi");
  assert.ok(soho.fare.includes("£55"));
  const silverstone = searchApi.search("silverston", 5)[0];
  assert.equal(silverstone.href, "/oxford-to-silverstone-taxi");
});

test("Witney and Bicester open their airport price pages", () => {
  const witney = searchApi.search("Witney", 5);
  assert.equal(witney[0].href, "/witney-airport-transfers#airport-fares");
  assert.ok(witney[0].fare.includes("£108"));
  assert.ok(witney.some((row) => row.href === "/witney-taxis"));
  assert.equal(searchApi.search("whitney", 5)[0].href, "/witney-airport-transfers#airport-fares");
  const bicester = searchApi.search("Bicester", 5)[0];
  assert.equal(bicester.href, "/bicester-airport-transfers#airport-fares");
  assert.ok(bicester.fare.includes("£110"));
  const abingdon = searchApi.search("Abingdon", 5)[0];
  assert.equal(abingdon.href, "/abingdon-airport-transfers#airport-fares");
  assert.ok(abingdon.fare.includes("£105"));
});

test("an unknown place returns no matches and the quote keeps the text", () => {
  assert.deepEqual(searchApi.search("Zebedee Marina", 5), []);
  const href = searchApi.quoteHref("Zebedee Marina");
  assert.ok(href.startsWith("/contact?"));
  assert.ok(decodeURIComponent(href).includes("Zebedee Marina"));
  assert.ok(href.endsWith("#booking"));
  assert.ok(decodeURIComponent(searchApi.whatsappHref("Zebedee Marina")).includes("Zebedee Marina"));
});
