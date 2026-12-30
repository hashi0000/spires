import { Booking, Driver } from "../types/types";
import { getBookingPickupDate, isActiveBookingStatus } from "./bookingSchedule";
import { hasTimedReturn, journeyLegs, openJourneyLegs } from "./journeyLegs";
import { addLocalDays, startOfLocalDay } from "./bookingDateTime";
import { formatVehicleTypeLabel } from "./vehicleTypes";
import { generateSpiresBookingNumber } from "./bookingNumber";

export const FAMILY_JOB_DRAFT_KEY = "spires_family_job_draft";
export const FAMILY_CONFLICT_WINDOW_MS = 90 * 60 * 1000;

export type FamilyJobView = "today" | "tomorrow" | "week" | "calendar";

export type FamilyVehicleRequired = "standard" | "8_seater" | "multiple" | "executive";

export type FamilyJobDraft = {
  pickupLocation: string;
  destination: string;
  pickupDate: string;
  pickupTime: string;
  hirerName: string;
  hirerPhone: string;
  vehicleType: FamilyVehicleRequired;
  driverId: string;
  actualFare: string;
  paymentStatus: "" | "pending" | "paid" | "partial";
  flightNumber: string;
  notes: string;
};

export function familyVehicleChoices(current?: string): { value: FamilyVehicleRequired; label: string }[] {
  if (current === "executive") return [...FAMILY_VEHICLE_OPTIONS, { value: "executive", label: "Executive Car" }];
  return FAMILY_VEHICLE_OPTIONS;
}

export const FAMILY_VEHICLE_OPTIONS: { value: FamilyVehicleRequired; label: string }[] = [
  { value: "standard", label: "Standard car" },
  { value: "8_seater", label: "Mercedes Vito" },
  { value: "multiple", label: "Multiple vehicles" },
];

export const emptyFamilyJobDraft = (): FamilyJobDraft => ({
  pickupLocation: "",
  destination: "",
  pickupDate: "",
  pickupTime: "",
  hirerName: "",
  hirerPhone: "",
  vehicleType: "standard",
  driverId: "",
  actualFare: "",
  paymentStatus: "",
  flightNumber: "",
  notes: "",
});

const DRIVER_COLOURS = ["#002147", "#1d4e89", "#0f766e", "#7c3aed", "#9a3412", "#be185d", "#365314"];

export function driverColour(driverId?: string): string {
  if (!driverId) return "#b45309";
  let hash = 0;
  for (let i = 0; i < driverId.length; i += 1) {
    hash = (hash * 31 + driverId.charCodeAt(i)) >>> 0;
  }
  return DRIVER_COLOURS[hash % DRIVER_COLOURS.length];
}

export function isCancelledJob(booking: Booking): boolean {
  return booking.status === "cancelled" || (booking as { customerStatus?: string }).customerStatus === "cancelled";
}

export function isCompletedJob(booking: Booking): boolean {
  if (hasTimedReturn(booking)) {
    const legs = journeyLegs(booking);
    return legs.length > 0
      && legs.every((leg) => leg.status === "completed" || leg.status === "cancelled")
      && legs.some((leg) => leg.status === "completed");
  }
  const customerStatus = (booking as { customerStatus?: string }).customerStatus;
  return [booking.status, booking.adminStatus, customerStatus].some(
    (value) => value === "completed"
  );
}

export function isUnassignedJob(booking: Booking): boolean {
  if (hasTimedReturn(booking)) {
    const open = openJourneyLegs(booking);
    if (open.length > 0) return open.some((leg) => !leg.driverId);
  }
  return !String(booking.driverId || "").trim();
}

function jobHasDriver(booking: Booking, driverId: string): boolean {
  if (!hasTimedReturn(booking)) return booking.driverId === driverId;
  const open = openJourneyLegs(booking);
  if (!open.length) return booking.driverId === driverId;
  return open.some((leg) => leg.driverId === driverId);
}

function nextOpenTime(booking: Booking): number {
  const times = openJourneyLegs(booking)
    .map((leg) => leg.pickupAt?.getTime() || 0)
    .filter((value) => value > 0);
  if (times.length) return Math.min(...times);
  return getBookingPickupDate(booking)?.getTime() ?? 0;
}

