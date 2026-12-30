import type { Booking } from "../types/types";
import { getBookingPickupDate, returnsToReview } from "./bookingSchedule";
import { bookingNextAction } from "./bookingNextAction";
import { effectiveWorkflowStatus } from "./bookingWorkflow";
import { journeyLegs } from "./journeyLegs";
import { formatPickupDisplay } from "./bookingSchedule";

export type TodayQueueRow = {
  key: string;
  booking: Booking;
  pickupAt: Date;
  route: string;
  legLabel?: string;
  nextAction: string;
  note?: string;
  whenLabel?: string;
};

export type TodayQueues = {
  newEnquiries: TodayQueueRow[];
  todaysJobs: TodayQueueRow[];
  tomorrowsJobs: TodayQueueRow[];
  unassigned: TodayQueueRow[];
  exceptions: TodayQueueRow[];
  historical: TodayQueueRow[];
};

const CLOSED_DISPATCH = new Set(["cancelled", "disputed", "quote_rejected", "no_show"]);
const ENQUIRY = new Set(["pending", "awaiting_customer_confirmation", "awaiting_deposit", "customer_accepted", "disputed"]);

function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
}

function routeOf(pickup: string, destination: string): string {
  return [pickup, destination].map((p) => p.trim()).filter(Boolean).join(" → ") || "—";
}

function todayWhenLabel(booking: Booking, leg: "outbound" | "return", pickupAt: Date, timeRecorded: boolean, now: Date): string {
  if (timeRecorded) return formatPickupDisplay(pickupAt, now);
  const row = booking as Booking & {
    airportCollection?: boolean;
    collectionArrangement?: string;
    landingTime?: string;
    returnAirportCollection?: boolean;
    returnCollectionArrangement?: string;
    returnLandingTime?: string;
  };
  const monitored = leg === "return"
    ? row.returnAirportCollection === true && row.returnCollectionArrangement !== "fixed_time"
    : row.airportCollection === true && row.collectionArrangement !== "fixed_time";
  const landing = String((leg === "return" ? row.returnLandingTime : row.landingTime) || "").trim();
  if (monitored && landing) return `Pickup after ${landing} scheduled arrival`;
  if (monitored) return "Flight-monitored collection";
  return pickupAt.toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" });
}

function closedForDispatch(booking: Booking, status: string, legStatus: string): boolean {
  return CLOSED_DISPATCH.has(status) || CLOSED_DISPATCH.has(legStatus) || CLOSED_DISPATCH.has(String(booking.status || ""));
}

