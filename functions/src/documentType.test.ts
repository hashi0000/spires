import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveCustomerDocument } from "./documentType";

describe("customer document resolver", () => {
  it("titles an unpriced request as a quote request", () => {
    const resolved = resolveCustomerDocument({ status: "pending", source: "customer_app", guestRequest: true });
    assert.equal(resolved.title, "Quote Request");
    assert.equal(resolved.filenamePrefix, "Quote_Request");
    assert.equal(resolved.confirmed, false);
    assert.equal(resolved.showReviewInvite, false);
  });

  it("titles an issued quotation as a quote", () => {
    const resolved = resolveCustomerDocument({
      status: "awaiting_customer_confirmation",
      source: "website",
      quoteIssuedVersion: 1,
      actualFare: 105,
    });
    assert.equal(resolved.title, "Quote");
    assert.match(resolved.subject, /Quote/);
    assert.doesNotMatch(resolved.subject, /Booking Confirmation/);
  });

  it("does not confirm a quote that still needs payment", () => {
    const resolved = resolveCustomerDocument({
      status: "awaiting_deposit",
      quoteIssuedVersion: 1,
      quoteAcceptedVersion: 1,
      quoteAcceptanceSubstatus: "awaiting_payment",
      actualFare: 212,
    });
    assert.equal(resolved.title, "Quote accepted. Payment required");
    assert.equal(resolved.confirmed, false);
  });

  it("keeps a genuinely confirmed journey as a booking confirmation", () => {
    const resolved = resolveCustomerDocument({
      status: "confirmed",
      source: "admin",
      actualFare: 87,
      paymentStatus: "pending",
    });
    assert.equal(resolved.title, "Booking Confirmation");
    assert.equal(resolved.confirmed, true);
    assert.equal(resolved.showReviewInvite, false);
  });

  it("preserves receipts and payment requests", () => {
    assert.equal(resolveCustomerDocument({ status: "confirmed", paymentStatus: "paid", actualFare: 87 }).title, "Payment Receipt");
    assert.equal(resolveCustomerDocument({ status: "completed", paymentStatus: "pending", actualFare: 87 }).title, "Payment Request");
  });

  it("does not present cancelled, rejected or disputed journeys as confirmed", () => {
    assert.equal(resolveCustomerDocument({ status: "cancelled", actualFare: 87 }).confirmed, false);
    assert.equal(resolveCustomerDocument({ status: "quote_rejected", quoteIssuedVersion: 1 }).title, "Quote declined");
    assert.equal(resolveCustomerDocument({ status: "disputed", actualFare: 87 }).title, "Disputed journey");
  });

  it("honours an explicit confirmation on a paid confirmed journey", () => {
    const resolved = resolveCustomerDocument(
      { status: "confirmed", paymentStatus: "paid", actualFare: 87, source: "admin" },
      "booking_confirmation"
    );
    assert.equal(resolved.type, "booking_confirmation");
    assert.equal(resolved.confirmed, true);
    assert.match(resolved.subject, /Booking Confirmation/);
    assert.equal(resolved.filenamePrefix, "Booking_Confirmation");
  });

  it("honours an explicit payment request on a confirmed unpaid journey", () => {
    const resolved = resolveCustomerDocument(
      { status: "confirmed", paymentStatus: "pending", actualFare: 87, source: "admin" },
      "payment_request"
    );
    assert.equal(resolved.type, "payment_request");
    assert.equal(resolved.confirmed, false);
  });

  it("does not require payment after customer acceptance without an awaiting payment substatus", () => {
    const resolved = resolveCustomerDocument({
      status: "customer_accepted",
      quoteIssuedVersion: 1,
      quoteAcceptedVersion: 1,
      actualFare: 120,
    });
    assert.equal(resolved.type, "quote_accepted");
  });

  it("keeps a confirmed account journey as a confirmation when no fare is recorded", () => {
    const resolved = resolveCustomerDocument({
      status: "confirmed",
      source: "admin",
      paymentMethod: "account",
      paymentStatus: "pending",
    });
    assert.equal(resolved.type, "booking_confirmation");
    assert.equal(resolved.confirmed, true);
  });

  it("does not treat payment alone as confirmation of a pending journey", () => {
    const resolved = resolveCustomerDocument({
      status: "pending",
      paymentStatus: "paid",
      source: "customer_app",
      guestRequest: true,
    });
    assert.equal(resolved.type, "quote_request");
    assert.equal(resolved.confirmed, false);
  });

  it("preserves an explicit receipt for a cancelled paid journey", () => {
    const resolved = resolveCustomerDocument(
      { status: "cancelled", paymentStatus: "paid", actualFare: 87 },
      "payment_receipt"
    );
    assert.equal(resolved.type, "payment_receipt");
    assert.match(resolved.subject, /Payment Receipt/);
  });

  it("sends a confirmation document for the confirmation email queue even when paid", () => {
    const resolved = resolveCustomerDocument(
      { status: "confirmed", paymentStatus: "paid", actualFare: 87, source: "admin" },
      "confirmation"
    );
    assert.equal(resolved.type, "booking_confirmation");
    assert.equal(resolved.showReviewInvite, false);
  });

  it("invites a review only after the journey is completed", () => {
    assert.equal(
      resolveCustomerDocument({ status: "confirmed", actualFare: 87, paymentStatus: "pending" }).showReviewInvite,
      false
    );
    assert.equal(
      resolveCustomerDocument({ status: "completed", actualFare: 87, paymentStatus: "paid" }).showReviewInvite,
      true
    );
  });
});
