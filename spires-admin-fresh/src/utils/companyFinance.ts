import { bookingMoney } from "./bookingMoney";

/** Provisional management figures. The accountant has not confirmed principal or agent presentation. */

export const EXPENSE_CATEGORIES = [
  ["advertising", "Advertising and marketing"],
  ["hosting", "Website and hosting"],
  ["software", "Software subscriptions"],
  ["phone", "Telephone and communications"],
  ["furniture", "Office furniture and equipment"],
  ["supplies", "Office supplies"],
  ["premises", "Office rent and utilities"],
  ["professional", "Accounting and professional fees"],
  ["operator_licence", "Operator licensing"],
  ["ico", "ICO registration"],
  ["pa", "Administrative and PA services"],
  ["wages", "Employee wages"],
  ["contractor", "Contractor payments"],
  ["bank_fees", "Bank and payment processing fees"],
  ["fuel", "Fuel"],
  ["insurance", "Insurance"],
  ["vehicle", "Vehicle expenses"],
  ["licensing", "Driver and vehicle licensing"],
  ["other", "Other company expenses"],
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number][0];

export function formatPence(pence: number): string {
  const sign = pence < 0 ? "-" : "";
  const abs = Math.abs(Math.round(pence));
  return sign + "£" + (abs / 100).toFixed(2);
}

