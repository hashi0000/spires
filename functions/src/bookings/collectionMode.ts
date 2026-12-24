export type CollectionMode = "fixed_time" | "flight_monitored" | "flexible" | "";

function text(value: unknown): string {
  return String(value || "").trim();
}

function airportCollection(booking: Record<string, unknown>, leg: "outbound" | "return"): boolean {
  return leg === "return" ? booking.returnAirportCollection === true : booking.airportCollection === true;
}

function arrangement(booking: Record<string, unknown>, leg: "outbound" | "return"): string {
  return text(leg === "return" ? booking.returnCollectionArrangement : booking.collectionArrangement);
}

function locationKind(booking: Record<string, unknown>, leg: "outbound" | "return"): string {
  return text(leg === "return" ? booking.returnCollectionLocationKind : booking.collectionLocationKind);
}

function timedPickup(booking: Record<string, unknown>, leg: "outbound" | "return"): string {
  return text(leg === "return" ? (booking.returnPickupTime || booking.returnDateTime) : (booking.pickupTime || booking.dateTime));
}

/** Flight-monitored airport collections take precedence over the legacy openReturn flag. */
export function flightMonitoredLeg(booking: Record<string, unknown>, leg: "outbound" | "return"): boolean {
  const airport = airportCollection(booking, leg);
  const mode = arrangement(booking, leg);
  const kind = locationKind(booking, leg);
  if (airport && mode !== "fixed_time" && kind !== "hotel") return true;
  const flight = text(leg === "return" ? booking.returnFlightNumber : booking.flightNumber);
  const landing = text(leg === "return" ? booking.returnLandingTime : booking.landingTime);
  return Boolean(flight && landing && airport);
}

export function collectionMode(booking: Record<string, unknown> | null | undefined, leg: "outbound" | "return"): CollectionMode {
  const row = booking || {};
  if (flightMonitoredLeg(row, leg)) return "flight_monitored";
  if (arrangement(row, leg) === "fixed_time" || locationKind(row, leg) === "hotel" || timedPickup(row, leg)) return "fixed_time";
  const flexible = leg === "return"
    ? row.openReturn === true || row.returnTimeToBeConfirmed === true
    : row.pickupTimeToBeConfirmed === true;
  return flexible ? "flexible" : "";
}
