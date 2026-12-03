import { bookingMoney } from "./bookingMoney";
import {
  KNOWN_COMPANY_RECORDS,
  breakEvenPercent,
  commissionOnFare,
  expenseAffectsTotals,
  journeyLines,
  maskNationalInsurance,
  settlementLocked,
  settlementStatusAfterPayment,
  sumExpenses,
} from "./companyFinance";

describe("company finance", () => {
  const completed = {
    id: "b1",
    bookingNumber: "SP1",
    status: "completed",
    driverId: "d1",
    actualFare: 100,
    amountReceivedPence: 10000,
    paymentMethod: "cash",
    pickupTime: "2026-11-22T10:00:00.000Z",
    hirerName: "School",
  };

  it("counts a completed fare once for one driver", () => {
    const lines = journeyLines([completed, { ...completed, id: "b2", status: "pending" }]);
    expect(lines).toHaveLength(1);
    expect(lines[0].farePence).toBe(bookingMoney(completed).totalPence);
    expect(lines[0].cashCollectedPence).toBe(10000);
    expect(lines[0].spiresCollectedPence).toBe(0);
  });

  it("does not double count when two drivers have no leg fare", () => {
    const lines = journeyLines([{ ...completed, returnDriverId: "d2", bookingType: "return", paymentMethod: "card" }]);
    expect(lines.map((line) => line.farePence)).toEqual([null, null]);
    expect(lines.reduce((sum, line) => sum + line.spiresCollectedPence, 0)).toBe(10000);
  });

  it("uses an explicit return fare without adding the full fare twice", () => {
    const lines = journeyLines([{ ...completed, dueOnOutbound: 60, dueOnReturn: 40, returnDriverId: "d2", bookingType: "return" }]);
    expect(lines.reduce((sum, line) => sum + (line.farePence || 0), 0)).toBe(10000);
  });

  it("leaves commission unset until a rate is chosen", () => {
    expect(commissionOnFare(10000, "unset", 20, 0)).toBeNull();
    expect(commissionOnFare(10000, "percent", 25, 0)).toBe(2500);
    expect(commissionOnFare(10000, "fixed", 0, 3000)).toBe(3000);
  });

  it("calculates break-even commission from costs and revenue", () => {
    expect(breakEvenPercent(2500, 10000)).toBe(25);
    expect(breakEvenPercent(100, 0)).toBeNull();
  });

  it("keeps driver payments and incomplete amounts out of operating totals", () => {
    expect(sumExpenses(KNOWN_COMPANY_RECORDS, "2026-11-01", "2026-11-30")).toBe(61664);
    expect(expenseAffectsTotals(KNOWN_COMPANY_RECORDS[0])).toBe(false);
    expect(expenseAffectsTotals(KNOWN_COMPANY_RECORDS[2])).toBe(false);
    expect(expenseAffectsTotals(KNOWN_COMPANY_RECORDS[3])).toBe(false);
  });

  it("masks a National Insurance number and locks an approved settlement", () => {
    expect(maskNationalInsurance("QQ123456C")).toBe("••• •• •• 6C");
    expect(settlementLocked("draft")).toBe(false);
    expect(settlementLocked("approved")).toBe(true);
    expect(settlementStatusAfterPayment(5000, 2000)).toBe("partially_paid");
    expect(settlementStatusAfterPayment(5000, 5000)).toBe("paid");
  });
});
