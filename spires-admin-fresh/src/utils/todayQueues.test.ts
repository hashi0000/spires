import type { Booking } from "../types/types";
import { buildTodayQueues, queueMembership } from "./todayQueues";

function booking(overrides: Partial<Booking> & { bookingNumber: string }): Booking {
  return {
    id: overrides.bookingNumber,
    dateTime: "2026-12-30T16:00:00",
    hirerName: "Customer",
    hirerAddress: "Oxford",
    hirerPhone: "07000000000",
    bookingMethod: "telephone",
    pickupTime: "2026-12-30T16:00:00",
    pickupLocation: "Oxford",
    destination: "Heathrow",
    status: "confirmed",
    driverId: "d1",
    ...overrides,
  };
}

const now = new Date(2026, 11, 30, 12, 0, 0);

function membership(rows: Booking[]) {
  return queueMembership(buildTodayQueues(rows, now));
}

test("puts a genuine overdue incomplete journey in exceptions before Today", () => {
  const queues = membership([
    booking({ bookingNumber: "SP-LATE", pickupTime: "2026-12-30T09:00:00", dateTime: "2026-12-30T09:00:00" }),
    booking({ bookingNumber: "SP-SOON", pickupTime: "2026-12-30T16:00:00", dateTime: "2026-12-30T16:00:00" }),
  ]);
  expect(queues.exceptions).toEqual(["SP-LATE"]);
  expect(queues.todaysJobs).toEqual(["SP-SOON"]);
  expect(queues.todaysJobs).not.toContain("SP-LATE");
});

test("keeps cancelled, disputed, rejected and no-show journeys out of dispatch queues", () => {
  const stale = { outboundStatus: "confirmed" as const, pickupTime: "2026-12-30T16:00:00", dateTime: "2026-12-30T16:00:00" };
  const queues = membership([
    booking({ bookingNumber: "SP-CAN", status: "cancelled", ...stale }),
    booking({ bookingNumber: "SP-DIS", status: "disputed", ...stale }),
    booking({ bookingNumber: "SP-REJ", status: "quote_rejected", ...stale }),
    booking({ bookingNumber: "SP-NS", status: "no_show", ...stale }),
    booking({ bookingNumber: "SP-OK", status: "confirmed", ...stale }),
  ]);
  expect(queues.todaysJobs).toEqual(["SP-OK"]);
  expect(queues.tomorrowsJobs).toEqual([]);
  expect(queues.unassigned).toEqual([]);
  expect(queues.exceptions).toEqual([]);
  expect(queues.newEnquiries).toEqual(["SP-DIS"]);
});

test("keeps a legitimate upcoming return after the outbound is completed", () => {
  const queues = membership([
    booking({
      bookingNumber: "SP-RET",
      status: "completed",
      bookingType: "return",
      pickupTime: "2026-12-20T09:00:00",
      dateTime: "2026-12-20T09:00:00",
      returnPickupTime: "2027-01-02T18:00:00",
      returnPickupLocation: "Heathrow",
      returnDestination: "Oxford",
      driverId: "d1",
    }),
  ]);
  expect(queues.exceptions).toEqual(["SP-RET"]);
  expect(queues.todaysJobs).toEqual([]);
  expect(queues.historical).toEqual([]);
});

test("keeps a pending or unaccepted quotation out of overdue operational queues", () => {
  const overdueQuote = {
    pickupTime: "2026-12-30T09:00:00",
    dateTime: "2026-12-30T09:00:00",
    outboundStatus: "confirmed" as const,
    driverId: "",
  };
  const queues = membership([
    booking({ bookingNumber: "SP-PEND", status: "pending", ...overdueQuote }),
    booking({ bookingNumber: "SP-QUOTE", status: "awaiting_customer_confirmation", ...overdueQuote }),
    booking({ bookingNumber: "SP-LATE", pickupTime: "2026-12-30T09:00:00", dateTime: "2026-12-30T09:00:00" }),
  ]);
  expect(queues.newEnquiries).toEqual(["SP-PEND", "SP-QUOTE"]);
  expect(queues.exceptions).toEqual(["SP-LATE"]);
  expect(queues.todaysJobs).toEqual([]);
  expect(queues.unassigned).toEqual([]);
  expect(queues.historical).toEqual([]);
});

test("shows flight-monitored return wording instead of a noon placeholder", () => {
  const queues = buildTodayQueues([
    booking({
      bookingNumber: "SPMXTALT3N6A752C01",
      status: "confirmed",
      bookingType: "return",
      pickupTime: "2026-12-29T09:00:00",
      dateTime: "2026-12-29T09:00:00",
      outboundStatus: "completed",
      returnPickupTime: "",
      returnDate: "2026-12-30",
      returnArrivalDate: "2026-12-30",
      returnAirportCollection: true,
      returnCollectionArrangement: "flight_monitored",
      returnLandingTime: "12:40",
      returnPickupLocation: "Heathrow",
      returnDestination: "Oxford",
      driverId: "d1",
    }),
  ], now);
  const row = [...queues.todaysJobs, ...queues.unassigned, ...queues.exceptions].find((item) => item.booking.bookingNumber === "SPMXTALT3N6A752C01");
  expect(row?.whenLabel).toBe("Pickup after 12:40 scheduled arrival");
  expect(row?.whenLabel).not.toMatch(/12:00/);
});

test("keeps a tomorrow return in Tomorrow rather than exceptions", () => {
  const queues = membership([
    booking({
      bookingNumber: "SP-TOMRET",
      status: "confirmed",
      bookingType: "return",
      pickupTime: "2026-12-29T09:00:00",
      dateTime: "2026-12-29T09:00:00",
      outboundStatus: "completed",
      returnPickupTime: "2026-12-31T18:00:00",
      returnPickupLocation: "Heathrow",
      returnDestination: "Oxford",
      returnDriverId: "d2",
      driverId: "d1",
    }),
  ]);
  expect(queues.tomorrowsJobs).toEqual(["SP-TOMRET"]);
  expect(queues.exceptions).toEqual([]);
});
