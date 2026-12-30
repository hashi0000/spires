/**
 * Business reports. Cash, revenue and invoices stay on their own date bases.
 * A deposit already inside payment history is not added again.
 * A combined return fare is counted once. An account invoice is not extra revenue.
 */
import type { Booking } from "../types/types";
import { bookingMoney } from "./bookingMoney";
import { isAccountJob } from "./accountBilling";
import { hasPaymentSchedule, parseMoney } from "./bookingJourney";
import { hasTimedReturn, journeyLegs, londonDayKey, shiftLondonDay } from "./journeyLegs";
import { effectiveWorkflowStatus } from "./bookingWorkflow";
import { classifyRouteService } from "./routePerformance";
import { formatGbp } from "./advertisingResults";
import { invoicePaymentState, invoiceTotals } from "./generalInvoiceTypes";
import type { GeneratedGeneralInvoice } from "./generalInvoiceTypes";

export type ReportPreset = "this_week" | "last_week" | "this_month" | "last_month" | "ytd" | "all_time" | "custom";

export type OperatingExpense = {
  id: string;
  date: string;
  category: string;
  amountPence: number;
  note?: string;
  bookingId?: string;
  vehicleId?: string;
  sourceExpenseId?: string;
  estimate?: boolean;
};

export type ReportDrill =
  | "revenue"
  | "payments"
  | "refunds"
  | "outstanding"
  | "upcoming"
  | "expenses"
  | "contribution"
  | "review";

export type ReportLine = {
  id: string;
  bookingId: string;
  bookingNumber: string;
  date: string;
  label: string;
  detail: string;
  pence: number;
  kind: string;
};

export type NamedTotal = {
  name: string;
  jobs: number;
  revenuePence: number;
  directCostPence: number;
  contributionPence: number;
  costsIncomplete: number;
  miles: number | null;
  contributionPerMilePence: number | null;
  lines: ReportLine[];
};

export type BusinessReport = {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  dateBases: {
    revenue: string;
    payments: string;
    outstanding: string;
    upcoming: string;
    expenses: string;
    contribution: string;
  };
  revenuePence: number;
  previousRevenuePence: number;
  paymentsReceivedPence: number;
  previousPaymentsReceivedPence: number;
  refundsPence: number;
  previousRefundsPence: number;
  outstandingPence: number;
  outstandingIndividualPence: number;
  outstandingAccountPence: number;
  upcomingBalancePence: number;
  recordedCostPence: number;
  estimateCostPence: number;
  contributionPence: number;
  completedBookingCount: number;
  averageBookingValuePence: number | null;
  costsIncompleteJobs: number;
  unallocatedCostPence: number;
  revenueLines: ReportLine[];
  paymentLines: ReportLine[];
  refundLines: ReportLine[];
  outstandingLines: ReportLine[];
  upcomingLines: ReportLine[];
  expenseLines: ReportLine[];
  review: ReportLine[];
  services: NamedTotal[];
  routes: NamedTotal[];
  vehicles: NamedTotal[];
  drivers: NamedTotal[];
  accounts: AccountRow[];
};

export type AccountRow = {
  name: string;
  uninvoicedPence: number;
  invoicedPence: number;
  paymentsPence: number;
  overduePence: number;
  detail: string;
};

type CashMovement = {
  bookingId: string;
  bookingNumber: string;
  date: string | null;
  pence: number;
  refund: boolean;
  label: string;
};

function text(value: unknown): string {
  return String(value || "").trim();
}

function ymd(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function londonToday(now = new Date()): string {
  return londonDayKey(now) || "1970-01-01";
}

function mondayOf(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, date));
  const weekday = utc.getUTCDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  return shiftLondonDay(day, -back);
}

