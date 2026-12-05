import { bookingMoney } from "./bookingMoney";
import { hasTimedReturn, type JourneyLegName } from "./journeyLegs";

export type JobCardLeg = JourneyLegName | "booking";

export type LegPaymentDue =
  | { ok: true; amountPence: number; outstandingPence: number; scheduleKnown: true; kind: "collect" | "paid" | "account" }
  | { ok: false; amountPence: null; outstandingPence: number; scheduleKnown: false; kind: "office"; reason: string };

function schedulePounds(booking: Record<string, unknown>, leg: JourneyLegName): number | null {
  const key = leg === "return" ? "dueOnReturn" : "dueOnOutbound";
  const raw = booking[key];
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function methodKey(booking: Record<string, unknown>): string {
  return String(booking.paymentMethod || "").trim().toLowerCase();
}

/** Amount to record for this card using the agreed split and shared money maths. */
export function legPaymentDue(booking: Record<string, unknown>, leg: JobCardLeg): LegPaymentDue {
  const money = bookingMoney(booking);
  const outstandingPence = money.outstandingPence;
  const key = methodKey(booking);
  if (key === "account" || key === "on account" || key === "invoice") {
    return { ok: true, amountPence: 0, outstandingPence, scheduleKnown: true, kind: "account" };
  }
  const paymentStatus = String(booking.paymentStatus || "").toLowerCase();
  const storedReceived = Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0));
  const flaggedWithoutAmount = (paymentStatus === "paid" || paymentStatus === "partial") && storedReceived <= 0;
  if (flaggedWithoutAmount && money.totalPence <= 0) {
    return {
      ok: false,
      amountPence: null,
      outstandingPence: 0,
      scheduleKnown: false,
      kind: "office",
      reason: "No booking total is stored. Enter the money charged.",
    };
  }
  if (!flaggedWithoutAmount && (outstandingPence <= 0 || paymentStatus === "paid")) {
    return { ok: true, amountPence: 0, outstandingPence: 0, scheduleKnown: true, kind: "paid" };
  }

  const namedLeg: JourneyLegName = leg === "return" ? "return" : "outbound";
  const schedule = schedulePounds(booking, namedLeg);
  const legExtras = (Array.isArray(booking.additionalCharges) ? booking.additionalCharges : [])
    .filter((row: any) => row && (row.leg === namedLeg || row.id === `trip-time-${namedLeg}`))
    .reduce((sum: number, row: any) => sum + Math.max(0, Math.round(Number(row.amountPence) || 0)), 0);
  const legReceived = (Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [])
    .filter((row: any) => row && row.leg === namedLeg && row.mode === "add")
    .reduce((sum: number, row: any) => sum + Math.max(0, Math.round(Number(row.amountPence) || 0)), 0);

  if (schedule != null) {
    const amount = Math.min(outstandingPence, Math.max(0, Math.round(schedule * 100) + legExtras - legReceived));
    return {
      ok: true,
      amountPence: amount,
      outstandingPence,
      scheduleKnown: true,
      kind: amount > 0 ? "collect" : "paid",
    };
  }

  if (leg === "booking" || !hasTimedReturn(booking as any)) {
    return { ok: true, amountPence: outstandingPence, outstandingPence, scheduleKnown: true, kind: "collect" };
  }

  return {
    ok: false,
    amountPence: null,
    outstandingPence,
    scheduleKnown: false,
    kind: "office",
    reason: "Amount due on this leg cannot be determined. Check the agreed payment split.",
  };
}

export function jobSelectionKey(bookingId: string, leg: JobCardLeg): string {
  return `${bookingId}|${leg}`;
}

export function parseJobSelectionKey(key: string): { bookingId: string; leg: JobCardLeg } | null {
  const split = key.indexOf("|");
  if (split <= 0) return null;
  const bookingId = key.slice(0, split);
  const leg = key.slice(split + 1);
  if (!bookingId || !["outbound", "return", "booking"].includes(leg)) return null;
  return { bookingId, leg: leg as JobCardLeg };
}

export function resolveJobCardLeg(leg?: { leg?: string } | JourneyLegName | null): JobCardLeg {
  if (!leg) return "booking";
  if (typeof leg === "string") return leg === "return" ? "return" : leg === "outbound" ? "outbound" : "booking";
  if (leg.leg === "return") return "return";
  if (leg.leg === "outbound") return "outbound";
  return "booking";
}

export type BulkPaymentLine = {
  key: string;
  bookingId: string;
  bookingNumber: string;
  leg: JobCardLeg;
  label: string;
  amountPence: number | null;
  outstandingPence: number;
  exception: string | null;
  skipPayment: boolean;
};

