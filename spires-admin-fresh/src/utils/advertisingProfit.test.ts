import { summariseAdvertising } from "./advertisingProfit";

describe("advertising contribution", () => {
  const jobs = [
    { category: "verified" as const, route: "Heathrow Airport", farePence: 18000, retainedPence: 3000, customerKey: "a@example.com" },
    { category: "verified" as const, route: "Heathrow Airport", farePence: 18000, retainedPence: 2000, customerKey: "a@example.com" },
    { category: "likely" as const, route: "Other Journeys", farePence: 10000, retainedPence: null, customerKey: "b@example.com" },
    { category: "other" as const, route: "Other Journeys", farePence: 50000, retainedPence: 40000, customerKey: "c@example.com" },
  ];

  it("keeps verified, likely and unknown separate and does not treat missing earnings as profit", () => {
    const result = summariseAdvertising(jobs, 4000);
    expect(result.verified.bookings).toBe(2);
    expect(result.verified.farePence).toBe(36000);
    expect(result.verified.retainedPence).toBe(5000);
    expect(result.verified.contributionAfterAdvertisingPence).toBe(1000);
    expect(result.verified.costPerBookingPence).toBe(2000);
    expect(result.likely.retainedPence).toBeNull();
    expect(result.likely.contributionAfterAdvertisingPence).toBeNull();
    expect(result.unknown.farePence).toBe(50000);
    expect(result.repeatCustomers).toBe(1);
    expect(result.routes.find((row) => row.route === "Heathrow Airport")?.retainedPence).toBe(5000);
  });
});
