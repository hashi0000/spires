import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CUSTOMER_PAYMENT_REQUIRED_MESSAGE, normaliseCustomerPaymentMethod } from "./customerPaymentMethod";

describe("customer payment method", () => {
  it("requires an explicit choice", () => {
    assert.equal(normaliseCustomerPaymentMethod("").ok, false);
    assert.equal(normaliseCustomerPaymentMethod(undefined).ok, false);
    assert.equal(normaliseCustomerPaymentMethod(" ").ok, false);
    const empty = normaliseCustomerPaymentMethod("");
    assert.equal(empty.ok, false);
    if (!empty.ok) assert.equal(empty.error, CUSTOMER_PAYMENT_REQUIRED_MESSAGE);
  });

  it("accepts the existing customer options", () => {
    for (const method of ["cash", "card", "bank transfer", "undecided", "Cash", "Bank Transfer"]) {
      const result = normaliseCustomerPaymentMethod(method);
      assert.equal(result.ok, true);
      if (result.ok) assert.equal(result.method, method.trim().toLowerCase());
    }
  });

  it("rejects unknown values instead of inventing undecided", () => {
    assert.equal(normaliseCustomerPaymentMethod("paypal").ok, false);
    assert.equal(normaliseCustomerPaymentMethod("account").ok, false);
  });
});
