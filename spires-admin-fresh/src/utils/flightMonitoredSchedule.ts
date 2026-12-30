export type FlightMonitoredForm = {
  airportCollection?: boolean;
  collectionArrangement?: string;
  collectionLocationKind?: string;
  pickupTime?: string;
  dateTime?: string;
  arrivalDate?: string;
};

export function isFlightMonitoredOutbound(form: FlightMonitoredForm): boolean {
  return form.airportCollection === true
    && form.collectionLocationKind !== "hotel"
    && form.collectionArrangement !== "fixed_time";
}

/** Switching to flight monitored must not keep a default or previously agreed clock time as if it were landing. */
export function switchToFlightMonitoredOutbound<T extends FlightMonitoredForm>(form: T, dateHint = ""): T {
  return {
    ...form,
    pickupTimeToBeConfirmed: false,
    airportCollection: true,
    airportDropOff: false,
    collectionArrangement: "flight_monitored",
    arrivalDate: form.arrivalDate || dateHint,
    pickupTime: "",
  } as T;
}

export function outboundScheduleSource(form: FlightMonitoredForm): string {
  if (isFlightMonitoredOutbound(form)) return String(form.pickupTime || "");
  return String(form.pickupTime || form.dateTime || "");
}