export function familyVehicleLabel(type?: string | null): string {
  if (type === "8_seater" || type === "8-seater") return "Mercedes Vito";
  if (type === "multiple") return "Multiple vehicles";
  if (type === "standard") return "Standard car";
  return formatVehicleTypeLabel(type);
}

export function whatsappHref(phone: string, message?: string): string {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  const intl = digits.startsWith("0") ? `44${digits.slice(1)}` : digits;
  const text = message ? `?text=${encodeURIComponent(message)}` : "";
  return `https://wa.me/${intl}${text}`;
}

export function telHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  return digits ? `tel:${digits}` : "";
}

export function validateFamilyJobDraft(draft: FamilyJobDraft): string | null {
  if (!draft.pickupLocation.trim()) return "Enter a pickup location.";
  if (!draft.destination.trim()) return "Enter a drop off location.";
  if (!draft.pickupDate) return "Choose a pickup date.";
  if (!draft.pickupTime) return "Choose a pickup time.";
  if (!draft.hirerName.trim()) return "Enter the customer name.";
  if (!draft.hirerPhone.trim()) return "Enter the customer phone number.";
  if (draft.vehicleType !== "executive" && !FAMILY_VEHICLE_OPTIONS.some((option) => option.value === draft.vehicleType)) {
    return "Choose the vehicle required.";
  }
  return null;
}

export function loadFamilyJobDraft(): FamilyJobDraft {
  try {
    const raw = sessionStorage.getItem(FAMILY_JOB_DRAFT_KEY);
    if (!raw) return emptyFamilyJobDraft();
    return { ...emptyFamilyJobDraft(), ...(JSON.parse(raw) as Partial<FamilyJobDraft>) };
  } catch {
    return emptyFamilyJobDraft();
  }
}

