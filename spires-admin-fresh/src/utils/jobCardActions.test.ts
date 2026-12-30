import { jobSelectionKey, legPaymentDue, parseChargePounds, planBulkChargeDrafts, planBulkPaymentLines, resolveJobCardLeg } from "./jobCardActions";

describe("legPaymentDue", () => {
  test("uses outstanding after a paid deposit on a one way", () => {
    const due = legPaymentDue({
      actualFare: 235,
      depositRequired: true,
      depositAmount: 35,
      depositStatus: "paid",
      amountReceivedPence: 3500,
      paymentEntries: [{ kind: "deposit", amountPence: 3500, mode: "add" }],
      paymentStatus: "partial",
      paymentMethod: "cash",
    }, "outbound");
    expect(due.ok).toBe(true);
    if (due.ok) expect(due.amountPence).toBe(20000);
  });

  test("flags return legs without an agreed split", () => {
    const due = legPaymentDue({
      bookingType: "return",
      returnPickupTime: "2026-11-20T18:00:00",
      returnPickupLocation: "Heathrow",
      returnDestination: "Oxford",
      actualFare: 235,
      amountReceivedPence: 3500,
      depositRequired: true,
      depositAmount: 35,
      depositStatus: "paid",
      paymentStatus: "partial",
    }, "return");
    expect(due.ok).toBe(false);
    if (!due.ok) expect(due.reason).toMatch(/cannot be determined/i);
  });

  test("uses dueOnOutbound for the outbound share", () => {
    const due = legPaymentDue({
      bookingType: "return",
      returnPickupTime: "2026-11-20T18:00:00",
      returnPickupLocation: "Heathrow",
      returnDestination: "Oxford",
      actualFare: 235,
      amountReceivedPence: 3500,
      dueOnOutbound: 100,
      dueOnReturn: 100,
      paymentStatus: "partial",
    }, "outbound");
    expect(due.ok).toBe(true);
    if (due.ok) expect(due.amountPence).toBe(10000);
  });

  test("treats account jobs as no collection", () => {
    const due = legPaymentDue({ actualFare: 90, paymentMethod: "account", paymentStatus: "pending" }, "booking");
    expect(due.kind).toBe("account");
    expect(due.amountPence).toBe(0);
  });
});

describe("planBulkPaymentLines", () => {
  test("keeps exceptions selected as skip lines", () => {
    const lines = planBulkPaymentLines([
      {
        key: "a|return",
        booking: {
          id: "a",
          bookingNumber: "SP1",
          bookingType: "return",
          returnPickupTime: "2026-11-20T18:00:00",
          returnPickupLocation: "Heathrow",
          returnDestination: "Oxford",
          actualFare: 200,
          amountReceivedPence: 0,
          paymentStatus: "pending",
        },
        leg: "return",
      },
    ]);
    expect(lines[0].skipPayment).toBe(true);
    expect(lines[0].exception).toMatch(/cannot be determined/i);
  });
});

describe("legacy paid flags", () => {
  test("offers the booking total when paid is stored without an amount", () => {
    const due = legPaymentDue({ actualFare: 174, paymentStatus: "paid", amountReceivedPence: 0 }, "booking");
    expect(due.ok).toBe(true);
    if (due.ok) expect(due.amountPence).toBe(17400);
    const [draft] = planBulkChargeDrafts([{
      key: "a|booking",
      booking: { id: "a", bookingNumber: "SP1", hirerName: "Sweta Garg", actualFare: 174, paymentStatus: "paid", amountReceivedPence: 0, driverId: "" },
    }]);
    expect(draft.defaultAmount).toBe("174.00");
    expect(draft.outstandingPence).toBe(17400);
    expect(draft.needsFare).toBe(false);
    expect(draft.alreadyRecorded).toBe(false);
    const [line] = planBulkPaymentLines([{
      key: "a|booking",
      booking: { id: "a", bookingNumber: "SP-TEST-79", actualFare: 175, paymentStatus: "paid", amountReceivedPence: 0 },
      leg: "booking",
    }]);
    expect(line.exception).toBeNull();
    expect(line.skipPayment).toBe(false);
    expect(line.amountPence).toBe(17500);
  });

  test("leaves a recorded amount blank and asks for a figure when the fare is blank", () => {
    const [recorded, blank] = planBulkChargeDrafts([
      { key: "a|booking", booking: { id: "a", bookingNumber: "SP1", actualFare: 174, paymentStatus: "paid", amountReceivedPence: 17400 } },
      { key: "b|booking", booking: { id: "b", bookingNumber: "SP2", actualFare: 0, paymentStatus: "paid", amountReceivedPence: 0 } },
    ]);
    expect(recorded.alreadyRecorded).toBe(true);
    expect(recorded.outstandingPence).toBe(0);
    expect(recorded.defaultAmount).toBe("");
    expect(blank.needsFare).toBe(true);
    const [part] = planBulkChargeDrafts([{
      key: "c|booking",
      booking: { id: "c", bookingNumber: "SP3", actualFare: 340, paymentStatus: "partial", amountReceivedPence: 10000 },
    }]);
    expect(part.outstandingPence).toBe(24000);
    expect(blank.defaultAmount).toBe("");
    expect(parseChargePounds("174.00").ok && parseChargePounds("174.00").pence).toBe(17400);
    expect(parseChargePounds("").ok && parseChargePounds("").pence).toBe(0);
    expect(parseChargePounds("seventeen").ok).toBe(false);
  });
});

describe("selection helpers", () => {
  test("builds leg scoped keys", () => {
    expect(jobSelectionKey("abc", "return")).toBe("abc|return");
    expect(resolveJobCardLeg({ leg: "return" })).toBe("return");
    expect(resolveJobCardLeg(null)).toBe("booking");
  });
});
