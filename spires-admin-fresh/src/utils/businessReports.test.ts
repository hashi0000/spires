import { buildBusinessReport, previousPeriod, reportRange } from "./businessReports";
import type { Booking } from "../types/types";
import type { GeneratedGeneralInvoice } from "./generalInvoiceTypes";

function booking(partial: Record<string, unknown>): Booking {
  return {
    id: "b1",
    bookingNumber: "B1",
    hirerName: "Ada",
    hirerAddress: "",
    hirerPhone: "",
    bookingMethod: "telephone",
    pickupTime: "2026-11-10T10:00:00Z",
    pickupLocation: "Oxford",
    destination: "Heathrow Airport",
    status: "completed",
    actualFare: 100,
    paymentStatus: "partial",
    amountReceivedPence: 0,
    paymentEntries: [],
    ...partial,
  } as Booking;
}

function invoice(partial: Partial<GeneratedGeneralInvoice>): GeneratedGeneralInvoice {
  return {
    id: "inv1",
    invoiceNumber: "ST-INV-2026-11-001",
    invoiceDate: "2026-11-12",
    dueDate: "2026-11-20",
    paymentTerms: "custom",
    customer: { name: "College", address: "", email: "", phone: "" },
    bookingNumber: "B1",
    travelDate: "2026-11-10",
    pickup: "Oxford",
    destination: "Heathrow",
    lines: [{ description: "Jobs", quantity: 1, unitPrice: 180, vatRatePercent: 0 }],
    notes: "",
    createdAt: "2026-11-12T00:00:00Z",
    ...partial,
  };
}

const range = { from: "2026-11-01", to: "2026-11-30" };

test("deposit and balance are counted once, on their own payment dates", () => {
  const report = buildBusinessReport({
    from: "2026-11-01",
    to: "2026-11-30",
    bookings: [booking({
      actualFare: 235,
      depositRequired: true,
      depositAmount: 35,
      depositStatus: "paid",
      amountReceivedPence: 23500,
      paymentStatus: "paid",
      paymentEntries: [
        { clientRequestId: "deposit-b1", kind: "deposit", amountPence: 3500, paidOn: "2026-11-02" },
        { clientRequestId: "balance-b1", kind: "balance", amountPence: 20000, paidOn: "2026-11-20" },
      ],
    })],
  });
  expect(report.paymentsReceivedPence).toBe(23500);
  expect(report.revenuePence).toBe(23500);
  expect(report.review).toHaveLength(0);
  const early = buildBusinessReport({
    from: "2026-11-01",
    to: "2026-11-02",
    bookings: [booking({
      actualFare: 235,
      depositRequired: true,
      depositAmount: 35,
      depositStatus: "paid",
      amountReceivedPence: 23500,
      paymentStatus: "paid",
      paymentEntries: [
        { clientRequestId: "deposit-b1", kind: "deposit", amountPence: 3500, paidOn: "2026-11-02" },
        { clientRequestId: "balance-b1", kind: "balance", amountPence: 20000, paidOn: "2026-11-20" },
      ],
    })],
  });
  expect(early.paymentsReceivedPence).toBe(3500);
  expect(early.revenuePence).toBe(0);
});

test("a refund reduces the later period and stays visible", () => {
  const row = booking({
    actualFare: 80,
    amountReceivedPence: 6000,
    paymentStatus: "partial",
    paymentEntries: [
      { clientRequestId: "pay", kind: "balance", amountPence: 8000, paidOn: "2026-11-03" },
      { clientRequestId: "refund", kind: "refund", amountPence: 2000, paidOn: "2026-11-18" },
    ],
  });
  const report = buildBusinessReport({ ...range, bookings: [row] });
  expect(report.paymentsReceivedPence).toBe(8000);
  expect(report.refundsPence).toBe(2000);
  const after = buildBusinessReport({ from: "2026-11-15", to: "2026-11-30", bookings: [row] });
  expect(after.paymentsReceivedPence).toBe(0);
  expect(after.refundsPence).toBe(2000);
});

