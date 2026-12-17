import type { Booking, Driver, Vehicle } from "../types/types";
import { allocationConflict, vehicleSuitability } from "./allocation";
import {
  formatTimeUntil,
  getUpcomingBookings,
  returnsToReview,
  type UpcomingReminder,
} from "./bookingSchedule";
import { journeyLegs, londonDayKey, shiftLondonDay, type JourneyLeg } from "./journeyLegs";

export type DashboardWindow = "today" | "tomorrow" | "week" | "month";

export interface DashboardJob extends UpcomingReminder {
  day: string;
  overdue: boolean;
}

export interface AttentionJob extends DashboardJob {
  reason: string;
}

const OPEN = new Set(["pending", "awaiting_customer_confirmation", "quote_rejected", "confirmed", "allocated", "needs_review"]);

export function shortPlace(value: string): string {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "—";
  const airport = text.match(/\b(Heathrow|Gatwick|Stansted|Luton|Birmingham Airport|Bristol Airport|London City)(?:\s+Terminal\s*\d)?/i);
  if (airport) return airport[0].replace(/\s+/g, " ");
  const first = text.split(",")[0].trim();
  return first.length > 42 ? `${first.slice(0, 40)}…` : first;
}

export function dayHeading(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === shiftLondonDay(today, 1)) return "Tomorrow";
  const [year, month, date] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, date, 12)));
}

export function pickupClock(value: Date): string {
  return value.toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
}

function openLeg(booking: Booking, leg: JourneyLeg, now: Date): DashboardJob | null {
  if (!leg.pickupAt || !OPEN.has(leg.status)) return null;
  const day = londonDayKey(leg.pickupAt);
  if (!day) return null;
  const reminder = getUpcomingBookings([booking], new Date(leg.pickupAt.getTime() - 1000), {
    withinMs: 60 * 1000,
  }).find((item) => item.leg === leg.leg);
  const base: UpcomingReminder = reminder || {
    booking,
    pickupAt: leg.pickupAt,
    leg: leg.leg,
    label: leg.label,
    pickupLocation: leg.pickupLocation,
    destination: leg.destination,
    driverId: leg.driverId,
    needsReview: leg.needsReview,
    statusLabel: leg.status === "needs_review" ? "Needs review" : leg.status.replace(/_/g, " "),
    showLabel: leg.leg === "return",
  };
  return { ...base, day, overdue: leg.pickupAt.getTime() < now.getTime() };
}

export function jobsInWindow(bookings: Booking[], now: Date, window: DashboardWindow): DashboardJob[] {
  const today = londonDayKey(now);
  const start = window === "tomorrow" ? shiftLondonDay(today, 1) : today;
  const end = shiftLondonDay(today, window === "today" ? 0 : window === "tomorrow" ? 1 : window === "week" ? 6 : 29);
  const items: DashboardJob[] = [];
  for (const booking of bookings) {
    if (booking.status === "cancelled") continue;
    for (const leg of journeyLegs(booking, now)) {
      const job = openLeg(booking, leg, now);
      if (!job || job.day < start || job.day > end) continue;
      items.push(job);
    }
  }
  items.sort((a, b) => a.pickupAt.getTime() - b.pickupAt.getTime());
  return items;
}

