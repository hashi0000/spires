import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { familyDispatchEligible, familyOperationalBooking } from "./familyJobsList";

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
      returnDate: "2027-02-05",
      returnFlightNumber: "CX255",
      returnLandingTime: "06:50",
      returnDriverReadyAt: "2027-02-05T07:10:00.000Z",
      specialRequirements: "Child seat",
      returnAirportCollection: true,
      returnCollectionArrangement: "flight_monitored",
      officeNotes: "Internal margin note",
      issuedQuote: { finalFarePence: 9200, terms: "secret" },
      quoteDraft: { finalFarePence: 9200 },
      paymentLinkUrl: "https://pay.example/secret",
    }, "job-1");
    assert.equal(row.pickupLocation, "Oxford");
    assert.equal(row.driverId, "driver-1");
    assert.equal(row.returnDate, "2027-02-05");
    assert.equal(row.returnFlightNumber, "CX255");
    assert.equal(row.returnLandingTime, "06:50");
    assert.equal(row.returnDriverReadyAt, "2027-02-05T07:10:00.000Z");
    assert.equal(row.specialRequirements, "Child seat");
    assert.equal(row.returnAirportCollection, true);
    assert.equal(row.returnCollectionMode, "flight_monitored");
    assert.equal(row.officeNotes, undefined);
    assert.equal(row.issuedQuote, undefined);
    assert.equal(row.quoteDraft, undefined);
    assert.equal(row.paymentLinkUrl, undefined);
    assert.equal(Array.isArray(row.paymentRows), true);
  });

  it("keeps pending and unaccepted journeys out of Family dispatch", () => {
    assert.equal(familyDispatchEligible({ status: "pending" }), false);
    assert.equal(familyDispatchEligible({ status: "awaiting_customer_confirmation" }), false);
    assert.equal(familyDispatchEligible({ status: "allocated" }), true);
    assert.equal(familyDispatchEligible({ status: "completed" }), true);
  });
});
