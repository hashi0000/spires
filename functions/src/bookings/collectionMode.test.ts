import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectionMode, flightMonitoredLeg } from "./collectionMode";

const ben = {
  bookingType: "return",
  openReturn: true,
  returnDate: "2027-02-05",
  returnArrivalDate: "2027-02-05",
  returnPickupTime: "",
  returnFlightNumber: "CX255",
  returnLandingTime: "06:50",
  returnAirportCollection: true,
  returnCollectionArrangement: "flight_monitored",
  pickupTime: "2027-01-26T13:00:00.000Z",
};

describe("collection mode", () => {
  it("treats Ben's stored return as flight-monitored even when openReturn is true", () => {
    assert.equal(flightMonitoredLeg(ben, "return"), true);
    assert.equal(collectionMode(ben, "return"), "flight_monitored");
    assert.equal(collectionMode(ben, "outbound"), "fixed_time");
  });

  it("keeps a genuine flexible return flexible", () => {
    assert.equal(collectionMode({
      bookingType: "return",
      openReturn: true,
      returnDate: "2027-01-12",
      returnPickupTime: "",
    }, "return"), "flexible");
  });

  it("keeps a fixed-time airport collection fixed", () => {
    assert.equal(collectionMode({
      airportCollection: true,
      collectionArrangement: "fixed_time",
      pickupTime: "2026-12-25T08:00:00.000Z",
    }, "outbound"), "fixed_time");
  });
});