export function attentionJobs(bookings: Booking[], now: Date): AttentionJob[] {
  const today = londonDayKey(now);
  const seen = new Set<string>();
  const items: AttentionJob[] = [];
  for (const item of returnsToReview(bookings, now, 0)) {
    const day = londonDayKey(item.pickupAt);
    if (!day || day >= today) continue;
    const key = `${item.booking.id || item.booking.bookingNumber}-return`;
    seen.add(key);
    items.push({
      ...item,
      day,
      overdue: item.pickupAt.getTime() < now.getTime(),
      reason: "The return was not marked completed.",
    });
  }
  for (const booking of bookings) {
    if (booking.status === "cancelled") continue;
    for (const leg of journeyLegs(booking, now)) {
      const job = openLeg(booking, leg, now);
      if (!job || job.day >= today) continue;
      const key = `${booking.id || booking.bookingNumber}-${leg.leg}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        ...job,
        reason: leg.leg === "return"
          ? "The return date has passed and it is still open."
          : "The pickup time has passed and the journey is still open.",
      });
    }
  }
  items.sort((a, b) => a.pickupAt.getTime() - b.pickupAt.getTime());
  return items;
}

export function dashboardCounts(bookings: Booking[], now: Date) {
  const open = jobsInWindow(bookings, now, "month");
  const today = londonDayKey(now);
  const tomorrow = shiftLondonDay(today, 1);
  const weekEnd = shiftLondonDay(today, 6);
  return {
    today: open.filter((job) => job.day === today).length,
    tomorrow: open.filter((job) => job.day === tomorrow).length,
    week: open.filter((job) => job.day <= weekEnd).length,
    unassigned: open.filter((job) => !job.driverId).length,
    awaiting: bookings.filter((booking) => booking.status === "awaiting_customer_confirmation").length,
    review: attentionJobs(bookings, now).length,
  };
}

export function journeyKind(booking: Booking, leg: JourneyLeg["leg"]): string {
  if (booking.bookingType !== "return" && !booking.returnPickupTime && !booking.returnDateTime) return "One way";
  return leg === "return" ? "Return" : "Outbound";
}

export function statusTone(job: DashboardJob): "ok" | "wait" | "urgent" {
  if (job.needsReview || job.overdue || job.statusLabel === "Needs review") return "urgent";
  if (!job.driverId || job.booking.status === "awaiting_customer_confirmation" || job.booking.status === "quote_rejected" || job.booking.status === "pending") return "wait";
  return "ok";
}

export function countdown(job: DashboardJob, now: Date): string {
  if (job.overdue) return "Pickup time has passed";
  return formatTimeUntil(job.pickupAt, now);
}

export interface AllocationCheck {
  block: string;
  warnings: string[];
}

export function checkAllocation(input: {
  booking: Booking;
  leg: "outbound" | "return";
  driver?: Driver;
  vehicle?: Vehicle;
  bookings: Booking[];
}): AllocationCheck {
  const driverId = input.driver?.id || "";
  const vehicleId = input.vehicle?.id || "";
  if (!driverId) return { block: "", warnings: [] };
  if (!vehicleId) return { block: "Choose a vehicle for this journey.", warnings: [] };
  const details = input.booking as Booking & {
    passengers?: number;
    luggage?: number | string;
    assistanceRequested?: boolean;
    walkingAid?: boolean;
    wheelchairCarriage?: boolean;
  };
  const conflict = allocationConflict(input.booking, input.leg, driverId, vehicleId, input.bookings);
  const rav4Required = Boolean((input.booking as { rav4Upgrade?: { status?: string } }).rav4Upgrade?.status === "confirmed");
  const fit = vehicleSuitability(input.vehicle, input.booking.vehicleType, details.passengers, rav4Required);
  if (fit.block) return { block: fit.warning, warnings: [] };
  const warnings: string[] = [];
  if (fit.warning) warnings.push(fit.warning);
  if (conflict) warnings.push(`${conflict} You can still allocate this journey if the driver can make the pickup.`);
  warnings.push(`No availability diary is recorded for ${input.driver?.name || "this driver"}. A clear diary is not the same as being free.`);
  const luggage = Number(details.luggage || 0);
  if (luggage > 0) warnings.push(`${luggage} luggage item${luggage === 1 ? "" : "s"} recorded. Luggage space is not stored on the vehicle.`);
  const assistance = details;
  if (assistance.assistanceRequested || assistance.walkingAid || assistance.wheelchairCarriage) {
    warnings.push("This booking includes passenger assistance or mobility equipment. Confirm the driver can take it.");
  }
  const when = input.leg === "return" ? input.booking.returnPickupTime || input.booking.returnDateTime : input.booking.pickupTime || input.booking.dateTime;
  const at = new Date(when || "").getTime();
  const day = londonDayKey(when);
  if (day && Number.isFinite(at)) {
    for (const other of input.bookings) {
      if (!other.id || other.id === input.booking.id || other.status === "cancelled") continue;
      for (const leg of journeyLegs(other)) {
        if (leg.status === "cancelled" || leg.status === "completed") continue;
        if (leg.driverId !== driverId || !leg.pickupAt) continue;
        if (londonDayKey(leg.pickupAt) !== day) continue;
        if (Math.abs(leg.pickupAt.getTime() - at) <= 90 * 60 * 1000) continue;
        warnings.push(`Another journey for this driver is on the same day. Travel time between them is not recorded.`);
        break;
      }
    }
  }
  return { block: "", warnings };
}
