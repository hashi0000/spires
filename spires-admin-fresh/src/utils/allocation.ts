import type { Booking } from "../types/types";
import { hasTimedReturn, journeyLegs, readLegStatus } from "./journeyLegs";

export type FleetVehicle = {
  id?: string;
  registration?: string;
  make?: string;
  model?: string;
  seats?: number;
};

export function vehicleOptionLabel(vehicle: FleetVehicle): string {
  const name = [vehicle.make, vehicle.model].filter(Boolean).join(" ");
  return [name, vehicle.registration].filter(Boolean).join(" · ") || "Vehicle";
}

export function isEightSeaterBooking(vehicleType?: string | null): boolean {
  return vehicleType === "8_seater" || vehicleType === "8-seater";
}

export function isRav4FleetVehicle(vehicle: FleetVehicle | undefined): boolean {
  const text = [vehicle?.make, vehicle?.model].filter(Boolean).join(" ").toLowerCase();
  return /\brav4\b/.test(text);
}

export function vehicleSuitability(
  vehicle: FleetVehicle | undefined,
  vehicleType?: string | null,
  passengers?: number | null,
  rav4Required?: boolean
): { warning: string; block: boolean } {
  if (!vehicle) return { warning: "", block: false };
  const seats = Number(vehicle.seats);
  const knownSeats = Number.isFinite(seats) && seats > 0;
  const pax = Number(passengers || 0);
  if (rav4Required && !isRav4FleetVehicle(vehicle)) {
    return {
      warning: "This booking has a confirmed RAV4 upgrade. Choose a Toyota RAV4, or record a substitution refund if another suitable vehicle must be used.",
      block: true,
    };
  }
  if (isEightSeaterBooking(vehicleType) && knownSeats && seats < 8) {
    return {
      warning: "This vehicle is not an 8-seater. The booking stays an 8-seater until a suitable vehicle is chosen.",
      block: true,
    };
  }
  if (knownSeats && pax > seats) {
    return {
      warning: `This vehicle has ${seats} seats and the booking is for ${pax} passengers.`,
      block: true,
    };
  }
  if (isEightSeaterBooking(vehicleType) && !knownSeats) {
    return {
      warning: "Passenger seats are not recorded for this vehicle. Confirm it can carry this 8-seater booking.",
      block: false,
    };
  }
  return { warning: "", block: false };
}

export function suggestVehicleForDriver(input: {
  previousDriverId: string;
  nextDriverId: string;
  currentVehicleId: string;
  defaultVehicleId: string;
  secondaryVehicleId?: string;
  bookedType?: string | null;
  vehicles: FleetVehicle[];
}): { vehicleId: string; notice: string; requireManual: boolean } {
  if (!input.nextDriverId) return { vehicleId: "", notice: "", requireManual: false };
  if (input.nextDriverId === input.previousDriverId) {
    return { vehicleId: input.currentVehicleId, notice: "", requireManual: false };
  }
  const secondaryId = input.secondaryVehicleId && input.secondaryVehicleId !== input.defaultVehicleId ? input.secondaryVehicleId : "";
  const secondary = input.vehicles.find((vehicle) => vehicle.id && vehicle.id === secondaryId);
  const preferred = input.vehicles.find((vehicle) => vehicle.id && vehicle.id === input.defaultVehicleId);
  if (preferred?.id && secondary?.id) {
    return {
      vehicleId: "",
      notice: "This driver has two vehicles. Choose which one for this journey.",
      requireManual: true,
    };
  }
  const only = preferred?.id ? preferred : secondary;
  if (!only?.id) {
    return {
      vehicleId: "",
      notice: "This driver has no default vehicle. Choose the vehicle for this journey.",
      requireManual: true,
    };
  }
  if (isEightSeaterBooking(input.bookedType) && !(Number(only.seats) >= 8)) {
    return {
      vehicleId: "",
      notice: "The driver's usual vehicle is not recorded as an 8-seater. Choose a suitable vehicle. This booking is not changed to a Standard Car.",
      requireManual: true,
    };
  }
  return { vehicleId: only.id, notice: "", requireManual: false };
}

