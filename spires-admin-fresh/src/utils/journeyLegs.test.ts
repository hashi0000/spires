import { Booking } from "../types/types";
import { getUpcomingBookings, returnsToReview } from "./bookingSchedule";
import {
  applyRequestedLegStatus,
  completeJourneyLeg,
  hasTimedReturn,
  journeyLegs,
  legsForQuickView,
  londonDayKey,
  proposedLegacyReturnCorrection,
  reopenCompletedLeg,
  setJourneyLegStatus,
} from "./journeyLegs";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const NOW = new Date("2026-11-12T12:00:00Z");

function booking(partial: Partial<Booking> & { returnDateTime?: string; returnStatus?: string; outboundStatus?: string; returnDriverId?: string; customerStatus?: string }): Booking {
  return {
    id: partial.id || "sp-test-17",
    bookingNumber: partial.bookingNumber || "SP-TEST-17",
    dateTime: partial.dateTime || "2026-10-30T17:25:00Z",
    hirerName: "Customer",
    hirerAddress: "",
    hirerPhone: "",
    bookingMethod: "telephone",
    pickupTime: partial.pickupTime || "2026-10-30T17:25:00Z",
    pickupLocation: partial.pickupLocation || "42 Fictional Lane OX1 1ZZ",
    destination: partial.destination || "London Heathrow Terminal 2",
    status: partial.status || "confirmed",
    actualFare: partial.actualFare ?? 180,
    paymentStatus: partial.paymentStatus || "paid",
    amountReceivedPence: partial.amountReceivedPence ?? 18000,
    ...partial,
  };
}

function legacyReturn(partial: Partial<Booking> = {}): Booking {
  return booking({
    status: "completed",
    bookingType: "return",
    returnPickupTime: "2026-11-15T19:05:00Z",
    returnDateTime: "2026-11-15T19:05:00Z",
    returnPickupLocation: "London Heathrow Terminal 2",
    returnDestination: "42 Fictional Lane OX1 1ZZ",
    ...partial,
  });
}

