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

export function vehicleSuitability(
  vehicle: FleetVehicle | undefined,
  vehicleType?: string | null,
  passengers?: number | null
): { warning: string; block: boolean } {
  if (!vehicle) return { warning: "", block: false };
  const seats = Number(vehicle.seats);
  const knownSeats = Number.isFinite(seats) && seats > 0;
  const pax = Number(passengers || 0);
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
  bookedType?: string | null;
  vehicles: FleetVehicle[];
}): { vehicleId: string; notice: string; requireManual: boolean } {
  if (!input.nextDriverId) return { vehicleId: "", notice: "", requireManual: false };
  if (input.nextDriverId === input.previousDriverId) {
    return { vehicleId: input.currentVehicleId, notice: "", requireManual: false };
  }
  const preferred = input.vehicles.find((vehicle) => vehicle.id && vehicle.id === input.defaultVehicleId);
  if (!preferred?.id) {
    return {
      vehicleId: "",
      notice: "This driver has no default vehicle. Choose the vehicle for this journey.",
      requireManual: true,
    };
  }
  if (isEightSeaterBooking(input.bookedType) && !(Number(preferred.seats) >= 8)) {
    return {
      vehicleId: "",
      notice: "The driver's usual vehicle is not recorded as an 8-seater. Choose a suitable vehicle. This booking is not changed to a Standard Car.",
      requireManual: true,
    };
  }
  return { vehicleId: preferred.id, notice: "", requireManual: false };
}
