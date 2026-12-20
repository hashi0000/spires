import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { familyOperationalBooking } from "./familyJobsList";

describe("family operational booking", () => {
  it("keeps journey fields and drops quotation secrets", () => {
    const row = familyOperationalBooking({
      bookingNumber: "SP1",
      pickupLocation: "Oxford",
      destination: "Heathrow",
      hirerPhone: "07700900000",
      status: "allocated",
      driverId: "driver-1",
      actualFare: 92,
      officeNotes: "Internal margin note",
      issuedQuote: { finalFarePence: 9200, terms: "secret" },
      quoteDraft: { finalFarePence: 9200 },
      paymentLinkUrl: "https://pay.example/secret",
    }, "job-1");
    assert.equal(row.pickupLocation, "Oxford");
    assert.equal(row.driverId, "driver-1");
    assert.equal(row.officeNotes, undefined);
    assert.equal(row.issuedQuote, undefined);
    assert.equal(row.quoteDraft, undefined);
    assert.equal(row.paymentLinkUrl, undefined);
    assert.equal(Array.isArray(row.paymentRows), true);
  });
});