describe("journey legs", () => {
  test("shows the confirmed return on its own day when the outbound is already in the past", () => {
    const row = legacyReturn({ status: "confirmed", paymentStatus: "paid" });
    const legs = journeyLegs(row, NOW);
    expect(legs[0].status).toBe("confirmed");
    expect(legs[1].needsReview).toBe(false);
    expect(legs[1].status).toBe("confirmed");
    expect(getUpcomingBookings([row], NOW, { withinMs: WEEK_MS }).map((item) => item.leg)).toEqual(["return"]);
    expect(proposedLegacyReturnCorrection(row, NOW)).toBeNull();
    expect(row.status).toBe("confirmed");
    expect(row.actualFare).toBe(180);
  });

  test("shows a completed outbound with a return inside the next 7 days", () => {
    const row = legacyReturn();
    const legs = journeyLegs(row, NOW);
    expect(legs).toHaveLength(2);
    expect(legs[0].status).toBe("completed");
    expect(legs[1].label).toBe("Return");
    expect(legs[1].status).toBe("needs_review");
    expect(legs[1].needsReview).toBe(true);
    expect(legs[1].driverId).toBe("");
    expect(legs[1].pickupLocation).toBe("London Heathrow Terminal 2");
    expect(legs[1].destination).toBe("42 Fictional Lane OX1 1ZZ");
    expect(legs[1].pickupAt?.toISOString()).toBe("2026-11-15T19:05:00.000Z");

    const upcoming = getUpcomingBookings([row], NOW, { withinMs: WEEK_MS });
    expect(upcoming.map((item) => item.leg)).toEqual(["return"]);
    expect(upcoming.map((item) => item.booking.bookingNumber)).toEqual(["SP-TEST-17"]);
    expect(upcoming[0].statusLabel).toBe("Needs review");
    expect(returnsToReview([row], NOW, WEEK_MS)).toEqual([]);
    expect(legsForQuickView(row, "upcoming", NOW).map((leg) => leg.leg)).toEqual(["return"]);
  });

  test("keeps both completed legs off the upcoming list and leaves the fare on the booking", () => {
    const row = legacyReturn({
      outboundStatus: "completed",
      returnStatus: "completed",
      returnDriverId: "driver-b",
    });
    expect(journeyLegs(row, NOW).every((leg) => leg.status === "completed")).toBe(true);
    expect(getUpcomingBookings([row], NOW, { withinMs: WEEK_MS })).toEqual([]);
    expect(row.actualFare).toBe(180);
    expect(row.amountReceivedPence).toBe(18000);
  });

  test("leaves a cancelled return out of upcoming journeys", () => {
    const row = legacyReturn({ outboundStatus: "completed", returnStatus: "cancelled" });
    expect(journeyLegs(row, NOW).find((leg) => leg.leg === "return")?.status).toBe("cancelled");
    expect(getUpcomingBookings([row], NOW, { withinMs: WEEK_MS })).toEqual([]);
    expect(proposedLegacyReturnCorrection(row, NOW)).toBeNull();
  });

  test("uses a different driver for the return", () => {
    const row = legacyReturn({
      status: "allocated",
      driverId: "driver-a",
      returnDriverId: "driver-b",
      outboundStatus: "completed",
      returnStatus: "allocated",
    });
    const legs = journeyLegs(row, NOW);
    expect(legs[0].driverId).toBe("driver-a");
    expect(legs[1].driverId).toBe("driver-b");
    expect(legs[1].needsReview).toBe(false);
    expect(getUpcomingBookings([row], NOW, { withinMs: WEEK_MS })[0].driverId).toBe("driver-b");
  });

  test("keeps one way bookings and open returns on the outbound journey", () => {
    const oneWay = booking({ status: "confirmed", pickupTime: "2026-11-14T10:00:00Z" });
    expect(hasTimedReturn(oneWay)).toBe(false);
    expect(journeyLegs(oneWay, NOW)).toHaveLength(1);
    expect(getUpcomingBookings([oneWay], NOW, { withinMs: WEEK_MS }).map((item) => item.leg)).toEqual(["outbound"]);

    const openReturn = booking({
      status: "confirmed",
      bookingType: "return",
      openReturn: true,
      returnDate: "2026-11-20",
      pickupTime: "2026-11-14T10:00:00Z",
      returnPickupLocation: "London Heathrow Terminal 2",
      returnDestination: "42 Fictional Lane OX1 1ZZ",
    });
    expect(hasTimedReturn(openReturn)).toBe(true);
    expect(journeyLegs(openReturn, NOW)).toHaveLength(2);
    expect(journeyLegs(openReturn, NOW)[1].timeRecorded).toBe(false);
    expect(londonDayKey(journeyLegs(openReturn, NOW)[1].pickupAt)).toBe("2026-11-20");
    expect(getUpcomingBookings([openReturn], NOW, { withinMs: WEEK_MS }).map((item) => item.leg)).toEqual(["outbound"]);
    expect(legsForQuickView(openReturn, "upcoming", NOW).map((leg) => leg.leg)).toEqual(["outbound", "return"]);
  });

  test("respects the 7 day window and the London day boundary", () => {
    const onTheBoundary = legacyReturn({ returnPickupTime: new Date(NOW.getTime() + WEEK_MS).toISOString(), returnDateTime: new Date(NOW.getTime() + WEEK_MS).toISOString() });
    const afterTheBoundary = legacyReturn({
      id: "later",
      returnPickupTime: new Date(NOW.getTime() + WEEK_MS + 1).toISOString(),
      returnDateTime: new Date(NOW.getTime() + WEEK_MS + 1).toISOString(),
    });
    expect(getUpcomingBookings([onTheBoundary], NOW, { withinMs: WEEK_MS })).toHaveLength(1);
    expect(getUpcomingBookings([afterTheBoundary], NOW, { withinMs: WEEK_MS })).toEqual([]);
    expect(returnsToReview([afterTheBoundary], NOW, WEEK_MS)).toHaveLength(1);
    expect(returnsToReview([onTheBoundary], NOW, WEEK_MS)).toEqual([]);

    const midnight = new Date("2026-11-12T23:30:00Z");
    const nextDay = legacyReturn({ returnPickupTime: "2026-11-13T00:00:00Z", returnDateTime: "2026-11-13T00:00:00Z" });
    expect(londonDayKey(midnight)).toBe("2026-11-12");
    expect(londonDayKey("2026-11-13T00:00:00Z")).toBe("2026-11-13");
    expect(legsForQuickView(nextDay, "today", midnight).map((leg) => leg.leg)).toEqual([]);
    expect(legsForQuickView(nextDay, "tomorrow", midnight).map((leg) => leg.leg)).toEqual(["return"]);
  });

  test("does not complete the return when the outbound is completed", () => {
    const previous = legacyReturn({ status: "allocated", driverId: "driver-a", returnStatus: undefined });
    const saved = applyRequestedLegStatus(previous, { ...previous, status: "completed" });
    expect(saved.outboundStatus).toBe("completed");
    expect(saved.returnStatus).toBe("needs_review");
    expect(saved.status).toBe("allocated");
    expect(saved.actualFare).toBe(180);
    expect(saved.amountReceivedPence).toBe(18000);
    expect(saved.paymentStatus).toBe("paid");
    expect(journeyLegs(saved, NOW).find((leg) => leg.leg === "return")?.status).toBe("needs_review");
  });

  test("completes the booking only when every required leg is resolved", () => {
    const previous = legacyReturn({ status: "allocated", outboundStatus: "completed", returnStatus: "allocated" });
    const completed = applyRequestedLegStatus(previous, { ...previous, returnStatus: "completed", status: "allocated" });
    expect(completed.status).toBe("completed");
    const cancelled = applyRequestedLegStatus(previous, { ...previous, returnStatus: "cancelled", status: "allocated" });
    expect(cancelled.status).toBe("completed");
    expect(cancelled.actualFare).toBe(previous.actualFare);
  });

  test("prepares a legacy correction without rewriting the stored booking", () => {
    const row = legacyReturn();
    const correction = proposedLegacyReturnCorrection(row, NOW);
    expect(correction).toMatchObject({
      bookingNumber: "SP-TEST-17",
      storedStatus: "completed",
      apply: false,
      proposed: {
        outboundStatus: "completed",
        returnStatus: "needs_review",
        status: "confirmed",
        returnDriverId: "",
      },
    });
    expect(row.status).toBe("completed");
    expect((row as { returnStatus?: string }).returnStatus).toBeUndefined();
    expect(correction?.unchanged).toEqual(["actualFare", "amountReceivedPence", "paymentStatus", "driverId"]);
  });

  test("completes only the selected return leg from the jobs list", () => {
    const row = legacyReturn({
      status: "allocated",
      outboundStatus: "completed",
      returnStatus: "allocated",
      driverId: "driver-a",
      returnDriverId: "driver-b",
      actualFare: 180,
      paymentStatus: "partial",
      amountReceivedPence: 3500,
    });
    const done = completeJourneyLeg(row, "return");
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.patch.returnStatus).toBe("completed");
    expect(done.patch.outboundStatus).toBe("completed");
    expect(done.patch.status).toBe("completed");
    expect(done.patch.actualFare).toBeUndefined();
    expect(done.patch.paymentStatus).toBeUndefined();
    const confirmed = setJourneyLegStatus(row, "return", "confirmed");
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    expect(confirmed.patch.returnStatus).toBe("confirmed");
    expect(confirmed.patch.outboundStatus).toBe("completed");
    expect(confirmed.patch.status).toBe("allocated");
  });

  test("reopens one completed leg and leaves the fare unchanged", () => {
    const row = legacyReturn({
      status: "completed",
      outboundStatus: "completed",
      returnStatus: "completed",
      driverId: "driver-a",
      returnDriverId: "driver-b",
      actualFare: 180,
      paymentStatus: "paid",
    });
    const undone = reopenCompletedLeg(row, "return");
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.patch.returnStatus).toBe("allocated");
    expect(undone.patch.outboundStatus).toBe("completed");
    expect(undone.patch.status).toBe("allocated");
    expect(undone.patch.actualFare).toBeUndefined();
    expect(journeyLegs({ ...row, ...undone.patch }, NOW).find((leg) => leg.leg === "outbound")?.status).toBe("completed");
    expect(journeyLegs({ ...row, ...undone.patch }, NOW).find((leg) => leg.leg === "return")?.status).toBe("allocated");
  });

  test("does not assume a past unpaid return was completed", () => {
    const row = legacyReturn({
      paymentStatus: "pending",
      amountReceivedPence: 0,
      returnPickupTime: "2026-11-01T19:05:00Z",
      returnDateTime: "2026-11-01T19:05:00Z",
    });
    const ret = journeyLegs(row, NOW).find((leg) => leg.leg === "return");
    expect(ret?.status).toBe("needs_review");
    expect(getUpcomingBookings([row], NOW, { withinMs: WEEK_MS })).toEqual([]);
    expect(returnsToReview([row], NOW, WEEK_MS)).toHaveLength(1);
    expect(applyRequestedLegStatus(row, { ...row, notes: "Called the customer" }).status).toBe("completed");
  });

  test("treats a historical completed and paid return as completed when return fields are missing", () => {
    const row = legacyReturn({
      paymentStatus: "paid",
      returnPickupTime: "2026-01-06T19:05:00Z",
      returnDateTime: "2026-01-06T19:05:00Z",
    });
    const ret = journeyLegs(row, NOW).find((leg) => leg.leg === "return");
    expect(ret?.status).toBe("completed");
    expect(ret?.needsReview).toBe(false);
    expect(returnsToReview([row], NOW, WEEK_MS)).toEqual([]);
    expect(proposedLegacyReturnCorrection(row, NOW)).toBeNull();
  });

  test("keeps a future incomplete return on a completed outbound", () => {
    const row = legacyReturn();
    expect(journeyLegs(row, NOW).find((leg) => leg.leg === "return")?.status).toBe("needs_review");
  });

  test("keeps historical unassigned journeys out of the operational unassigned view", () => {
    const historical = booking({
      status: "confirmed",
      pickupTime: "2026-01-06T09:00:00Z",
      dateTime: "2026-01-06T09:00:00Z",
      driverId: "",
    });
    const upcoming = booking({
      id: "soon",
      status: "confirmed",
      pickupTime: "2026-11-14T09:00:00Z",
      dateTime: "2026-11-14T09:00:00Z",
      driverId: "",
    });
    expect(legsForQuickView(historical, "unassigned", NOW)).toEqual([]);
    expect(legsForQuickView(upcoming, "unassigned", NOW).map((leg) => leg.leg)).toEqual(["outbound"]);
  });
});
