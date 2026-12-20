import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dispatchBlockReason, dispatchWarnings } from "./dispatchGuard";

describe("dispatch guards", () => {
  it("leaves existing confirmed bookings dispatchable even without a telephone number", () => {
    assert.equal(dispatchBlockReason({ status: "confirmed", guestRequest: true, source: "website" }), "");
    assert.equal(dispatchBlockReason({ status: "allocated", adminStatus: "allocated" }), "");
  });

  it("blocks disputed bookings, unverified acceptance, and unpaid deposits", () => {
    assert.match(dispatchBlockReason({ status: "disputed" }), /disputed/);
    assert.match(
      dispatchBlockReason({
        status: "awaiting_customer_confirmation",
        quoteIssuedVersion: 2,
        quoteAcceptedVersion: 0,
      }),
      /not verified/
    );
    assert.match(
      dispatchBlockReason({
        status: "awaiting_deposit",
        quoteIssuedVersion: 1,
        quoteAcceptedVersion: 1,
        paymentRequirement: "advance",
        amountRequestedPence: 1250,
        amountReceivedPence: 0,
      }),
      /deposit/
    );
  });

  it("allows an authorised override with a recorded reason", () => {
    assert.equal(
      dispatchBlockReason({
        status: "awaiting_customer_confirmation",
        quoteIssuedVersion: 1,
        quoteAcceptedVersion: 0,
        dispatchOverrideReason: "Office reviewed the booking",
      }),
      ""
    );
  });

  it("does not let a generic override bypass a dispute", () => {
    assert.match(
      dispatchBlockReason({ status: "disputed", dispatchOverrideReason: "Office reviewed the dispute" }),
      /disputed/
    );
  });

  it("blocks allocation when the booking is cancelled even if an older field still says allocated", () => {
    assert.match(
      dispatchBlockReason({ status: "cancelled", adminStatus: "allocated" }),
      /cancelled/
    );
  });

  it("warns when a telephone number is missing", () => {
    assert.ok(dispatchWarnings({ status: "pending", guestRequest: true }).some((line) => /telephone/i.test(line)));
  });
});