export function buildTodayQueues(bookings: Booking[], now: Date): TodayQueues {
  const todayStart = startOfLocalDay(now);
  const tomorrowStart = addDays(todayStart, 1);
  const dayAfter = addDays(todayStart, 2);
  const newEnquiries: TodayQueueRow[] = [];
  const todaysJobs: TodayQueueRow[] = [];
  const tomorrowsJobs: TodayQueueRow[] = [];
  const unassigned: TodayQueueRow[] = [];
  const exceptions: TodayQueueRow[] = [];
  const historical: TodayQueueRow[] = [];
  const shown = new Set<string>();

  for (const booking of bookings) {
    const status = effectiveWorkflowStatus(booking);
    if (status === "cancelled" || booking.status === "cancelled") continue;

    if (ENQUIRY.has(status)) {
      const pickup = getBookingPickupDate(booking) || now;
      newEnquiries.push({
        key: `enq-${booking.id || booking.bookingNumber}`,
        booking,
        pickupAt: pickup,
        route: routeOf(booking.pickupLocation || "", booking.destination || ""),
        nextAction: bookingNextAction(booking).label,
      });
    }

    if (CLOSED_DISPATCH.has(status) || CLOSED_DISPATCH.has(String(booking.status || ""))) continue;
    if (ENQUIRY.has(status)) continue;

    for (const leg of journeyLegs(booking, now)) {
      if (!leg.pickupAt || leg.status === "cancelled") continue;
      if (closedForDispatch(booking, status, leg.status)) continue;
      const t = leg.pickupAt.getTime();
      const key = `${booking.id || booking.bookingNumber}-${leg.leg}`;
      const row: TodayQueueRow = {
        key,
        booking,
        pickupAt: leg.pickupAt,
        route: routeOf(leg.pickupLocation, leg.destination),
        legLabel: leg.leg === "return" || journeyLegs(booking).length > 1 ? leg.label : undefined,
        nextAction: leg.needsReview ? "Needs review" : bookingNextAction(booking, leg.leg, now).label,
        note: leg.leg === "return" && !leg.driverId ? "Driver not confirmed" : undefined,
        whenLabel: todayWhenLabel(booking, leg.leg, leg.pickupAt, leg.timeRecorded, now),
      };
      const operational = status === "confirmed" || status === "allocated" || leg.status === "confirmed" || leg.status === "allocated" || leg.needsReview;
      const incomplete = leg.status !== "completed";
      const overdueToday =
        incomplete &&
        t < now.getTime() - 60 * 1000 &&
        t >= todayStart.getTime();
      if (overdueToday && !shown.has(key)) {
        exceptions.push({ ...row, key: `overdue-${key}`, nextAction: "Overdue incomplete", note: row.note });
        shown.add(key);
        continue;
      }

      if (incomplete && t >= todayStart.getTime() && t < tomorrowStart.getTime()) {
        todaysJobs.push(row);
        shown.add(key);
      } else if (incomplete && t >= tomorrowStart.getTime() && t < dayAfter.getTime()) {
        tomorrowsJobs.push(row);
        shown.add(key);
      }

      if (leg.needsReview && !shown.has(key)) {
        if (t < todayStart.getTime()) historical.push({ ...row, key: `hist-${key}` });
        else exceptions.push({ ...row, key: `review-${key}` });
        shown.add(key);
      }

      if (
        operational &&
        incomplete &&
        !leg.driverId &&
        t >= todayStart.getTime() &&
        !shown.has(key)
      ) {
        unassigned.push({ ...row, key: `unassigned-${key}` });
        shown.add(key);
      }

      if (incomplete && t < todayStart.getTime() && !shown.has(key)) {
        historical.push({
          ...row,
          key: `hist-${key}`,
          nextAction: !leg.driverId ? "Historical unassigned" : "Historical review",
          note: row.note,
        });
        shown.add(key);
      }
    }
  }

  for (const item of returnsToReview(bookings, now, 0)) {
    const status = effectiveWorkflowStatus(item.booking);
    if (CLOSED_DISPATCH.has(status) || CLOSED_DISPATCH.has(String(item.booking.status || ""))) continue;
    if (ENQUIRY.has(status)) continue;
    const key = `${item.booking.id || item.booking.bookingNumber}-${item.leg}`;
    if (shown.has(key)) continue;
    const row: TodayQueueRow = {
      key: `review-${key}`,
      booking: item.booking,
      pickupAt: item.pickupAt,
      route: routeOf(item.pickupLocation, item.destination),
      legLabel: "Return",
      nextAction: "Needs review",
      note: item.driverId ? "Return still open after outbound completed" : "Driver not confirmed",
      whenLabel: todayWhenLabel(item.booking, "return", item.pickupAt, Boolean((item.booking as Booking & { returnPickupTime?: string; returnDateTime?: string }).returnPickupTime || (item.booking as Booking & { returnDateTime?: string }).returnDateTime), now),
    };
    if (item.pickupAt.getTime() < todayStart.getTime()) historical.push({ ...row, key: `hist-${key}` });
    else exceptions.push(row);
    shown.add(key);
  }

  const byTime = (a: TodayQueueRow, b: TodayQueueRow) => a.pickupAt.getTime() - b.pickupAt.getTime();
  newEnquiries.sort(byTime);
  todaysJobs.sort(byTime);
  tomorrowsJobs.sort(byTime);
  unassigned.sort(byTime);
  exceptions.sort(byTime);
  historical.sort(byTime);

  return { newEnquiries, todaysJobs, tomorrowsJobs, unassigned, exceptions, historical };
}

export function queueMembership(queues: TodayQueues): Record<string, string[]> {
  const ids = (rows: TodayQueueRow[]) => rows.map((row) => String(row.booking.bookingNumber || row.booking.id || ""));
  return {
    newEnquiries: ids(queues.newEnquiries),
    todaysJobs: ids(queues.todaysJobs),
    tomorrowsJobs: ids(queues.tomorrowsJobs),
    unassigned: ids(queues.unassigned),
    exceptions: ids(queues.exceptions),
    historical: ids(queues.historical),
  };
}
