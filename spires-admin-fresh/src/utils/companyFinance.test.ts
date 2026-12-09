import { bookingMoney } from "./bookingMoney";
import {
  KNOWN_COMPANY_RECORDS,
  breakEvenPercent,
  commissionOnFare,
  expenseAffectsTotals,
  journeyLines,
  maskNationalInsurance,
  receiptForBooking,
  settlementLocked,
  settlementStatusAfterPayment,
  summariseReceipts,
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
    expect(lines[0].cashCollectedPence).toBe(0);
    expect(lines[0].unclassifiedPence).toBe(10000);
  });

  it("keeps a completed job with no driver visible as unassigned", () => {
    const lines = journeyLines([{ ...completed, driverId: "" }]);
    expect(lines).toHaveLength(1);
    expect(lines[0].driverId).toBe("");
    expect(lines[0].farePence).toBe(10000);
  });

  it("gives the whole fare to the only driver when the return driver is the same person", () => {
    const lines = journeyLines([{ ...completed, returnDriverId: "d1", bookingType: "return" }]);
    expect(lines).toHaveLength(1);
    expect(lines[0].driverId).toBe("d1");
    expect(lines[0].farePence).toBe(10000);
  });

  it("puts the whole fare on the return driver when the first journey has no driver", () => {
    const lines = journeyLines([{ ...completed, driverId: "", returnDriverId: "d2", bookingType: "return" }]);
    expect(lines.map((line) => [line.driverId, line.farePence])).toEqual([["", null], ["d2", 10000]]);
  });

  it("does not double count when two drivers have no leg fare", () => {
    const lines = journeyLines([{ ...completed, returnDriverId: "d2", bookingType: "return", paymentMethod: "card" }]);
    expect(lines.map((line) => line.farePence)).toEqual([null, null]);
    expect(lines.reduce((sum, line) => sum + line.unclassifiedPence, 0)).toBe(10000);
    expect(lines.reduce((sum, line) => sum + line.spiresCollectedPence, 0)).toBe(0);
  });

  it("leaves a recorded payment unclassified until someone records who holds it", () => {
    const receipt = receiptForBooking({ ...completed, status: "confirmed", paymentMethod: "cash", amountReceivedPence: 25000 });
    expect(receipt.receivedPence).toBe(25000);
    expect(receipt.driverPence).toBe(0);
    expect(receipt.spiresPence).toBe(0);
    expect(receipt.unclassifiedPence).toBe(25000);
    const totals = summariseReceipts([receipt]);
    expect(totals.receivedPence).toBe(totals.driverPence + totals.spiresPence + totals.unclassifiedPence);
  });

  it("uses an explicit holder and keeps a split payment in one receipt", () => {
    const receipt = receiptForBooking({
      ...completed,
      amountReceivedPence: 10000,
      paymentEntries: [
        { amountPence: 4000, collectedBy: "driver", method: "cash" },
        { amountPence: 6000, collectedBy: "spires", method: "bank transfer" },
      ],
    });
    expect(receipt.driverPence).toBe(4000);
    expect(receipt.spiresPence).toBe(6000);
    expect(receipt.unclassifiedPence).toBe(0);
  });

  it("keeps an unpaid booking and a deposit without inventing a second receipt", () => {
    const unpaid = receiptForBooking({ ...completed, amountReceivedPence: 0, paymentMethod: "cash" });
    expect(unpaid.receivedPence).toBe(0);
    expect(unpaid.outstandingPence).toBe(10000);
    const deposit = receiptForBooking({
      ...completed,
      actualFare: 100,
      depositRequired: true,
      depositAmount: 20,
      depositStatus: "paid",
      amountReceivedPence: 2000,
      paymentEntries: [{ kind: "deposit", amountPence: 2000, clientRequestId: "deposit-b1" }],
    });
    expect(deposit.receivedPence).toBe(2000);
    expect(deposit.outstandingPence).toBe(8000);
  });

  it("does not treat a Shift4 bank settlement as extra revenue", () => {
    const linked = receiptForBooking({
      ...completed,
      amountReceivedPence: 30000,
      paymentMethod: "shift4",
      paymentEntries: [
        { clientRequestId: "card-1", amountPence: 15000, collectedBy: "spires", method: "shift4" },
        { clientRequestId: "bank-1", kind: "bank_settlement", amountPence: 15000, settlesEntryId: "card-1" },
      ],
    });
    expect(linked.receivedPence).toBe(15000);
    expect(linked.spiresPence).toBe(15000);
    expect(linked.unmatchedSettlementPence).toBe(0);
    const unmatched = receiptForBooking({
      ...completed,
      amountReceivedPence: 0,
      paymentEntries: [{ kind: "bank_settlement", amountPence: 15000 }],
    });
    expect(unmatched.receivedPence).toBe(0);
    expect(unmatched.unmatchedSettlementPence).toBe(15000);
  });

  it("records a refund and a processing fee without adding them to the receipt", () => {
    const receipt = receiptForBooking({
      ...completed,
      amountReceivedPence: 10000,
      amountRefundedPence: 2000,
      collectedBy: "driver",
      jobCosts: { paymentFeesPence: 150 },
      paymentEntries: [{ kind: "processing_fee", amountPence: 50 }],
    });
    expect(receipt.receivedPence).toBe(10000);
    expect(receipt.driverPence).toBe(10000);
    expect(receipt.refundPence).toBe(2000);
    expect(receipt.feePence).toBe(200);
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
    expect(settlementStatusAfterPayment(-3000, 1000)).toBe("partially_paid");
    expect(settlementStatusAfterPayment(-3000, 3000)).toBe("paid");
  });
});
