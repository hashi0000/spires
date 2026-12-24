import { collectionMode } from "../bookings/collectionMode";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Journey fields returned to quote pages. openReturn keeps the stored legacy meaning. */
export function quotePublicJourney(data: Record<string, unknown>, quote: Record<string, unknown> = {}) {
  return {
    returnPickupLocation: str(quote.returnPickupLocation) || str(data.returnPickupLocation),
    returnDestination: str(quote.returnDestination) || str(data.returnDestination),
    returnPickupTime: str(quote.returnPickupTime) || str(data.returnPickupTime),
    openReturn: data.openReturn === true,
    returnDate: str(data.returnDate) || str(data.returnArrivalDate),
    returnArrivalDate: str(data.returnArrivalDate) || str(data.returnDate),
    returnFlightNumber: str(data.returnFlightNumber),
    returnLandingTime: str(data.returnLandingTime),
    returnTerminal: str(data.returnTerminal),
    returnAirportCollection: data.returnAirportCollection === true,
    returnCollectionArrangement: str(data.returnCollectionArrangement),
    collectionMode: collectionMode(data, "outbound"),
    returnCollectionMode: collectionMode(data, "return"),
    returnNoticeNote: str(data.returnNoticeNote),
    flightNumber: str(data.flightNumber),
    collectionArrangement: str(data.collectionArrangement),
    collectionLocation: str(data.collectionLocation),
    airportCollection: data.airportCollection === true,
    landingTime: str(data.landingTime),
    terminal: str(data.terminal),
  };
}