export function poundsToPence(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = Number(String(value).replace(/£/g, "").replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function londonDate(value: unknown): string {
  if (!value) return "";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function isCompletedBooking(booking: Record<string, any>): boolean {
  return String(booking.status || booking.adminStatus || "").toLowerCase() === "completed";
}

export type JourneyLine = {
  bookingId: string;
  bookingNumber: string;
  driverId: string;
  leg: "outbound" | "return";
  date: string;
  farePence: number | null;
  cashCollectedPence: number;
  spiresCollectedPence: number;
  unclassifiedPence: number;
  outstandingPence: number;
  customerName: string;
  category: string;
};

export type BookingReceipt = {
  bookingId: string;
  bookingNumber: string;
  journeyDate: string;
  completed: boolean;
  driverId: string;
  customerName: string;
  method: string;
  paymentStatus: string;
  agreedFarePence: number;
  receivedPence: number;
  refundPence: number;
  feePence: number;
  outstandingPence: number;
  spiresPence: number;
  driverPence: number;
  unclassifiedPence: number;
  unmatchedSettlementPence: number;
};

function holderOf(value: unknown): "spires" | "driver" | null {
  const text = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (text === "spires" || text === "company" || text === "office" || text === "spires_taxis") return "spires";
  if (text === "driver" || text === "driver_cash" || text === "driver_held") return "driver";
  return null;
}

function entryHolder(entry: Record<string, any>): "spires" | "driver" | null {
  return holderOf(entry.collectedBy) || holderOf(entry.fundsHeld) || holderOf(entry.heldBy) || holderOf(entry.recipient);
}

function isBankSettlement(entry: Record<string, any>): boolean {
  const kind = String(entry.kind || "").toLowerCase();
  return kind === "bank_settlement" || kind === "settlement" || Boolean(entry.settlesEntryId || entry.settlementOf);
}

function isFee(entry: Record<string, any>): boolean {
  const kind = String(entry.kind || "").toLowerCase();
  return kind === "fee" || kind === "processing_fee";
}

function isRefund(entry: Record<string, any>): boolean {
  const kind = String(entry.kind || entry.mode || "").toLowerCase();
  return kind === "refund";
}

/**
 * Customer money already stored on the booking.
 * A holder is used only when the record names who holds it.
 * The payment method is not used. A bank settlement is not a second receipt.
 */
export function receiptForBooking(booking: Record<string, any>): BookingReceipt {
  const money = bookingMoney(booking);
  const entries = (Array.isArray(booking.paymentEntries) ? booking.paymentEntries : []).filter((entry) => entry && typeof entry === "object") as Record<string, any>[];
  const ids = new Set(entries.map((entry) => String(entry.clientRequestId || "")).filter(Boolean));
  let spires = 0;
  let driver = 0;
  let fee = Math.max(0, Math.round(Number(booking.jobCosts?.paymentFeesPence) || 0));
  let settlement = 0;
  let unmatchedSettlement = 0;
  let paymentEntriesTotal = 0;
  for (const entry of entries) {
    const amount = Math.max(0, Math.round(Number(entry.amountPence) || 0));
    if (isFee(entry)) {
      fee += amount;
      continue;
    }
    if (isRefund(entry)) continue;
    if (isBankSettlement(entry)) {
      settlement += amount;
      const target = String(entry.settlesEntryId || entry.settlementOf || "");
      if (!target || !ids.has(target)) unmatchedSettlement += amount;
      continue;
    }
    paymentEntriesTotal += amount;
    const holder = entryHolder(entry);
    if (holder === "spires") spires += amount;
    else if (holder === "driver") driver += amount;
  }
  let received = money.receivedPence;
  if (settlement > 0 && paymentEntriesTotal > 0 && received >= paymentEntriesTotal + settlement) {
    received -= settlement;
  }
  const outstanding = received === money.receivedPence ? money.outstandingPence : Math.max(0, money.totalPence - received);
  const named = holderOf(booking.collectedBy) || holderOf(booking.fundsHeld) || holderOf(booking.paymentRecipient);
  if (named && spires + driver === 0) {
    if (named === "spires") spires = received;
    else driver = received;
  }
  const classified = spires + driver;
  if (classified > received) {
    spires = received <= 0 ? 0 : Math.round((spires / classified) * received);
    driver = Math.max(0, received - spires);
  }
  return {
    bookingId: String(booking.id || ""),
    bookingNumber: String(booking.bookingNumber || booking.id || ""),
    journeyDate: londonDate(booking.pickupTime || booking.dateTime),
    completed: isCompletedBooking(booking),
    driverId: String(booking.driverId || ""),
    customerName: String(booking.hirerName || booking.name || ""),
    method: String(booking.paymentMethod || ""),
    paymentStatus: String(booking.paymentStatus || ""),
    agreedFarePence: money.totalPence,
    receivedPence: received,
    refundPence: Math.max(0, Math.round(Number(booking.amountRefundedPence) || 0)),
    feePence: fee,
    outstandingPence: outstanding,
    spiresPence: spires,
    driverPence: driver,
    unclassifiedPence: Math.max(0, received - spires - driver),
    unmatchedSettlementPence: unmatchedSettlement,
  };
}

export function summariseReceipts(rows: BookingReceipt[]) {
  const sum = (pick: (row: BookingReceipt) => number) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    count: rows.length,
    agreedFarePence: sum((row) => row.agreedFarePence),
    receivedPence: sum((row) => row.receivedPence),
    refundPence: sum((row) => row.refundPence),
    feePence: sum((row) => row.feePence),
    outstandingPence: sum((row) => row.outstandingPence),
    spiresPence: sum((row) => row.spiresPence),
    driverPence: sum((row) => row.driverPence),
    unclassifiedPence: sum((row) => row.unclassifiedPence),
    unmatchedSettlementPence: sum((row) => row.unmatchedSettlementPence),
  };
}

function duePence(booking: Record<string, any>, leg: "outbound" | "return"): number | null {
  const raw = leg === "return" ? booking.dueOnReturn : booking.dueOnOutbound;
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  return Math.max(0, poundsToPence(raw) || 0);
}

/** One completed job contributes its fare once. Two drivers need an explicit leg fare. */
export function journeyLines(bookings: Record<string, any>[]): JourneyLine[] {
  const lines: JourneyLine[] = [];
  for (const booking of bookings) {
    if (!isCompletedBooking(booking)) continue;
    const outboundDriver = String(booking.driverId || "");
    const returnDriver = String(booking.returnDriverId || "");
    const hasReturn = Boolean(returnDriver || booking.bookingType === "return" || booking.returnTrip);
    const drivers = new Set([outboundDriver, hasReturn ? returnDriver || outboundDriver : ""].filter(Boolean));
    const money = bookingMoney(booking);
    const receipt = receiptForBooking(booking);
    const shared = {
      bookingId: String(booking.id || ""),
      bookingNumber: String(booking.bookingNumber || booking.id || ""),
      customerName: String(booking.hirerName || booking.name || ""),
      category: String(booking.serviceType || booking.bookingType || "private hire"),
    };
    const heldOn = outboundDriver || !returnDriver ? "outbound" : "return";
    const held = (leg: "outbound" | "return") => leg === heldOn
      ? { cashCollectedPence: receipt.driverPence, spiresCollectedPence: receipt.spiresPence, unclassifiedPence: receipt.unclassifiedPence, outstandingPence: receipt.outstandingPence }
      : { cashCollectedPence: 0, spiresCollectedPence: 0, unclassifiedPence: 0, outstandingPence: 0 };
    if (outboundDriver) {
      const explicit = duePence(booking, "outbound");
      const sole = drivers.size <= 1;
      lines.push({
        ...shared,
        driverId: outboundDriver,
        leg: "outbound",
        date: londonDate(booking.pickupTime || booking.dateTime),
        farePence: explicit !== null ? explicit : sole ? money.totalPence : null,
        ...held("outbound"),
      });
    } else {
      lines.push({
        ...shared,
        driverId: "",
        leg: "outbound",
        date: londonDate(booking.pickupTime || booking.dateTime),
        farePence: returnDriver ? null : money.totalPence,
        ...held("outbound"),
      });
    }
    if (hasReturn && returnDriver && returnDriver !== outboundDriver) {
      const explicit = duePence(booking, "return");
      const sole = drivers.size <= 1;
      lines.push({
        ...shared,
        driverId: returnDriver,
        leg: "return",
        date: londonDate(booking.returnPickupTime || booking.returnDateTime || booking.pickupTime),
        farePence: explicit !== null ? explicit : sole ? money.totalPence : null,
        ...held("return"),
      });
    }
  }
  return lines;
}

export type CommissionMode = "unset" | "percent" | "fixed";

export function commissionOnFare(farePence: number, mode: CommissionMode, percent: number, fixedPence: number): number | null {
  if (mode === "unset") return null;
  if (mode === "percent") return Math.max(0, Math.round(farePence * (Number(percent) || 0) / 100));
  return Math.max(0, Math.min(farePence, Math.round(fixedPence || 0)));
}

export function breakEvenPercent(costPence: number, revenuePence: number): number | null {
  if (revenuePence <= 0) return null;
  return Math.round((costPence / revenuePence) * 1000) / 10;
}

export function inRange(date: string, from: string, to: string): boolean {
  if (!date) return false;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

export function periodRange(kind: string, today: string, yearStartMonth = 4, customFrom = "", customTo = ""): { from: string; to: string } {
  const [year, month] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (kind === "this_month") return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(lastDay(year, month))}` };
  if (kind === "last_month") {
    const m = month === 1 ? 12 : month - 1;
    const y = month === 1 ? year - 1 : year;
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` };
  }
  if (kind === "financial_year") {
    const startYear = month >= yearStartMonth ? year : year - 1;
    const endMonth = yearStartMonth === 1 ? 12 : yearStartMonth - 1;
    const endYear = yearStartMonth === 1 ? startYear : startYear + 1;
    return { from: `${startYear}-${pad(yearStartMonth)}-01`, to: `${endYear}-${pad(endMonth)}-${pad(lastDay(endYear, endMonth))}` };
  }
  if (kind === "all") return { from: "", to: "" };
  return { from: customFrom, to: customTo };
}