export function saveFamilyJobDraft(draft: FamilyJobDraft): void {
  try {
    sessionStorage.setItem(FAMILY_JOB_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* ignore quota */
  }
}

export function clearFamilyJobDraft(): void {
  try {
    sessionStorage.removeItem(FAMILY_JOB_DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

function pickupInView(pickup: Date, view: FamilyJobView, now: Date, calendarDay?: Date): boolean {
  const startToday = startOfLocalDay(now);
  const startTomorrow = addLocalDays(startToday, 1);
  const startWeekEnd = addLocalDays(startToday, 7);
  if (view === "today") return pickup >= startToday && pickup < startTomorrow;
  if (view === "tomorrow") return pickup >= startTomorrow && pickup < addLocalDays(startTomorrow, 1);
  if (view === "week") return pickup >= startToday && pickup < startWeekEnd;
  if (!calendarDay) return true;
  const dayStart = startOfLocalDay(calendarDay);
  return pickup >= dayStart && pickup < addLocalDays(dayStart, 1);
}

export function bookingInView(booking: Booking, view: FamilyJobView, now: Date, calendarDay?: Date): boolean {
  const open = openJourneyLegs(booking)
    .map((leg) => leg.pickupAt)
    .filter((pickup): pickup is Date => pickup instanceof Date);
  const times = open.length > 0 ? open : [getBookingPickupDate(booking)].filter((pickup): pickup is Date => pickup instanceof Date);
  return times.some((pickup) => pickupInView(pickup, view, now, calendarDay));
}

export function sortJobsChronologically(bookings: Booking[]): Booking[] {
  return [...bookings].sort((a, b) => nextOpenTime(a) - nextOpenTime(b));
}

export type JobConflict = {
  bookingId: string;
  otherId: string;
  reason: "driver" | "vehicle";
};

export function findJobConflicts(bookings: Booking[]): JobConflict[] {
  const active = bookings.filter((row) => {
    if (!row.id || isCancelledJob(row) || isCompletedJob(row)) return false;
    if (hasTimedReturn(row)) return openJourneyLegs(row).length > 0;
    return isActiveBookingStatus(row.status);
  });
  const points = active.flatMap((row) => {
    const open = hasTimedReturn(row) ? openJourneyLegs(row) : [];
    const legs = open.length
      ? open
      : [{ pickupAt: getBookingPickupDate(row), driverId: row.driverId || "" }];
    return legs
      .filter((leg) => leg.pickupAt && row.id)
      .map((leg) => ({
        id: row.id as string,
        at: leg.pickupAt as Date,
        driverId: leg.driverId,
        vehicleId: "vehicleId" in leg ? leg.vehicleId : row.vehicleId,
        vehicleType: row.vehicleType,
      }));
  });
  const conflicts: JobConflict[] = [];
  const seen = new Set<string>();
  const push = (conflict: JobConflict) => {
    const key = `${conflict.bookingId}|${conflict.otherId}|${conflict.reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    conflicts.push(conflict);
  };
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const left = points[i];
      const right = points[j];
      if (left.id === right.id) continue;
      if (Math.abs(left.at.getTime() - right.at.getTime()) > FAMILY_CONFLICT_WINDOW_MS) continue;
      if (left.driverId && right.driverId && left.driverId === right.driverId) {
        push({ bookingId: left.id, otherId: right.id, reason: "driver" });
      }
      if (left.vehicleId && right.vehicleId && left.vehicleId === right.vehicleId) {
        push({ bookingId: left.id, otherId: right.id, reason: "vehicle" });
      } else {
        const leftVehicle = String(left.vehicleType || "").replace("-", "_");
        const rightVehicle = String(right.vehicleType || "").replace("-", "_");
        if (
          leftVehicle &&
          leftVehicle === rightVehicle &&
          (leftVehicle === "8_seater" || leftVehicle === "multiple")
        ) {
          push({ bookingId: left.id, otherId: right.id, reason: "vehicle" });
        }
      }
    }
  }
  return conflicts;
}

export function conflictsFor(bookingId: string, conflicts: JobConflict[]): JobConflict[] {
  return conflicts.filter((row) => row.bookingId === bookingId || row.otherId === bookingId);
}

export function matchesJobSearch(booking: Booking, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    booking.hirerName,
    booking.hirerPhone,
    booking.pickupLocation,
    booking.destination,
    booking.bookingNumber,
    booking.flightNumber,
    booking.notes,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export function filterFamilyJobs(
  bookings: Booking[],
  filters: {
    view: FamilyJobView;
    now: Date;
    calendarDay?: Date;
    driverId?: string;
    vehicleType?: string;
    query?: string;
    includeCancelled?: boolean;
  }
): Booking[] {
  return sortJobsChronologically(
    bookings.filter((booking) => {
      if (!filters.includeCancelled && isCancelledJob(booking)) return false;
      if (isCompletedJob(booking)) return false;
      if (!bookingInView(booking, filters.view, filters.now, filters.calendarDay)) return false;
      if (filters.driverId === "unassigned" && !isUnassignedJob(booking)) return false;
      if (filters.driverId && filters.driverId !== "unassigned" && !jobHasDriver(booking, filters.driverId)) {
        return false;
      }
      if (filters.vehicleType && booking.vehicleType !== filters.vehicleType) return false;
      if (!matchesJobSearch(booking, filters.query || "")) return false;
      return true;
    })
  );
}

export type FamilyActor = { uid: string; email: string };

export function buildFamilyCreatePayload(
  draft: FamilyJobDraft,
  pickupIso: string,
  actor: FamilyActor
): Record<string, unknown> {
  const bookingNumber = generateSpiresBookingNumber();
  const driverId = draft.driverId.trim();
  const fare = Number(draft.actualFare);
  return {
    bookingNumber,
    dateTime: pickupIso,
    pickupTime: pickupIso,
    pickupLocation: draft.pickupLocation.trim(),
    destination: draft.destination.trim(),
    hirerName: draft.hirerName.trim(),
    hirerPhone: draft.hirerPhone.trim(),
    hirerAddress: "",
    bookingMethod: "telephone",
    bookingType: "one_way",
    vehicleType: draft.vehicleType,
    status: driverId ? "allocated" : "confirmed",
    flightNumber: draft.flightNumber.trim(),
    notes: draft.notes.trim(),
    source: "family",
    createdByEmail: actor.email,
    createdByUid: actor.uid,
    updatedByEmail: actor.email,
    updatedByUid: actor.uid,
    revision: 1,
    ...(driverId ? { driverId, allocatedTime: new Date().toISOString() } : {}),
    ...(Number.isFinite(fare) && draft.actualFare.trim() ? { actualFare: fare } : {}),
  };
}

export function buildFamilyUpdatePayload(
  existing: Booking,
  draft: FamilyJobDraft,
  pickupIso: string,
  actor: FamilyActor
): Record<string, unknown> {
  if (isCompletedJob(existing)) {
    throw new Error("Completed jobs can only be corrected by the office.");
  }
  const driverId = draft.driverId.trim();
  const fare = Number(draft.actualFare);
  let nextStatus: Booking["status"] = "confirmed";
  if (existing.status === "cancelled") nextStatus = "cancelled";
  else if (existing.status === "completed") nextStatus = "completed";
  else if (existing.status === "pending" && !driverId) nextStatus = "pending";
  else if (driverId) nextStatus = "allocated";
  return {
    pickupTime: pickupIso,
    dateTime: pickupIso,
    pickupLocation: draft.pickupLocation.trim(),
    destination: draft.destination.trim(),
    hirerName: draft.hirerName.trim(),
    hirerPhone: draft.hirerPhone.trim(),
    vehicleType: draft.vehicleType,
    status: nextStatus,
    flightNumber: draft.flightNumber.trim(),
    notes: draft.notes.trim(),
    updatedByEmail: actor.email,
    updatedByUid: actor.uid,
    revision: Number((existing as { revision?: number }).revision || 0) + 1,
    ...(driverId ? { driverId } : { driverId: "" }),
    ...(Number.isFinite(fare) && draft.actualFare.trim() ? { actualFare: fare } : {}),
  };
}

export function buildFamilyCancelPayload(existing: Booking, actor: FamilyActor): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    status: "cancelled",
    cancelledAt: new Date().toISOString(),
    cancelledByEmail: actor.email,
    cancelledByUid: actor.uid,
    updatedByEmail: actor.email,
    updatedByUid: actor.uid,
    revision: Number((existing as { revision?: number }).revision || 0) + 1,
  };
  payload.adminStatus = "cancelled";
  payload.customerStatus = "cancelled";
  payload.outboundStatus = existing.outboundStatus === "completed" ? "completed" : "cancelled";
  if (existing.returnStatus) payload.returnStatus = existing.returnStatus === "completed" ? "completed" : "cancelled";
  if (existing.driverId) payload.previousDriverId = existing.driverId;
  if (existing.returnDriverId) payload.previousReturnDriverId = existing.returnDriverId;
  if (existing.vehicleId) payload.previousVehicleId = existing.vehicleId;
  if (existing.returnVehicleId) payload.previousReturnVehicleId = existing.returnVehicleId;
  payload.driverId = "";
  payload.returnDriverId = "";
  payload.vehicleId = "";
  payload.returnVehicleId = "";
  return payload;
}

export function draftFromBooking(booking: Booking): FamilyJobDraft {
  const pickup = getBookingPickupDate(booking);
  const pad = (n: number) => String(n).padStart(2, "0");
  const pickupDate = pickup
    ? `${pickup.getFullYear()}-${pad(pickup.getMonth() + 1)}-${pad(pickup.getDate())}`
    : "";
  const pickupTime = pickup ? `${pad(pickup.getHours())}:${pad(pickup.getMinutes())}` : "";
  const vehicleType: FamilyVehicleRequired =
    booking.vehicleType === "executive"
      ? "executive"
      : booking.vehicleType === "8_seater" || booking.vehicleType === "8-seater"
        ? "8_seater"
        : booking.vehicleType === "multiple"
          ? "multiple"
          : "standard";
  return {
    pickupLocation: booking.pickupLocation || "",
    destination: booking.destination || "",
    pickupDate,
    pickupTime,
    hirerName: booking.hirerName || "",
    hirerPhone: booking.hirerPhone || "",
    vehicleType,
    driverId: booking.driverId || "",
    actualFare: booking.actualFare != null ? String(booking.actualFare) : "",
    paymentStatus: (booking.paymentStatus as FamilyJobDraft["paymentStatus"]) || "",
    flightNumber: booking.flightNumber || "",
    notes: booking.notes || "",
  };
}

export function driverName(drivers: Driver[], driverId?: string): string {
  if (!driverId) return "Unassigned";
  return drivers.find((row) => row.id === driverId)?.name || "Unassigned";
}
