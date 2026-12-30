import { Booking } from "../types/types";
import { effectiveWorkflowStatus, workflowStatusLabel } from "./bookingWorkflow";

export type JourneyLegName = "outbound" | "return";

export type JourneyLegStatus =
  | "pending"
  | "awaiting_customer_confirmation"
  | "awaiting_deposit"
  | "quote_rejected"
  | "confirmed"
  | "disputed"
  | "no_show"
  | "allocated"
  | "completed"
  | "cancelled"
  | "needs_review";

export interface JourneyLeg {
  leg: JourneyLegName;
  label: "Outbound" | "Return";
  pickupAt: Date | null;
  timeRecorded: boolean;
  pickupLocation: string;
  destination: string;
  status: JourneyLegStatus;
  driverId: string;
  vehicleId: string;
  needsReview: boolean;
}

export type JourneyQuickView = "today" | "tomorrow" | "upcoming" | "unassigned";

type LegBooking = Booking & {
  outboundStatus?: string;
  returnStatus?: string;
  returnDriverId?: string;
  returnVehicleId?: string;
  returnDateTime?: string;
  returnTrip?: boolean;
  customerStatus?: string;
};

const LEG_STATUSES = new Set<JourneyLegStatus>([
  "pending",
  "awaiting_customer_confirmation",
  "awaiting_deposit",
  "quote_rejected",
  "disputed",
  "no_show",
  "confirmed",
  "allocated",
  "completed",
  "cancelled",
  "needs_review",
]);

export function londonDayKey(value?: string | Date | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : parseWhen(String(value));
  if (!date || Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function shiftLondonDay(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + days));
  return next.toISOString().slice(0, 10);
}

