import { jobPosition } from "./staffEarnings";

describe("staff earnings", () => {
  it("keeps a Spires deposit as retained income when the driver collects their earnings", () => {
    const result = jobPosition({
      farePence: 18000,
      spiresReceivedPence: 3000,
      staff: [{ staffId: "ada", role: "driver", mode: "fixed", amountPence: 15000, collectedPence: 15000 }],
    });
    expect(result.retainedPence).toBe(3000);
    expect(result.outstandingStaffPence).toBe(0);
    expect(result.owedBackPence).toBe(0);
    expect(result.pending).toBe(false);
  });

  it("owes both the driver and the PA when Spires holds the fare", () => {
    const result = jobPosition({
      farePence: 18000,
      spiresReceivedPence: 18000,
      staff: [
        { staffId: "ada", role: "driver", mode: "fixed", amountPence: 14000, collectedPence: 0 },
        { staffId: "sam", role: "pa", mode: "fixed", amountPence: 2000, collectedPence: 0 },
      ],
    });
    expect(result.retainedPence).toBe(2000);
    expect(result.outstandingStaffPence).toBe(16000);
    expect(result.farePence).toBe(18000);
  });

  it("records the amount a driver must return after collecting the whole fare", () => {
    const result = jobPosition({
      farePence: 18000,
      spiresReceivedPence: 0,
      staff: [{ staffId: "ada", role: "driver", mode: "fixed", amountPence: 15000, collectedPence: 18000 }],
    });
    expect(result.retainedPence).toBe(3000);
    expect(result.owedBackPence).toBe(3000);
    expect(result.outstandingStaffPence).toBe(0);
  });

  it("leaves an undecided earning pending rather than zero", () => {
    const result = jobPosition({
      farePence: 18000,
      staff: [{ staffId: "ada", role: "driver", mode: "month_end" }],
    });
    expect(result.pending).toBe(true);
    expect(result.staffEarningsPence).toBeNull();
    expect(result.retainedPence).toBeNull();
    expect(result.lines[0].earningsPence).toBeNull();
  });

  it("counts the customer fare once when two people are on the job", () => {
    const result = jobPosition({
      farePence: 10000,
      staff: [
        { staffId: "ada", role: "driver", leg: "outbound", mode: "percent", percent: 70 },
        { staffId: "ben", role: "driver", leg: "return", mode: "percent", percent: 10 },
      ],
    });
    expect(result.farePence).toBe(10000);
    expect(result.staffEarningsPence).toBe(8000);
    expect(result.retainedPence).toBe(2000);
  });
});
