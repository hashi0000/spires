import { conversionMatch, investigateCampaign } from "./campaignInvestigation";
import type { Booking } from "../types/types";

function booking(partial: Record<string, unknown>): Booking {
  return {
    id: "b",
    bookingNumber: "B",
    hirerName: "Ada",
    hirerAddress: "",
    hirerPhone: "",
    bookingMethod: "internet",
    pickupTime: "2026-11-24T10:00:00Z",
    pickupLocation: "Oxford",
    destination: "Heathrow",
    status: "pending",
    createdAt: new Date("2026-11-24T09:00:00Z"),
    actualFare: 90,
    ...partial,
  } as Booking;
}

test("Oxford Airport Transfers spend can be inspected without treating missing clicks as zero", () => {
  const result = investigateCampaign({
    campaignName: "Oxford Airport Transfers",
    from: "2026-11-23",
    to: "2026-11-29",
    campaigns: [{ campaignId: "1", campaignName: "Oxford Airport Transfers", spendPence: 9079, clicks: 27, conversions: 0 }],
    bookings: [
      booking({
        id: "wa",
        bookingNumber: "WA",
        source: "whatsapp",
        enquiryChannel: "whatsapp",
      }),
      booking({
        id: "named",
        bookingNumber: "NAMED",
        status: "completed",
        actualFare: 92,
        amountReceivedPence: 9200,
        marketingAttribution: { consent: "granted", gclid: "click", utmCampaign: "Oxford Airport Transfers", expiresAt: Date.parse("2026-12-31T00:00:00Z") },
      }),
    ],
  });
  expect(result.spendPence).toBe(9079);
  expect(result.clicks).toBe(27);
  expect(result.googleAdsConversions).toBe(0);
  expect(result.leads.find((row) => row.bookingNumber === "NAMED")?.attribution).toBe("Verified");
  expect(result.leads.find((row) => row.bookingNumber === "WA")?.link).toBe("No campaign link");
  expect(result.whatsappInPeriod).toBe(1);
});

test("a single US conversion is matched only when a booking names that campaign", () => {
  const campaigns = [{ campaignId: "9", campaignName: "US airport", spendPence: 1000, clicks: 4, conversions: 1 }];
  const quiet = conversionMatch(campaigns, [], "2026-11-23", "2026-11-29");
  expect(quiet).toContain("no Spires booking");
  const named = conversionMatch(campaigns, [
    booking({ marketingAttribution: { consent: "granted", gclid: "g", utmCampaign: "US airport", expiresAt: Date.parse("2026-12-31") }, bookingNumber: "US1" }),
  ], "2026-11-23", "2026-11-29");
  expect(named).toContain("US1");
});
