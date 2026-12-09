import * as assert from "assert";
import { describe, it } from "node:test";
import { jobPosition, lineKey, payablePence, rowsForLeg } from "./staffEarnings";

describe("staff earnings", () => {
  it("keeps a deposit as retained income when the driver has already collected their earnings", () => {
    const result = jobPosition({
      farePence: 18000,
      spiresReceivedPence: 3000,
      staff: [{ staffId: "ada", role: "driver", mode: "fixed", amountPence: 15000, collectedPence: 15000 }],
    });
    assert.equal(result.retainedPence, 3000);
    assert.equal(result.outstandingStaffPence, 0);
    assert.equal(result.owedBackPence, 0);
  });

  it("owes the driver and the passenger assistant when Spires holds the fare", () => {
    const result = jobPosition({
      farePence: 18000,
      spiresReceivedPence: 18000,
      staff: [
        { staffId: "ada", role: "driver", mode: "fixed", amountPence: 14000 },
        { staffId: "sam", role: "pa", mode: "fixed", amountPence: 2000 },
      ],
    });
    assert.equal(result.retainedPence, 2000);
    assert.equal(result.outstandingStaffPence, 16000);
  });

  it("records money the driver has to return", () => {
    const result = jobPosition({
      farePence: 18000,
      staff: [{ staffId: "ada", role: "driver", mode: "fixed", amountPence: 15000, collectedPence: 18000 }],
    });
    assert.equal(result.owedBackPence, 3000);
    assert.equal(result.outstandingStaffPence, 0);
    assert.equal(result.retainedPence, 3000);
  });

  it("does not treat a month-end decision as zero", () => {
    const result = jobPosition({ farePence: 18000, staff: [{ staffId: "ada", role: "driver", mode: "month_end" }] });
    assert.equal(result.pending, true);
    assert.equal(result.staffEarningsPence, null);
    assert.equal(result.retainedPence, null);
  });

  it("counts one customer fare when two legs have their own earnings", () => {
    const result = jobPosition({
      farePence: 10000,
      staff: [
        { staffId: "ada", role: "driver", leg: "outbound", mode: "percent", percent: 70 },
        { staffId: "ben", role: "driver", leg: "return", mode: "percent", percent: 10 },
      ],
    });
    assert.equal(result.farePence, 10000);
    assert.equal(result.staffEarningsPence, 8000);
  });

  it("attaches a whole-booking amount to one leg only", () => {
    const rows = [{ staffId: "ada", role: "driver" as const, leg: "booking", mode: "fixed" as const, amountPence: 4000 }];
    assert.equal(rowsForLeg(rows, "ada", "outbound", ["outbound", "return"]).length, 1);
    assert.equal(rowsForLeg(rows, "ada", "return", ["outbound", "return"]).length, 0);
    assert.equal(lineKey("job", "ada", "outbound"), "job:ada:outbound");
    assert.equal(payablePence(15000, -3000), 12000);
  });
});
