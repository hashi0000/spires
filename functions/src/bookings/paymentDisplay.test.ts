import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { paymentDisplay } from "./paymentDisplay";

describe("payment display", () => {
  it("keeps the full fare outstanding when a deposit is required and unpaid", () => {
    const view = paymentDisplay({
      actualFare: 180,
      depositRequired: true,
      depositAmount: 45,
      amountReceivedPence: 0,
      status: "awaiting_deposit",
    });
    assert.equal(view.totalOutstandingPence, 18000);
    assert.equal(view.amountCurrentlyDuePence, 4500);
    assert.equal(view.balanceAfterDepositPence, 13500);
    assert.equal(view.fullyPaid, false);
  });

  it("does not call a booking fully paid when no fare is recorded", () => {
    const view = paymentDisplay({ status: "pending", source: "website", guestRequest: true, paymentStatus: "paid" });
    assert.equal(view.fareRecorded, false);
    assert.equal(view.fareLabel, "Awaiting Quotation");
    assert.equal(view.fullyPaid, false);
    assert.equal(view.paymentLabel, "Awaiting Quotation");
  });

  it("uses Fare Not Set when a confirmed job has no fare", () => {
    const view = paymentDisplay({ status: "confirmed", source: "family", paymentStatus: "paid" });
    assert.equal(view.fareLabel, "Fare Not Set");
    assert.equal(view.fullyPaid, false);
  });

  it("records a paid deposit without reducing the outstanding balance twice", () => {
    const view = paymentDisplay({
      actualFare: 180,
      depositRequired: true,
      depositAmount: 45,
      depositStatus: "paid",
      amountReceivedPence: 4500,
    });
    assert.equal(view.depositReceivedPence, 4500);
    assert.equal(view.amountPaidPence, 4500);
    assert.equal(view.totalOutstandingPence, 13500);
    assert.equal(view.amountCurrentlyDuePence, 13500);
    assert.equal(view.balanceAfterDepositPence, 13500);
  });

  it("treats a waived deposit as no deposit due", () => {
    const view = paymentDisplay({
      actualFare: 120,
      depositRequired: false,
      depositWaived: true,
      depositStatus: "waived",
      amountReceivedPence: 0,
    });
    assert.equal(view.depositRequiredPence, 0);
    assert.equal(view.totalOutstandingPence, 12000);
    assert.equal(view.amountCurrentlyDuePence, 12000);
  });

  it("marks a full advance payment as fully paid only when the fare is covered", () => {
    const view = paymentDisplay({
      actualFare: 200,
      paymentRequirement: "advance",
      amountReceivedPence: 20000,
    });
    assert.equal(view.fullyPaid, true);
    assert.equal(view.totalOutstandingPence, 0);
    assert.equal(view.paymentLabel, "Fully paid");
  });

  it("keeps a return journey outstanding until the full fare is received", () => {
    const view = paymentDisplay({
      actualFare: 320,
      bookingType: "return",
      returnTrip: true,
      depositRequired: true,
      depositAmount: 60,
      amountReceivedPence: 6000,
      depositStatus: "paid",
    });
    assert.equal(view.totalOutstandingPence, 26000);
    assert.equal(view.amountCurrentlyDuePence, 26000);
    assert.equal(view.fullyPaid, false);
  });
});
