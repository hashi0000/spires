import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { freshCorrectionReason } from "./correctionGuard";

describe("completion correction reason", () => {
  it("accepts only a newly written reason", () => {
    assert.equal(freshCorrectionReason({}, { completionCorrectionReason: "Office corrected a mistaken completion" }), true);
    assert.equal(freshCorrectionReason(
      { completionCorrectionReason: "Office corrected a mistaken completion" },
      { completionCorrectionReason: "Office corrected a mistaken completion" },
    ), false);
    assert.equal(freshCorrectionReason({}, { completionCorrectionReason: "no" }), false);
  });
});
