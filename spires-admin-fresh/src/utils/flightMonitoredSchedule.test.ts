import { isFlightMonitoredOutbound, outboundScheduleSource, switchToFlightMonitoredOutbound } from "./flightMonitoredSchedule";

describe("flight monitored schedule", () => {
  it("clears a prefilled pickup time when switching to flight monitored collection", () => {
    const next = switchToFlightMonitoredOutbound({
      pickupTime: "2026-12-30T15:20",
      dateTime: "2026-12-30T15:20",
      arrivalDate: "",
    }, "2026-12-30");
    expect(next.pickupTime).toBe("");
    expect(next.collectionArrangement).toBe("flight_monitored");
    expect(next.arrivalDate).toBe("2026-12-30");
    expect(isFlightMonitoredOutbound(next)).toBe(true);
  });

  it("does not fall back to the booking default time for a flight monitored pickup field", () => {
    expect(outboundScheduleSource({
      airportCollection: true,
      collectionArrangement: "flight_monitored",
      pickupTime: "",
      dateTime: "2026-12-30T15:20",
    })).toBe("");
  });
});