export type ExpenseRow = {
  id?: string;
  date?: string;
  amountPence?: number | null;
  amountConfirmed?: boolean;
  category?: string;
  kind?: "operating" | "capital" | "driver_payment";
  status?: string;
};

export function expenseAffectsTotals(row: ExpenseRow): boolean {
  if (row.kind === "driver_payment" || row.kind === "capital") return false;
  if (row.amountConfirmed === false || row.amountPence == null) return false;
  return true;
}

export function sumExpenses(rows: ExpenseRow[], from: string, to: string, category?: string): number {
  return rows.reduce((sum, row) => {
    if (!expenseAffectsTotals(row)) return sum;
    if (category && row.category !== category) return sum;
    if (!inRange(String(row.date || ""), from, to)) return sum;
    return sum + Math.round(Number(row.amountPence) || 0);
  }, 0);
}

export const KNOWN_COMPANY_RECORDS = [
  {
    id: "known-2026-11-22-hashim-school",
    kind: "driver_payment" as const,
    date: "2026-11-22",
    payee: "Hashim",
    amountPence: 219328,
    amountConfirmed: true,
    description: "Payment for completed school run driving services",
    category: "driver_payments",
    status: "paid",
    classification: "pending_accountant",
    settlementPeriod: "pending",
    commission: "pending",
    driverId: "",
  },
  {
    id: "known-2026-11-22-haider-pa",
    kind: "operating" as const,
    date: "2026-11-22",
    payee: "Haider",
    amountPence: 61664,
    amountConfirmed: true,
    description: "Payment for PA services. Not a vehicle loan repayment.",
    category: "pa",
    status: "paid",
    classification: "pending_accountant",
    method: "",
  },
  {
    id: "known-ico-annual",
    kind: "operating" as const,
    date: "",
    payee: "ICO",
    amountPence: 4700,
    amountConfirmed: false,
    description: "Annual ICO data protection registration fee. Date not confirmed. Direct debit, annual. Not included in totals until the date is confirmed.",
    category: "ico",
    status: "scheduled",
    frequency: "annual",
    method: "direct debit",
    classification: "pending_accountant",
  },
  {
    id: "known-amazon-furniture",
    kind: "capital" as const,
    date: "",
    payee: "Amazon",
    amountPence: null,
    amountConfirmed: false,
    description: "Office furniture purchased for Spires Taxis Ltd. Amount, date and invoice not confirmed.",
    category: "furniture",
    status: "incomplete",
    classification: "pending_review",
  },
];

export function maskNationalInsurance(value: string): string {
  const clean = value.replace(/\s/g, "");
  if (clean.length < 4) return clean ? "••••" : "";
  return "••• •• •• " + clean.slice(-2);
}

const LOCKED = new Set(["approved", "partially_paid", "paid", "reconciled"]);

export function settlementLocked(status: string): boolean {
  return LOCKED.has(status);
}

export function settlementStatusAfterPayment(duePence: number, paidPence: number): "approved" | "partially_paid" | "paid" {
  const target = duePence < 0 ? -duePence : duePence;
  if (paidPence <= 0) return duePence === 0 ? "paid" : "approved";
  if (paidPence < target) return "partially_paid";
  return "paid";
}