function monthBounds(day: string): { from: string; to: string } {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${day.slice(0, 7)}-01`,
    to: `${day.slice(0, 7)}-${String(last).padStart(2, "0")}`,
  };
}

export function reportRange(preset: ReportPreset, now = new Date(), custom?: { from: string; to: string }): { from: string; to: string } {
  const today = londonToday(now);
  if (preset === "custom" && custom && ymd(custom.from) && ymd(custom.to)) {
    return custom.from <= custom.to ? custom : { from: custom.to, to: custom.from };
  }
  if (preset === "this_week") return { from: mondayOf(today), to: shiftLondonDay(mondayOf(today), 6) };
  if (preset === "last_week") {
    const start = shiftLondonDay(mondayOf(today), -7);
    return { from: start, to: shiftLondonDay(start, 6) };
  }
  if (preset === "last_month") {
    const thisMonth = monthBounds(today);
    const previousDay = shiftLondonDay(thisMonth.from, -1);
    return monthBounds(previousDay);
  }
  if (preset === "ytd") return { from: `${today.slice(0, 4)}-01-01`, to: today };
  if (preset === "all_time") return { from: "2000-01-01", to: today };
  return monthBounds(today);
}

export function previousPeriod(from: string, to: string): { from: string; to: string } {
  if (!ymd(from) || !ymd(to) || to < from) return { from, to };
  if (from === "2000-01-01") return { from, to };
  const month = monthBounds(from);
  if (month.from === from && month.to === to) {
    return monthBounds(shiftLondonDay(from, -1));
  }
  if (from.slice(5) === "01-01") {
    const year = Number(from.slice(0, 4)) - 1;
    return { from: `${year}-01-01`, to: `${year}${to.slice(4)}` };
  }
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const days = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000) + 1;
  const end = shiftLondonDay(from, -1);
  return { from: shiftLondonDay(end, -(days - 1)), to: end };
}

function inRange(day: string, from: string, to: string): boolean {
  return ymd(day) && day >= from && day <= to;
}

function bookingNumber(booking: Booking): string {
  return text(booking.bookingNumber) || text(booking.id) || "Booking";
}

function serviceName(booking: Booking): string {
  const kind = text((booking as { jobKind?: string }).jobKind).toLowerCase();
  const source = text(booking.source).toLowerCase();
  if (kind === "school" || source === "school" || /\bschool\b/.test(`${booking.pickupLocation} ${booking.destination}`.toLowerCase())) {
    return "School transport";
  }
  const route = classifyRouteService(booking as never);
  if (route === "Cotswolds Tours") return "Cotswolds tours";
  if (route.endsWith("Airport") || route === "Other Airport Transfers") return "Airport transfers";
  const places = `${booking.pickupLocation} ${booking.destination}`.toLowerCase();
  if (/\bstation\b/.test(places)) return "Local and station transfers";
  if (/\b(oxford|headington|summertown|cowley|jericho|kidlington|witney)\b/.test(places)) return "Local and station transfers";
  if (text((booking as { serviceCategory?: string }).serviceCategory)) return text((booking as { serviceCategory?: string }).serviceCategory);
  return "Long distance";
}

function routeName(booking: Booking): string {
  return classifyRouteService(booking as never);
}

function vehicleName(booking: Booking, vehicleLabel?: string): string {
  const type = text(booking.vehicleType);
  const recorded = vehicleLabel || text((booking as { vehicleRegistration?: string }).vehicleRegistration);
  const base = type === "8_seater" ? "8 Seater" : type === "standard" || !type ? "Standard Car" : type;
  return recorded ? `${base} · ${recorded}` : base;
}

function milesOf(booking: Booking): number | null {
  const raw = (booking as { mileage?: unknown; miles?: unknown; distanceMiles?: unknown }).mileage
    ?? (booking as { miles?: unknown }).miles
    ?? (booking as { distanceMiles?: unknown }).distanceMiles;
  const value = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

type RevenueUnit = { date: string; pence: number; label: string; incomplete: boolean };

function revenueUnits(booking: Booking): RevenueUnit[] {
  const status = effectiveWorkflowStatus(booking);
  if (status === "cancelled") return [];
  const money = bookingMoney(booking);
  const legs = journeyLegs(booking);
  const timed = hasTimedReturn(booking);
  const split = timed && hasPaymentSchedule(booking);
  if (split) {
    const units: RevenueUnit[] = [];
    const outbound = legs.find((leg) => leg.leg === "outbound");
    const ret = legs.find((leg) => leg.leg === "return");
    const outboundDue = parseMoney(booking.dueOnOutbound);
    const returnDue = parseMoney(booking.dueOnReturn);
    if (outbound?.status === "completed" && outboundDue != null) {
      units.push({
        date: londonDayKey(outbound.pickupAt) || "",
        pence: Math.round(outboundDue * 100),
        label: "Outbound",
        incomplete: false,
      });
    }
    if (ret?.status === "completed" && returnDue != null) {
      units.push({
        date: londonDayKey(ret.pickupAt) || "",
        pence: Math.round(returnDue * 100),
        label: "Return",
        incomplete: false,
      });
    }
    return units.filter((unit) => unit.pence > 0);
  }
  if (timed) {
    const finished = legs.every((leg) => leg.status === "completed" || leg.status === "cancelled");
    if (!finished || !(money.totalPence > 0)) return [];
    const outbound = legs.find((leg) => leg.leg === "outbound");
    return [{
      date: londonDayKey(outbound?.pickupAt) || londonDayKey(booking.pickupTime || booking.dateTime) || "",
      pence: money.totalPence,
      label: "Combined return, counted once on the outbound service date",
      incomplete: false,
    }];
  }
  if (status !== "completed" || !(money.totalPence > 0)) return [];
  return [{
    date: londonDayKey(booking.pickupTime || booking.dateTime) || "",
    pence: money.totalPence,
    label: "Completed job",
    incomplete: false,
  }];
}

function entryDate(entry: { paidOn?: string; at?: string }): string | null {
  const paidOn = text(entry.paidOn).slice(0, 10);
  if (ymd(paidOn)) return paidOn;
  if (entry.at) {
    const day = londonDayKey(entry.at);
    return ymd(day) ? day : null;
  }
  return null;
}

function isRefundEntry(entry: { mode?: string; kind?: string }): boolean {
  const mode = `${entry.mode || ""} ${entry.kind || ""}`.toLowerCase();
  return mode.includes("refund");
}

function cashMovements(booking: Booking): { movements: CashMovement[]; undated: ReportLine[] } {
  const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
  const movements: CashMovement[] = [];
  const undated: ReportLine[] = [];
  const seen = new Set<string>();
  entries.forEach((entry: { clientRequestId?: string; mode?: string; kind?: string; amountPence?: number; paidOn?: string; at?: string }, index: number) => {
    const key = text(entry.clientRequestId) || `index-${index}`;
    if (seen.has(key)) return;
    seen.add(key);
    const amount = Math.round(Number(entry.amountPence) || 0);
    if (!(amount > 0)) return;
    const refund = isRefundEntry(entry);
    const date = entryDate(entry);
    const label = refund ? "Refund" : text(entry.kind) || text(entry.mode) || "Payment";
    if (!date) {
      undated.push({
        id: `${booking.id}-undated-${key}`,
        bookingId: text(booking.id),
        bookingNumber: bookingNumber(booking),
        date: "",
        label,
        detail: "Paid is recorded, but there is no payment date. It is not included in a date range.",
        pence: amount,
        kind: "review",
      });
      return;
    }
    movements.push({
      bookingId: text(booking.id),
      bookingNumber: bookingNumber(booking),
      date,
      pence: amount,
      refund,
      label,
    });
  });
  const recorded = Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0));
  const entryNet = movements.reduce((sum, row) => sum + (row.refund ? -row.pence : row.pence), 0)
    + undated.reduce((sum, row) => sum + (row.label === "Refund" ? -row.pence : row.pence), 0);
  const status = text(booking.paymentStatus);
  if (!entries.length && recorded > 0 && (status === "paid" || status === "partial" || status === "refunded")) {
    undated.push({
      id: `${booking.id}-paid-without-date`,
      bookingId: text(booking.id),
      bookingNumber: bookingNumber(booking),
      date: "",
      label: status === "refunded" ? "Refunded without a date" : "Paid without a payment date",
      detail: "The booking says money moved, but no payment entry has a date. Nothing was invented.",
      pence: recorded,
      kind: "review",
    });
  } else if (entries.length && recorded !== entryNet) {
    undated.push({
      id: `${booking.id}-ledger-diff`,
      bookingId: text(booking.id),
      bookingNumber: bookingNumber(booking),
      date: "",
      label: "Payment history does not match the received total",
      detail: `Received total ${formatGbp(recorded)}. Dated and undated entries net to ${formatGbp(entryNet)}. The report uses the entries for dates.`,
      pence: recorded - entryNet,
      kind: "review",
    });
  }
  return { movements, undated };
}

function directCostPence(booking: Booking): { pence: number; incomplete: boolean } {
  const costs = (booking as { jobCosts?: Record<string, number | null> }).jobCosts;
  const fields = ["driverPaymentPence", "fuelPence", "parkingPence", "airportChargesPence", "paymentFeesPence"];
  let pence = 0;
  let any = false;
  let missing = !costs;
  if (costs) {
    for (const field of fields) {
      const value = costs[field];
      if (value === null || value === undefined) {
        missing = true;
        continue;
      }
      if (Number.isFinite(Number(value))) {
        any = true;
        pence += Math.round(Number(value));
      }
    }
  }
  const tripExpenses = Array.isArray(booking.expenses) ? booking.expenses : [];
  for (const row of tripExpenses) {
    const amount = Number((row as { amount?: number }).amount);
    if (!Number.isFinite(amount)) {
      missing = true;
      continue;
    }
    any = true;
    pence += Math.round(amount * 100);
  }
  return { pence, incomplete: !any || missing };
}

function blankNamed(name: string): NamedTotal {
  return {
    name,
    jobs: 0,
    revenuePence: 0,
    directCostPence: 0,
    contributionPence: 0,
    costsIncomplete: 0,
    miles: null,
    contributionPerMilePence: null,
    lines: [],
  };
}

function addNamed(map: Map<string, NamedTotal>, name: string, line: ReportLine, cost: number, incomplete: boolean, miles: number | null) {
  const row = map.get(name) || blankNamed(name);
  row.jobs += 1;
  row.revenuePence += line.pence;
  row.directCostPence += cost;
  row.contributionPence = row.revenuePence - row.directCostPence;
  if (incomplete) row.costsIncomplete += 1;
  if (miles != null) row.miles = (row.miles || 0) + miles;
  row.lines.push(line);
  if (row.miles && row.costsIncomplete === 0) row.contributionPerMilePence = Math.round(row.contributionPence / row.miles);
  else row.contributionPerMilePence = null;
  map.set(name, row);
}

function periodSlice(lines: ReportLine[], from: string, to: string): ReportLine[] {
  return lines.filter((line) => inRange(line.date, from, to));
}

export function buildBusinessReport(input: {
  bookings: Booking[];
  invoices?: GeneratedGeneralInvoice[];
  expenses?: OperatingExpense[];
  from: string;
  to: string;
  now?: Date;
  vehicleLabels?: Record<string, string>;
  driverLabels?: Record<string, string>;
}): BusinessReport {
  const from = input.from;
  const to = input.to;
  const previous = previousPeriod(from, to);
  const expenses = input.expenses || [];
  const invoices = input.invoices || [];
  const today = londonToday(input.now || new Date());
  const revenueLines: ReportLine[] = [];
  const paymentLines: ReportLine[] = [];
  const refundLines: ReportLine[] = [];
  const outstandingLines: ReportLine[] = [];
  const upcomingLines: ReportLine[] = [];
  const review: ReportLine[] = [];
  const services = new Map<string, NamedTotal>();
  const routes = new Map<string, NamedTotal>();
  const vehicles = new Map<string, NamedTotal>();
  const drivers = new Map<string, NamedTotal>();
  const costedBookings = new Set<string>();
  const invoicedKeys = new Set<string>();
  for (const invoice of invoices) {
    for (const id of invoice.bookingIds || []) invoicedKeys.add(id);
    for (const key of invoice.billingLineKeys || []) invoicedKeys.add(key.split(":")[0]);
  }

  for (const booking of input.bookings) {
    if ((booking as { syntheticMeasurementTest?: boolean }).syntheticMeasurementTest) continue;
    const id = text(booking.id);
    const number = bookingNumber(booking);
    const cash = cashMovements(booking);
    review.push(...cash.undated);
    for (const movement of cash.movements) {
      const line: ReportLine = {
        id: `${id}-${movement.refund ? "refund" : "pay"}-${movement.date}-${movement.pence}-${movement.label}`,
        bookingId: id,
        bookingNumber: number,
        date: movement.date || "",
        label: movement.label,
        detail: movement.refund ? "Refund on the payment date" : "Payment on the payment date",
        pence: movement.pence,
        kind: movement.refund ? "refund" : "payment",
      };
      if (movement.refund) refundLines.push(line);
      else paymentLines.push(line);
    }

    const units = revenueUnits(booking);
    const money = bookingMoney(booking);
    const status = effectiveWorkflowStatus(booking);
    const serviceDate = londonDayKey(booking.pickupTime || booking.dateTime) || "";
    const recognised = units.reduce((sum, unit) => sum + unit.pence, 0);
    if (status !== "cancelled" && status !== "completed" && !units.length && money.outstandingPence > 0 && inRange(serviceDate, from, to)) {
      upcomingLines.push({
        id: `${id}-upcoming`,
        bookingId: id,
        bookingNumber: number,
        date: serviceDate,
        label: isAccountJob(booking) ? "Account customer" : "Individual customer",
        detail: "Journey is not completed. This balance is not completed-job revenue.",
        pence: money.outstandingPence,
        kind: "upcoming",
      });
    }
    for (const unit of units) {
      if (!unit.date) {
        review.push({
          id: `${id}-revenue-no-date`,
          bookingId: id,
          bookingNumber: number,
          date: "",
          label: "Completed fare without a service date",
          detail: "The fare is not placed in a date range.",
          pence: unit.pence,
          kind: "review",
        });
        continue;
      }
      if (unit.date > today) {
        review.push({
          id: `${id}-future-completed-${unit.date}`,
          bookingId: id,
          bookingNumber: number,
          date: unit.date,
          label: "Future-dated completed job",
          detail: "This completed record is dated after today. Review it in the office. The stored dates were not changed.",
          pence: unit.pence,
          kind: "review",
        });
      }
      const line: ReportLine = {
        id: `${id}-revenue-${unit.label}-${unit.date}`,
        bookingId: id,
        bookingNumber: number,
        date: unit.date,
        label: unit.label,
        detail: `${serviceName(booking)} · ${routeName(booking)}`,
        pence: unit.pence,
        kind: "revenue",
      };
      revenueLines.push(line);
      if (!inRange(unit.date, from, to)) continue;
      const firstCost = !costedBookings.has(id);
      if (firstCost) costedBookings.add(id);
      const cost = firstCost ? directCostPence(booking) : { pence: 0, incomplete: false };
      const driverId = text(booking.driverId) || "Unassigned";
      const driver = input.driverLabels?.[driverId] || driverId;
      const vehicleId = text(booking.vehicleId);
      addNamed(services, serviceName(booking), line, cost.pence, cost.incomplete, milesOf(booking));
      addNamed(routes, routeName(booking), line, cost.pence, cost.incomplete, milesOf(booking));
      addNamed(vehicles, vehicleName(booking, vehicleId ? input.vehicleLabels?.[vehicleId] : ""), line, cost.pence, cost.incomplete, milesOf(booking));
      addNamed(drivers, driver, line, cost.pence, cost.incomplete, milesOf(booking));
      if (money.outstandingPence > 0 && recognised > 0) {
        const share = Math.round(money.outstandingPence * (unit.pence / recognised));
        if (share > 0) {
          outstandingLines.push({
            id: `${id}-due-${unit.date}`,
            bookingId: id,
            bookingNumber: number,
            date: unit.date,
            label: isAccountJob(booking) ? "Account customer" : "Individual customer",
            detail: "Outstanding on completed work. An account invoice is not added on top.",
            pence: share,
            kind: "outstanding",
          });
        }
      }
    }
  }

  const expenseLines: ReportLine[] = [];
  let estimateCostPence = 0;
  let unallocatedCostPence = 0;
  const childSums = new Map<string, number>();
  for (const expense of expenses) {
    if (expense.sourceExpenseId) {
      childSums.set(expense.sourceExpenseId, (childSums.get(expense.sourceExpenseId) || 0) + expense.amountPence);
    }
  }
  for (const expense of expenses) {
    if (!inRange(expense.date, from, to)) continue;
    if (expense.estimate) {
      estimateCostPence += expense.amountPence;
      expenseLines.push({
        id: expense.id,
        bookingId: expense.bookingId || "",
        bookingNumber: expense.bookingId || "Not tied to a booking",
        date: expense.date,
        label: `${expense.category} estimate`,
        detail: "Estimate. Kept out of recorded costs.",
        pence: expense.amountPence,
        kind: "estimate",
      });
      continue;
    }
    const allocated = childSums.get(expense.id) || 0;
    if (!expense.sourceExpenseId && allocated > 0) {
      const remainder = expense.amountPence - allocated;
      if (remainder > 0) {
        unallocatedCostPence += remainder;
        expenseLines.push({
          id: `${expense.id}-remainder`,
          bookingId: "",
          bookingNumber: "Unallocated remainder",
          date: expense.date,
          label: expense.category,
          detail: "Part of this cost is already on a trip. Only the remainder is counted.",
          pence: remainder,
          kind: "expense",
        });
      }
      continue;
    }
    expenseLines.push({
      id: expense.id,
      bookingId: expense.bookingId || "",
      bookingNumber: expense.bookingId ? "Tied to a booking" : expense.vehicleId ? "Tied to a vehicle" : "General cost",
      date: expense.date,
      label: expense.category,
      detail: text(expense.note) || "Recorded cost",
      pence: expense.amountPence,
      kind: "expense",
    });
  }

  const rangedRevenue = periodSlice(revenueLines, from, to);
  const rangedPayments = periodSlice(paymentLines, from, to);
  const rangedRefunds = periodSlice(refundLines, from, to);
  const previousRevenue = periodSlice(revenueLines, previous.from, previous.to);
  const previousPayments = periodSlice(paymentLines, previous.from, previous.to);
  const previousRefunds = periodSlice(refundLines, previous.from, previous.to);
  const sum = (rows: ReportLine[]) => rows.reduce((total, row) => total + row.pence, 0);
  const tripCosts = Array.from(services.values()).reduce((total, row) => total + row.directCostPence, 0);
  const generalCosts = expenseLines.filter((row) => row.kind === "expense").reduce((total, row) => total + row.pence, 0);
  const revenuePence = sum(rangedRevenue);
  const contributionPence = revenuePence - tripCosts - generalCosts;
  const completedBookingCount = new Set(rangedRevenue.map((row) => row.bookingId).filter(Boolean)).size;
  const averageBookingValuePence = completedBookingCount ? Math.round(revenuePence / completedBookingCount) : null;
  const costsIncompleteJobs = Array.from(services.values()).reduce((total, row) => total + row.costsIncomplete, 0);

  const accounts = accountRows(input.bookings, invoices, today, invoicedKeys, from, to);

  return {
    from,
    to,
    previousFrom: previous.from,
    previousTo: previous.to,
    dateBases: {
      revenue: "Service date of the completed journey. A split return uses each leg's own date. A combined return fare is counted once, on the outbound service date, after every leg is completed.",
      payments: "Payment date on the payment entry. Deposits, part payments and balance payments are included once. A booking marked Paid with no payment date is listed for review.",
      outstanding: "Balance still owed on completed work whose service date is in this range. Individual and account customers are separate. Invoice totals are not added again.",
      upcoming: "Balance on journeys in this range that are not completed yet.",
      expenses: "Date recorded on the cost. A general cost is not counted again when a trip cost was allocated from it. Estimates are separate.",
      contribution: "Completed-job revenue in this range, less recorded trip costs and recorded general costs. Missing costs are counted so the figure is not read as a full profit.",
    },
    revenuePence,
    previousRevenuePence: sum(previousRevenue),
    paymentsReceivedPence: sum(rangedPayments),
    previousPaymentsReceivedPence: sum(previousPayments),
    refundsPence: sum(rangedRefunds),
    previousRefundsPence: sum(previousRefunds),
    outstandingPence: sum(outstandingLines),
    outstandingIndividualPence: sum(outstandingLines.filter((row) => row.label === "Individual customer")),
    outstandingAccountPence: sum(outstandingLines.filter((row) => row.label === "Account customer")),
    upcomingBalancePence: sum(upcomingLines),
    recordedCostPence: tripCosts + generalCosts,
    estimateCostPence,
    contributionPence,
    completedBookingCount,
    averageBookingValuePence,
    costsIncompleteJobs,
    unallocatedCostPence,
    revenueLines: rangedRevenue,
    paymentLines: rangedPayments,
    refundLines: rangedRefunds,
    outstandingLines,
    upcomingLines,
    expenseLines,
    review,
    services: Array.from(services.values()).sort((a, b) => b.revenuePence - a.revenuePence),
    routes: Array.from(routes.values()).sort((a, b) => b.revenuePence - a.revenuePence),
    vehicles: Array.from(vehicles.values()).sort((a, b) => b.revenuePence - a.revenuePence),
    drivers: Array.from(drivers.values()).sort((a, b) => b.revenuePence - a.revenuePence),
    accounts,
  };
}

function accountRows(bookings: Booking[], invoices: GeneratedGeneralInvoice[], today: string, invoicedIds: Set<string>, from: string, to: string): AccountRow[] {
  const byName = new Map<string, AccountRow>();
  const ensure = (name: string) => {
    const key = name || "Account customer";
    const row = byName.get(key) || { name: key, uninvoicedPence: 0, invoicedPence: 0, paymentsPence: 0, overduePence: 0, detail: "" };
    byName.set(key, row);
    return row;
  };
  for (const booking of bookings) {
    if (!isAccountJob(booking)) continue;
    const name = text(booking.billingAccountName) || "Account customer";
    const row = ensure(name);
    const units = revenueUnits(booking).filter((unit) => inRange(unit.date, from, to));
    const fare = units.reduce((sum, unit) => sum + unit.pence, 0);
    const received = cashMovements(booking).movements
      .filter((movement) => !movement.refund && movement.date && inRange(movement.date, from, to))
      .reduce((sum, movement) => sum + movement.pence, 0);
    row.paymentsPence += received;
    const id = text(booking.id);
    if (fare > 0 && id && !invoicedIds.has(id)) row.uninvoicedPence += Math.max(0, fare - received);
  }
  for (const invoice of invoices) {
    if (!inRange(String(invoice.invoiceDate || "").slice(0, 10), from, to)) continue;
    const name = text(invoice.customer?.name) || "Account customer";
    const row = ensure(name);
    const total = Math.round(invoiceTotals(invoice.lines || []).total * 100);
    row.invoicedPence += total;
    const state = invoicePaymentState(invoice, today);
    if (state === "overdue") {
      const linked = new Set(invoice.bookingIds || []);
      let paidOnJobs = 0;
      for (const booking of bookings) {
        if (linked.has(text(booking.id))) paidOnJobs += bookingMoney(booking).receivedPence;
      }
      row.overduePence += Math.max(0, total - paidOnJobs);
    }
    if (state === "paid") row.detail = "A paid invoice is not added to completed-job revenue.";
  }
  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export { formatGbp };
