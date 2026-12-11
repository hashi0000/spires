import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PAYMENT_REQUIRED_MESSAGE, resolveRetailPayment, savedAccountBilling } from "./paymentMethod";

describe("retail payment method", () => {
  it("rejects the empty placeholder and unknown values", () => {
    assert.deepEqual(resolveRetailPayment(""), { ok: false, error: PAYMENT_REQUIRED_MESSAGE });
    assert.deepEqual(resolveRetailPayment("Please choose"), { ok: false, error: PAYMENT_REQUIRED_MESSAGE });
    assert.deepEqual(resolveRetailPayment("bitcoin"), { ok: false, error: PAYMENT_REQUIRED_MESSAGE });
  });

  it("accepts a chosen retail method", () => {
    assert.deepEqual(resolveRetailPayment("Cash"), { ok: true, paymentMethod: "cash" });
    assert.deepEqual(resolveRetailPayment("bank_transfer"), { ok: true, paymentMethod: "bank transfer" });
    assert.deepEqual(resolveRetailPayment("undecided"), { ok: true, paymentMethod: "undecided" });
  });

  it("uses the saved billing arrangement for UKG and EduGuard", () => {
    assert.equal(savedAccountBilling({ accountName: "UKG", billingArrangement: "Monthly invoice" }), "Monthly invoice");
    assert.equal(savedAccountBilling({ company: "EduGuard" }), "account");
    assert.equal(savedAccountBilling({ name: "Alex Stone", billingArrangement: "Monthly invoice" }), null);
  });
});
