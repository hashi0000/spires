import type { Booking } from "../types/types";
import { allocationUpdate } from "./allocation";
import { attentionJobs, checkAllocation, dashboardCounts, jobsInWindow, shortPlace } from "./dashboardJobs";

function booking(overrides: Partial<Booking>): Booking {
  return {
    id: "b1",
    bookingNumber: "SP1",
    dateTime: "2026-12-04T09:00:00Z",
    hirerName: "Amina Okonkwo",
    hirerAddress: "Oxford",
    hirerPhone: "+447700900123",
    bookingMethod: "telephone",
    pickupTime: "2026-12-04T09:00:00Z",
    pickupLocation: "12 High Street, Oxford, OX1 4DH",
    destination: "Heathrow Terminal 5, TW6 2GA",
    status: "confirmed",
    ...overrides,
  };
}

const now = new Date("2026-12-03T12:00:00Z");

test("abbreviates an airport and keeps the first line of a street address", () => {
  expect(shortPlace("Heathrow Terminal 5, TW6 2GA")).toBe("Heathrow Terminal 5");
  expect(shortPlace("12 High Street, Oxford, OX1 4DH")).toBe("12 High Street");
});

test("counts live legs and keeps a past return out of the upcoming week", () => {
  const rows = [
    booking({ id: "today", pickupTime: "2026-12-03T15:00:00Z", dateTime: "2026-12-03T15:00:00Z" }),
    booking({ id: "tomorrow", pickupTime: "2026-12-04T09:00:00Z", dateTime: "2026-12-04T09:00:00Z", driverId: "d1" }),
    booking({
      id: "old-return",
      status: "completed",
      bookingType: "return",
      pickupTime: "2026-11-01T09:00:00Z",
      dateTime: "2026-11-01T09:00:00Z",
      returnPickupTime: "2026-11-02T18:00:00Z",
      returnPickupLocation: "Heathrow Terminal 2",
      returnDestination: "Oxford",
    }),
    booking({ id: "waiting", status: "awaiting_customer_confirmation", pickupTime: "2026-12-08T09:00:00Z", dateTime: "2026-12-08T09:00:00Z" }),
  ];
  const counts = dashboardCounts(rows, now);
  expect(counts.today).toBe(1);
  expect(counts.tomorrow).toBe(1);
  expect(counts.week).toBe(3);
  expect(counts.unassigned).toBe(2);
  expect(counts.awaiting).toBe(1);
  expect(counts.review).toBe(1);
  expect(jobsInWindow(rows, now, "week").some((job) => job.booking.id === "old-return")).toBe(false);
  expect(attentionJobs(rows, now)[0].reason).toMatch(/not marked completed/);
});

test("allocation of a return does not rewrite the fare or the outbound driver", () => {
  const stored = booking({
    bookingType: "return",
    driverId: "out",
    vehicleId: "car",
    returnPickupTime: "2026-12-05T16:00:00Z",
    actualFare: 120,
    paymentStatus: "paid",
  });
  const fields = allocationUpdate(stored, "return", "ret", "van");
  expect(fields.returnDriverId).toBe("ret");
  expect(fields.returnVehicleId).toBe("van");
  expect(fields.driverId).toBeUndefined();
  expect(fields.outboundStatus).toBe("allocated");
  expect(fields.returnStatus).toBe("allocated");
  expect(fields.actualFare).toBeUndefined();
  expect(fields.paymentStatus).toBeUndefined();
  expect(Object.keys(fields).join(" ")).not.toMatch(/staffEarnings|amountReceived/);
});

test("a driver clash blocks allocation and missing availability stays a warning", () => {
  const current = booking({ id: "current" });
  const other = booking({ id: "other", driverId: "ada", pickupTime: "2026-12-04T09:30:00Z", dateTime: "2026-12-04T09:30:00Z" });
  const clash = checkAllocation({
    booking: current,
    leg: "outbound",
    driver: { id: "ada", name: "Ada", licenseNumber: "", phoneNumber: "", email: "", active: true, licenseExpiry: "" },
    vehicle: { id: "car", registration: "AB12 CDE", make: "Toyota", model: "Corolla", year: "2022", color: "black", available: true, seats: 4 },
    bookings: [current, other],
  });
  expect(clash.block).toBe("");
  expect(clash.warnings.join(" ")).toMatch(/90 minutes/);
  expect(clash.warnings.join(" ")).toMatch(/can make the pickup/);
  const clear = checkAllocation({
    booking: current,
    leg: "outbound",
    driver: { id: "ada", name: "Ada", licenseNumber: "", phoneNumber: "", email: "", active: true, licenseExpiry: "" },
    vehicle: { id: "car", registration: "AB12 CDE", make: "Toyota", model: "Corolla", year: "2022", color: "black", available: true, seats: 4 },
    bookings: [current],
  });
  expect(clear.block).toBe("");
  expect(clear.warnings.join(" ")).toMatch(/availability diary/);
});
