import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cancellationPatch,
  confirmationEmailAllowed,
  hasAuthorisedConfirmation,
  operationalJourneyStatus,
} from "./journeyStatus";

describe("operational journey status", () => {
  it("keeps a cancelled booking cancelled when older fields still say allocated", () => {
    assert.equal(operationalJourneyStatus({
      status: "cancelled",
      adminStatus: "allocated",
      customerStatus: "awaiting_customer_confirmation",
      outboundStatus: "allocated",
    }), "cancelled");
  });

  it("treats a finished one-way leg as completed when the overall status was left allocated", () => {
    assert.equal(operationalJourneyStatus({
      status: "allocated",
      adminStatus: "allocated",
      customerStatus: "allocated",
      outboundStatus: "completed",
      bookingType: "one_way",
    }), "completed");
  });

  it("does not treat payment as the journey status", () => {
    assert.equal(operationalJourneyStatus({
      status: "allocated",
      paymentStatus: "paid",
      outboundStatus: "allocated",
    }), "allocated");
  });

  it("does not allow a confirmation email for a website quote that was never accepted", () => {
    const booking = {
      status: "allocated",
      source: "website",
      guestRequest: true,
      quoteIssuedVersion: 1,
      quoteAcceptedVersion: 0,
    };
    assert.equal(hasAuthorisedConfirmation(booking), false);
    assert.equal(confirmationEmailAllowed(booking), false);
  });

  it("does not treat terms acceptance or a vehicle upgrade as quotation acceptance", () => {
    assert.equal(hasAuthorisedConfirmation({
      status: "awaiting_customer_confirmation",
      source: "website",
      guestRequest: true,
      quoteIssuedVersion: 1,
      quoteAcceptedVersion: 0,
    }), false);
  });

  it("clears the active driver on cancellation and keeps the previous driver for audit", () => {
    const patch = cancellationPatch({
      status: "allocated",
      driverId: "driver-1",
      vehicleId: "vehicle-1",
      outboundStatus: "allocated",
      bookingType: "one_way",
    });
    assert.equal(patch.status, "cancelled");
    assert.equal(patch.adminStatus, "cancelled");
    assert.equal(patch.customerStatus, "cancelled");
    assert.equal(patch.driverId, "");
    assert.equal(patch.vehicleId, "");
    assert.equal(patch.previousDriverId, "driver-1");
    assert.equal(patch.previousVehicleId, "vehicle-1");
    assert.equal(patch.outboundStatus, "cancelled");
  });
});