/** Preview lines for bulk Record as paid. Exceptions stay selected for manual follow up. */
export function planBulkPaymentLines(
  rows: Array<{ key: string; booking: Record<string, unknown> & { id?: string; bookingNumber?: string }; leg: JobCardLeg }>
): BulkPaymentLine[] {
  return rows.map((row) => {
    const due = legPaymentDue(row.booking, row.leg);
    const bookingNumber = String(row.booking.bookingNumber || row.booking.id || "Job");
    const legLabel = row.leg === "return" ? "return" : row.leg === "outbound" ? "outbound" : "journey";
    if (due.kind === "account") {
      return {
        key: row.key,
        bookingId: String(row.booking.id || ""),
        bookingNumber,
        leg: row.leg,
        label: `${bookingNumber} · ${legLabel}`,
        amountPence: 0,
        outstandingPence: due.outstandingPence,
        exception: "On account — no payment to collect",
        skipPayment: true,
      };
    }
    const storedReceived = Math.max(0, Math.round(Number(row.booking.amountReceivedPence) || 0));
    const paidFlagWithoutAmount = (String(row.booking.paymentStatus || "").toLowerCase() === "paid" || String(row.booking.paymentStatus || "").toLowerCase() === "partial") && storedReceived <= 0 && due.outstandingPence > 0;
    if (!paidFlagWithoutAmount && (due.kind === "paid" || (due.ok && due.amountPence === 0))) {
      return {
        key: row.key,
        bookingId: String(row.booking.id || ""),
        bookingNumber,
        leg: row.leg,
        label: `${bookingNumber} · ${legLabel}`,
        amountPence: 0,
        outstandingPence: 0,
        exception: "Already paid",
        skipPayment: true,
      };
    }
    if (paidFlagWithoutAmount) {
      return {
        key: row.key,
        bookingId: String(row.booking.id || ""),
        bookingNumber,
        leg: row.leg,
        label: `${bookingNumber} · ${legLabel}`,
        amountPence: due.outstandingPence,
        outstandingPence: due.outstandingPence,
        exception: null,
        skipPayment: false,
      };
    }
    if (!due.ok) {
      return {
        key: row.key,
        bookingId: String(row.booking.id || ""),
        bookingNumber,
        leg: row.leg,
        label: `${bookingNumber} · ${legLabel}`,
        amountPence: null,
        outstandingPence: due.outstandingPence,
        exception: due.reason,
        skipPayment: true,
      };
    }
    return {
      key: row.key,
      bookingId: String(row.booking.id || ""),
      bookingNumber,
      leg: row.leg,
      label: `${bookingNumber} · ${legLabel}`,
      amountPence: due.amountPence,
      outstandingPence: due.outstandingPence,
      exception: null,
      skipPayment: false,
    };
  });
}

export function poundsFromPence(pence: number): string {
  return (pence / 100).toFixed(2);
}

export type BulkChargeDraft = {
  key: string;
  bookingId: string;
  bookingNumber: string;
  customer: string;
  farePence: number;
  receivedPence: number;
  defaultAmount: string;
  outstandingPence: number;
  needsFare: boolean;
  alreadyRecorded: boolean;
  driverId: string;
};

/** Suggested amount for older jobs marked paid without a received figure. An existing received amount is left blank so it is not added twice. */
export function planBulkChargeDrafts(
  rows: Array<{ key: string; booking: Record<string, unknown> & { id?: string; bookingNumber?: string; hirerName?: string; driverId?: string } }>
): BulkChargeDraft[] {
  return rows.map((row) => {
    const money = bookingMoney(row.booking);
    const receivedPence = money.receivedPence;
    const farePence = money.totalPence;
    const alreadyRecorded = receivedPence > 0;
    const needsFare = farePence <= 0;
    const outstandingPence = needsFare ? 0 : money.outstandingPence;
    return {
      key: row.key,
      bookingId: String(row.booking.id || ""),
      bookingNumber: String(row.booking.bookingNumber || row.booking.id || "Job"),
      customer: String(row.booking.hirerName || "Customer"),
      farePence,
      receivedPence,
      outstandingPence,
      defaultAmount: alreadyRecorded || needsFare || outstandingPence <= 0 ? "" : poundsFromPence(outstandingPence),
      needsFare,
      alreadyRecorded,
      driverId: String(row.booking.driverId || ""),
    };
  });
}

export function parseChargePounds(value: string): { ok: true; pence: number } | { ok: false; reason: string } | { ok: true; pence: 0 } {
  const text = value.trim();
  if (!text) return { ok: true, pence: 0 };
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, reason: "Enter the amount in pounds, such as 174.00." };
  const pence = Math.round(Number(text) * 100);
  if (!Number.isFinite(pence) || pence < 0) return { ok: false, reason: "Enter the amount in pounds, such as 174.00." };
  return { ok: true, pence };
}