export const ALLOCATION_WINDOW_MS = 90 * 60 * 1000;

export function allocationConflict(
  booking: Booking,
  leg: "outbound" | "return" | "booking",
  driverId: string,
  vehicleId: string,
  others: Booking[]
): string {
  const when = leg === "return" ? booking.returnPickupTime || booking.returnDateTime : booking.pickupTime || booking.dateTime;
  const at = new Date(when || "").getTime();
  if (!Number.isFinite(at)) return "";
  for (const other of others) {
    if (!other.id || other.id === booking.id || other.status === "cancelled") continue;
    for (const point of journeyLegs(other)) {
      if (!point.pickupAt || point.status === "cancelled" || point.status === "completed") continue;
      if (Math.abs(point.pickupAt.getTime() - at) > ALLOCATION_WINDOW_MS) continue;
      if (driverId && point.driverId === driverId) return "That driver is already allocated to another journey within 90 minutes.";
      if (vehicleId && point.vehicleId === vehicleId) return "That vehicle is already allocated to another journey within 90 minutes.";
    }
  }
  return "";
}

function preservedLegStatus(explicit: unknown, hasDriver: boolean, overall: string): string {
  const current = readLegStatus(explicit);
  if (current === "completed" || current === "cancelled" || current === "needs_review") return current;
  if (hasDriver) return "allocated";
  if (current && current !== "allocated") return current;
  if (overall === "awaiting_customer_confirmation" || overall === "pending") return overall;
  return "confirmed";
}

export function allocationFields(leg: "outbound" | "return" | "booking", driverId: string, vehicleId: string): Record<string, string> {
  const fields: Record<string, string> = {};
  if (leg === "return") {
    fields.returnDriverId = driverId;
    fields.returnVehicleId = vehicleId;
  } else {
    fields.driverId = driverId;
    fields.vehicleId = vehicleId;
  }
  return fields;
}

/** Driver and vehicle for one leg. Fare, deposit, payment and earnings are not included. */
export function allocationUpdate(
  stored: Booking,
  leg: "outbound" | "return" | "booking",
  driverId: string,
  vehicleId: string
): Record<string, string> {
  const target: "outbound" | "return" = leg === "return" ? "return" : "outbound";
  const fields = allocationFields(target, driverId, vehicleId);
  if (stored.status === "cancelled" || stored.status === "completed") return fields;
  if (!hasTimedReturn(stored)) {
    const status = driverId ? "allocated" : stored.status === "allocated" ? "confirmed" : stored.status;
    return { ...fields, status, adminStatus: status, outboundStatus: driverId ? "allocated" : preservedLegStatus(stored.outboundStatus, false, stored.status) };
  }
  const outboundDriver = target === "outbound" ? driverId : String(stored.driverId || "");
  const returnDriver = target === "return" ? driverId : String(stored.returnDriverId || "");
  const outboundStatus = preservedLegStatus(stored.outboundStatus, Boolean(outboundDriver), stored.status);
  const returnStatus = preservedLegStatus(stored.returnStatus, Boolean(returnDriver), stored.status);
  const status = outboundDriver || returnDriver ? "allocated" : stored.status === "allocated" ? "confirmed" : stored.status;
  return { ...fields, outboundStatus, returnStatus, status, adminStatus: status };
}

export function pairedAllocationUpdate(
  stored: Booking,
  driverId: string,
  vehicleId: string,
  overwriteReturn: boolean
): { ok: true; fields: Record<string, string> } | { ok: false; error: string } {
  const existing = String(stored.returnDriverId || "");
  if (existing && existing !== driverId && !overwriteReturn) {
    return { ok: false, error: "The return already has a driver. Confirm before replacing that allocation." };
  }
  const outbound = allocationUpdate(stored, "outbound", driverId, vehicleId);
  const both = allocationUpdate({ ...stored, ...outbound } as Booking, "return", driverId, vehicleId);
  return { ok: true, fields: { ...outbound, ...both } };
}