function dateOnly(value?: string | null): string {
  const raw = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function parseWhen(value?: string | null): Date | null {
  if (!value) return null;
  const day = dateOnly(value);
  if (day) {
    const noon = new Date(day + "T12:00:00.000Z");
    return Number.isNaN(noon.getTime()) ? null : noon;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(value)) && !/[zZ]|[+-]\d{2}:\d{2}$/.test(String(value))) {
    const local = String(value).slice(0, 16);
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const guessed = Date.parse(`${local}:00.000Z`);
    if (Number.isNaN(guessed)) return null;
    const shown = Object.fromEntries(parts.formatToParts(new Date(guessed)).map((part) => [part.type, part.value]));
    const shownMs = Date.UTC(Number(shown.year), Number(shown.month) - 1, Number(shown.day), Number(shown.hour), Number(shown.minute));
    const corrected = guessed - (shownMs - guessed);
    return new Date(corrected);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function timedWhen(value?: string | null): Date | null {
  if (!value || dateOnly(value)) return null;
  return parseWhen(value);
}

export function readLegStatus(value: unknown): JourneyLegStatus | null {
  if (value === "paid") return "needs_review";
  if (typeof value === "string" && LEG_STATUSES.has(value as JourneyLegStatus)) {
    return value as JourneyLegStatus;
  }
  return null;
}

type TimedReturnFields = {
  returnPickupTime?: string | null;
  returnDateTime?: string | null;
  returnDate?: string | null;
  returnArrivalDate?: string | null;
  openReturn?: boolean;
  bookingType?: string | null;
  returnTrip?: boolean;
  returnPickupLocation?: string | null;
  returnDestination?: string | null;
};

export function hasTimedReturn(booking: TimedReturnFields): boolean {
  if (booking.bookingType === "return" || booking.returnTrip === true || booking.openReturn === true) return true;
  if (booking.returnPickupTime || booking.returnDateTime || booking.returnDate || booking.returnArrivalDate) return true;
  return Boolean(booking.returnPickupLocation && booking.returnDestination);
}

function overallStatus(booking: LegBooking): JourneyLegStatus {
  return readLegStatus(effectiveWorkflowStatus(booking)) || "pending";
}

function text(value?: string | null): string {
  return String(value || "").trim();
}

export function journeyLegs(booking: Booking, now: Date = new Date()): JourneyLeg[] {
  const row = booking as LegBooking;
  const overall = overallStatus(row);
  const explicitOutbound = readLegStatus(row.outboundStatus);
  const outboundDone = overall === "completed" || overall === "cancelled";
  const outbound: JourneyLeg = {
    leg: "outbound",
    label: "Outbound",
    pickupAt: timedWhen(row.pickupTime) || timedWhen(row.dateTime) || parseWhen((row as { arrivalDate?: string }).arrivalDate || dateOnly(row.pickupTime) || dateOnly(row.dateTime)),
    timeRecorded: Boolean(timedWhen(row.pickupTime) || timedWhen(row.dateTime)),
    pickupLocation: text(row.pickupLocation),
    destination: text(row.destination),
    status: explicitOutbound || overall,
    driverId: text(row.driverId),
    vehicleId: text(row.vehicleId),
    needsReview: false,
  };
  if (!hasTimedReturn(row)) return [outbound];

  const returnTimed = timedWhen(row.returnPickupTime) || timedWhen(row.returnDateTime);
  const returnAt = returnTimed || parseWhen((row as { returnArrivalDate?: string }).returnArrivalDate || (row as { returnDate?: string }).returnDate);
  const explicitReturn = readLegStatus(row.returnStatus);
  const explicitReturnDriver = text(row.returnDriverId);
  let returnStatus = explicitReturn || overall;
  let needsReview = explicitReturn === "needs_review";
  let driverId = explicitReturnDriver || text(row.driverId);

  if (!explicitReturn && overall === "cancelled") {
    returnStatus = "cancelled";
    needsReview = false;
  } else if (!explicitReturn && overall === "completed") {
    const returnPassed = Boolean(returnAt && returnAt.getTime() < now.getTime());
    const paid = String((row as { paymentStatus?: string }).paymentStatus || "").toLowerCase() === "paid";
    if (returnPassed && paid) {
      returnStatus = "completed";
      needsReview = false;
    } else {
      returnStatus = "needs_review";
      needsReview = true;
      driverId = "";
    }
    if (!explicitOutbound) outbound.status = "completed";
  } else if (explicitReturn === "needs_review") {
    driverId = explicitReturnDriver;
  }

  if (outboundDone && !explicitOutbound && overall === "completed") outbound.status = "completed";

  return [
    outbound,
    {
      leg: "return",
      label: "Return",
      pickupAt: returnAt,
      timeRecorded: Boolean(returnTimed),
      pickupLocation: text(row.returnPickupLocation) || text(row.destination),
      destination: text(row.returnDestination) || text(row.pickupLocation),
      status: returnStatus,
      driverId,
      vehicleId: text(row.returnVehicleId),
      needsReview,
    },
  ];
}

export function openJourneyLegs(booking: Booking, now: Date = new Date()): JourneyLeg[] {
  return journeyLegs(booking, now).filter(
    (leg) => leg.pickupAt && leg.status !== "completed" && leg.status !== "cancelled"
  );
}

export function legsForQuickView(booking: Booking, view: JourneyQuickView, now: Date): JourneyLeg[] {
  const today = londonDayKey(now);
  const tomorrow = shiftLondonDay(today, 1);
  return journeyLegs(booking, now).filter((leg) => {
    const day = londonDayKey(leg.pickupAt);
    if (view === "today") return day === today && leg.status !== "cancelled" && leg.status !== "completed";
    if (view === "tomorrow") return day === tomorrow && leg.status !== "cancelled" && leg.status !== "completed";
    if (view === "unassigned") {
      const overall = overallStatus(booking as LegBooking);
      return (overall === "confirmed" || overall === "allocated")
        && Boolean(day)
        && day >= today
        && leg.status !== "cancelled"
        && leg.status !== "completed"
        && !leg.driverId;
    }
    return Boolean(day) && day >= today && leg.status !== "cancelled" && leg.status !== "completed";
  });
}

export function legStatusLabel(leg: JourneyLeg): string {
  if (leg.needsReview || leg.status === "needs_review") return "Needs review";
  return workflowStatusLabel(leg.status);
}

function resolved(status: JourneyLegStatus): boolean {
  return status === "completed" || status === "cancelled";
}

/**
 * Completing the outbound writes the outbound leg only.
 * The booking stays open until the return is completed or cancelled.
 * An already completed historical booking is left unchanged unless a return status is chosen.
 * Fare and payment fields are not modified.
 */
export function applyRequestedLegStatus<T extends LegBooking>(previous: Booking | null, next: T): T {
  if (!hasTimedReturn(next)) return next;
  const returnChoice = readLegStatus(next.returnStatus);
  const outboundChoice = readLegStatus(next.outboundStatus);
  const previousStatus = previous ? String(previous.status || "") : "";
  const nextStatus = String(next.status || "");
  const wasCompleted = previous
    ? effectiveWorkflowStatus(previous) === "completed" || previousStatus === "completed"
    : false;
  const markingCompleted = nextStatus === "completed" && !wasCompleted;
  if (!markingCompleted && !returnChoice && !outboundChoice) return next;

  const outboundStatus: JourneyLegStatus = markingCompleted
    ? "completed"
    : outboundChoice || (wasCompleted ? "completed" : readLegStatus(nextStatus) || "confirmed");
  const returnStatus: JourneyLegStatus = returnChoice || (markingCompleted ? "needs_review" : readLegStatus(nextStatus) || "confirmed");
  let status: Booking["status"] = next.status;
  if (resolved(outboundStatus) && resolved(returnStatus)) {
    status = outboundStatus === "cancelled" && returnStatus === "cancelled" ? "cancelled" : "completed";
  } else if (markingCompleted || nextStatus === "completed") {
    status = text(next.driverId) || text(next.returnDriverId) ? "allocated" : "confirmed";
  }
  const customerStatus = next.customerStatus === "completed" ? status : next.customerStatus;
  return {
    ...next,
    outboundStatus,
    returnStatus,
    status,
    adminStatus: status,
    ...(customerStatus ? { customerStatus } : {}),
  };
}

export interface LegacyReturnCorrection {
  bookingNumber: string;
  storedStatus: string;
  apply: false;
  proposed: {
    outboundStatus: "completed";
    returnStatus: "needs_review";
    status: "confirmed" | "allocated";
    adminStatus: "confirmed" | "allocated";
    returnDriverId: "";
  };
  unchanged: Array<"actualFare" | "amountReceivedPence" | "paymentStatus" | "driverId">;
}

function explicitLeg(booking: LegBooking, leg: JourneyLegName): JourneyLegStatus {
  const raw = leg === "return" ? booking.returnStatus : booking.outboundStatus;
  return readLegStatus(raw) || overallStatus(booking);
}

function overallAfterLegs(booking: LegBooking, outbound: JourneyLegStatus, returnStatus: JourneyLegStatus): string {
  if (!hasTimedReturn(booking)) return outbound === "completed" ? "completed" : outbound;
  const outboundDone = resolved(outbound);
  const returnDone = resolved(returnStatus);
  if (outboundDone && returnDone) {
    return outbound === "cancelled" && returnStatus === "cancelled" ? "cancelled" : "completed";
  }
  const openLeg = outboundDone ? "return" : "outbound";
  const openStatus = outboundDone ? returnStatus : outbound;
  const driver = openLeg === "return" ? text(booking.returnDriverId) : text(booking.driverId);
  if (openStatus === "allocated" || driver) return "allocated";
  return "confirmed";
}

/** Complete one leg from the jobs list. Fare and payment stay unchanged. */
export function completeJourneyLeg(booking: LegBooking, leg: JourneyLegName): {
  ok: true;
  patch: Record<string, string>;
  completedAtField: "outboundCompletedAt" | "returnCompletedAt";
  previousStatus: string;
  nextStatus: string;
} | { ok: false; error: string } {
  if (overallStatus(booking) === "cancelled") {
    return { ok: false, error: "This trip is cancelled." };
  }
  const current = explicitLeg(booking, leg);
  if (current === "completed") {
    return { ok: false, error: "This leg is already completed." };
  }
  if (current === "cancelled") {
    return { ok: false, error: "This leg is cancelled." };
  }
  const outbound = leg === "outbound" ? "completed" : explicitLeg(booking, "outbound");
  const returnStatus = hasTimedReturn(booking)
    ? (leg === "return" ? "completed" : explicitLeg(booking, "return"))
    : "confirmed";
  const status = overallAfterLegs(booking, outbound, returnStatus);
  const patch: Record<string, string> = {
    status,
    adminStatus: status,
    outboundStatus: outbound,
  };
  if (hasTimedReturn(booking)) patch.returnStatus = returnStatus;
  if (booking.customerStatus) patch.customerStatus = status;
  return {
    ok: true,
    patch,
    completedAtField: leg === "outbound" ? "outboundCompletedAt" : "returnCompletedAt",
    previousStatus: current,
    nextStatus: status,
  };
}

/** Set a leg journey status from the jobs list without opening the full form. */
export function setJourneyLegStatus(booking: LegBooking, leg: JourneyLegName, nextLegStatus: JourneyLegStatus): {
  ok: true;
  patch: Record<string, string>;
  completedAtField?: "outboundCompletedAt" | "returnCompletedAt";
  previousStatus: string;
  nextStatus: string;
} | { ok: false; error: string } {
  if (overallStatus(booking) === "cancelled" && nextLegStatus !== "cancelled") {
    return { ok: false, error: "Reopen a cancelled booking from the full form." };
  }
  if (!LEG_STATUSES.has(nextLegStatus) || nextLegStatus === "needs_review") {
    return { ok: false, error: "Choose a valid journey status." };
  }
  if (nextLegStatus === "completed") return completeJourneyLeg(booking, leg);
  const outbound = leg === "outbound" ? nextLegStatus : explicitLeg(booking, "outbound");
  const returnStatus = hasTimedReturn(booking)
    ? (leg === "return" ? nextLegStatus : explicitLeg(booking, "return"))
    : "confirmed";
  const status = overallAfterLegs(booking, outbound, returnStatus);
  const patch: Record<string, string> = {
    status,
    adminStatus: status,
    outboundStatus: outbound,
  };
  if (hasTimedReturn(booking)) patch.returnStatus = returnStatus;
  if (booking.customerStatus) patch.customerStatus = status;
  return {
    ok: true,
    patch,
    previousStatus: explicitLeg(booking, leg),
    nextStatus: status,
  };
}

/** Office reopens one completed leg. Fare, payment, route, driver and vehicle are not included. */
export function reopenCompletedLeg(booking: LegBooking, leg: JourneyLegName): {
  ok: true;
  patch: Record<string, string>;
  previousStatus: string;
  nextStatus: string;
} | { ok: false; error: string } {
  if (explicitLeg(booking, leg) !== "completed" || overallStatus(booking) === "cancelled") {
    return { ok: false, error: "This trip is not completed." };
  }
  const nextLeg: JourneyLegStatus = (leg === "return" ? text(booking.returnDriverId) : text(booking.driverId))
    ? "allocated"
    : "confirmed";
  const outbound = leg === "outbound" ? nextLeg : explicitLeg(booking, "outbound");
  const returnStatus = hasTimedReturn(booking)
    ? (leg === "return" ? nextLeg : explicitLeg(booking, "return"))
    : "confirmed";
  const status = overallAfterLegs(booking, outbound, returnStatus);
  const patch: Record<string, string> = {
    status,
    adminStatus: status,
    outboundStatus: outbound,
  };
  if (hasTimedReturn(booking)) patch.returnStatus = returnStatus;
  if (booking.customerStatus) patch.customerStatus = status;
  return { ok: true, patch, previousStatus: "completed", nextStatus: status };
}

/** Prepared for review. This does not write the booking. */
export function proposedLegacyReturnCorrection(booking: Booking, now: Date = new Date()): LegacyReturnCorrection | null {
  const ret = journeyLegs(booking, now).find((leg) => leg.leg === "return");
  if (!ret?.needsReview) return null;
  const next = text(booking.driverId) ? "allocated" : "confirmed";
  return {
    bookingNumber: booking.bookingNumber,
    storedStatus: booking.status,
    apply: false,
    proposed: {
      outboundStatus: "completed",
      returnStatus: "needs_review",
      status: next,
      adminStatus: next,
      returnDriverId: "",
    },
    unchanged: ["actualFare", "amountReceivedPence", "paymentStatus", "driverId"],
  };
}