test("a split return is recognised on each leg date and a combined fare is counted once", () => {
  const split = booking({
    id: "split",
    bookingNumber: "SPLIT",
    bookingType: "return",
    returnTrip: true,
    returnPickupTime: "2026-12-05T15:00:00Z",
    dueOnOutbound: 60,
    dueOnReturn: 40,
    actualFare: 100,
    outboundStatus: "completed",
    returnStatus: "completed",
    status: "completed",
  });
  const november = buildBusinessReport({ from: "2026-11-01", to: "2026-11-30", bookings: [split] });
  const december = buildBusinessReport({ from: "2026-12-01", to: "2026-12-31", bookings: [split] });
  expect(november.revenuePence).toBe(6000);
  expect(december.revenuePence).toBe(4000);

  const combined = booking({
    id: "combined",
    bookingNumber: "COMBINED",
    bookingType: "return",
    returnTrip: true,
    returnPickupTime: "2026-12-05T15:00:00Z",
    actualFare: 100,
    outboundStatus: "completed",
    returnStatus: "completed",
    status: "completed",
  });
  const combinedNovember = buildBusinessReport({ from: "2026-11-01", to: "2026-11-30", bookings: [combined] });
  const combinedDecember = buildBusinessReport({ from: "2026-12-01", to: "2026-12-31", bookings: [combined] });
  expect(combinedNovember.revenuePence).toBe(10000);
  expect(combinedDecember.revenuePence).toBe(0);
});

test("an account invoice is not added on top of its bookings, and a partial payment stays outstanding", () => {
  const first = booking({
    id: "job-a",
    bookingNumber: "A",
    paymentMethod: "account",
    billingAccountName: "College",
    actualFare: 100,
    amountReceivedPence: 5000,
    paymentStatus: "partial",
    paymentEntries: [{ clientRequestId: "part", kind: "part", amountPence: 5000, paidOn: "2026-11-15" }],
  });
  const second = booking({
    id: "job-b",
    bookingNumber: "B",
    paymentMethod: "account",
    billingAccountName: "College",
    pickupTime: "2026-11-11T10:00:00Z",
    actualFare: 80,
    amountReceivedPence: 0,
    paymentStatus: "pending",
  });
  const report = buildBusinessReport({
    ...range,
    now: new Date("2026-11-30T12:00:00Z"),
    bookings: [first, second],
    invoices: [invoice({ bookingIds: ["job-a", "job-b"], dueDate: "2026-11-20" })],
  });
  expect(report.revenuePence).toBe(18000);
  expect(report.paymentsReceivedPence).toBe(5000);
  expect(report.outstandingAccountPence).toBe(13000);
  expect(report.accounts[0].invoicedPence).toBe(18000);
  expect(report.accounts[0].uninvoicedPence).toBe(0);
  expect(report.accounts[0].overduePence).toBe(13000);
});

test("a paid booking with no payment date is reviewed and left out of the payment total", () => {
  const report = buildBusinessReport({
    ...range,
    bookings: [booking({ paymentStatus: "paid", amountReceivedPence: 10000, paymentEntries: [] })],
  });
  expect(report.paymentsReceivedPence).toBe(0);
  expect(report.review.some((row) => row.label === "Paid without a payment date")).toBe(true);
  expect(report.revenuePence).toBe(10000);
});

test("an allocated fuel cost is not counted twice, and an estimate stays separate", () => {
  const report = buildBusinessReport({
    ...range,
    bookings: [booking({ actualFare: 50, jobCosts: { driverPaymentPence: 2000, fuelPence: null, parkingPence: null, airportChargesPence: null, paymentFeesPence: null } })],
    expenses: [
      { id: "fuel", date: "2026-11-10", category: "fuel", amountPence: 4000 },
      { id: "fuel-trip", date: "2026-11-10", category: "fuel", amountPence: 1500, bookingId: "b1", sourceExpenseId: "fuel" },
      { id: "guess", date: "2026-11-10", category: "tolls", amountPence: 500, estimate: true },
    ],
  });
  expect(report.recordedCostPence).toBe(2000 + 4000);
  expect(report.estimateCostPence).toBe(500);
  expect(report.unallocatedCostPence).toBe(2500);
  expect(report.costsIncompleteJobs).toBe(1);
  expect(report.contributionPence).toBe(5000 - report.recordedCostPence);
});

test("date presets use a Monday week and the previous period matches the length", () => {
  const week = reportRange("this_week", new Date("2026-11-30T12:00:00Z"));
  expect(week.from).toBe("2026-11-30");
  expect(week.to).toBe("2026-12-06");
  expect(previousPeriod("2026-11-01", "2026-11-30")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  expect(reportRange("ytd", new Date("2026-11-30T12:00:00Z"))).toEqual({ from: "2026-01-01", to: "2026-11-30" });
  expect(previousPeriod("2026-01-01", "2026-11-30")).toEqual({ from: "2025-01-01", to: "2025-11-30" });
});
