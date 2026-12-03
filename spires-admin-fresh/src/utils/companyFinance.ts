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
  customerName: string;
  category: string;
};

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
    const cash = String(booking.paymentMethod || "").toLowerCase() === "cash" ? money.receivedPence : 0;
    const spires = money.receivedPence - cash;
    const shared = {
      bookingId: String(booking.id || ""),
      bookingNumber: String(booking.bookingNumber || booking.id || ""),
      customerName: String(booking.hirerName || booking.name || ""),
      category: String(booking.serviceType || booking.bookingType || "private hire"),
    };
    if (outboundDriver) {
      const explicit = duePence(booking, "outbound");
      const sole = drivers.size <= 1;
      lines.push({
        ...shared,
        driverId: outboundDriver,
        leg: "outbound",
        date: londonDate(booking.pickupTime || booking.dateTime),
        farePence: explicit !== null ? explicit : sole ? money.totalPence : null,
        cashCollectedPence: cash,
        spiresCollectedPence: spires,
      });
    }
    if (hasReturn && returnDriver && returnDriver !== outboundDriver) {
      const explicit = duePence(booking, "return");
      lines.push({
        ...shared,
        driverId: returnDriver,
        leg: "return",
        date: londonDate(booking.returnPickupTime || booking.returnDateTime || booking.pickupTime),
        farePence: explicit,
        cashCollectedPence: 0,
        spiresCollectedPence: 0,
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
  if (paidPence <= 0) return "approved";
  if (paidPence < duePence) return "partially_paid";
  return "paid";
}
