import type { Booking } from "../types/types";
import { adsAttributionCategory } from "./routePerformance";
import { enquiryChannel, formatGbp } from "./advertisingResults";
import { londonDayKey } from "./journeyLegs";
import { bookingMoney } from "./bookingMoney";
import { effectiveWorkflowStatus } from "./bookingWorkflow";

export type CampaignMetric = {
  campaignId: string;
  campaignName: string;
  spendPence: number;
  clicks: number | null;
  conversions: number | null;
};

export type CampaignLead = {
  bookingId: string;
  bookingNumber: string;
  date: string;
  status: string;
  channel: string;
  attribution: "Verified" | "Likely" | "Unknown";
  link: "Campaign name on the booking" | "Google Ads click without this campaign name" | "No campaign link";
  revenuePence: number;
  paymentsPence: number;
  detail: string;
};

function text(value: unknown): string {
  return String(value || "").trim();
}

function day(value: unknown): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.slice(0, 10);
  }
  return londonDayKey(value as string) || "";
}

function campaignNames(booking: Booking): string[] {
  const attribution = (booking as { marketingAttribution?: { utmCampaign?: string; first?: { utmCampaign?: string }; latest?: { utmCampaign?: string } } }).marketingAttribution;
  return [attribution?.utmCampaign, attribution?.first?.utmCampaign, attribution?.latest?.utmCampaign, (booking as { notes?: string }).notes]
    .map((value) => text(value))
    .filter(Boolean);
}

function matchesName(booking: Booking, campaignName: string): boolean {
  const needle = campaignName.trim().toLowerCase();
  if (!needle) return false;
  return campaignNames(booking).some((value) => value.toLowerCase().includes(needle));
}

export function investigateCampaign(input: {
  campaignName: string;
  from: string;
  to: string;
  bookings: Booking[];
  campaigns?: CampaignMetric[];
}): {
  spendPence: number | null;
  clicks: number | null;
  googleAdsConversions: number | null;
  metricNote: string;
  leads: CampaignLead[];
  unknownInPeriod: number;
  whatsappInPeriod: number;
} {
  const metric = (input.campaigns || []).find((row) => row.campaignName.toLowerCase() === input.campaignName.trim().toLowerCase())
    || (input.campaigns || []).find((row) => row.campaignName.toLowerCase().includes(input.campaignName.trim().toLowerCase()));
  const leads: CampaignLead[] = [];
  let unknownInPeriod = 0;
  let whatsappInPeriod = 0;
  for (const booking of input.bookings) {
    const when = day((booking as { enquiryAt?: unknown }).enquiryAt) || day(booking.createdAt) || day(booking.pickupTime);
    if (!when || when < input.from || when > input.to) continue;
    const category = adsAttributionCategory(booking as never, null);
    const channel = enquiryChannel(booking as never) || text(booking.source) || "not recorded";
    if (channel === "whatsapp") whatsappInPeriod += 1;
    if (category === "other") unknownInPeriod += 1;
    const named = matchesName(booking, input.campaignName);
    const verified = category === "verified";
    const likely = category === "likely";
    if (!named && !verified && !likely && channel !== "whatsapp") continue;
    const money = bookingMoney(booking);
    leads.push({
      bookingId: text(booking.id),
      bookingNumber: text(booking.bookingNumber) || text(booking.id),
      date: when,
      status: effectiveWorkflowStatus(booking),
      channel,
      attribution: verified ? "Verified" : likely ? "Likely" : "Unknown",
      link: named ? "Campaign name on the booking" : verified ? "Google Ads click without this campaign name" : "No campaign link",
      revenuePence: effectiveWorkflowStatus(booking) === "completed" ? money.totalPence : 0,
      paymentsPence: money.receivedPence,
      detail: named
        ? "The stored campaign name matches this Google Ads campaign. A Google Ads conversion is still a separate count."
        : "Included so an unlinked enquiry can be checked. This is not a Google Ads conversion.",
    });
  }
  const stored = metric && (metric.clicks !== null || metric.conversions !== null);
  return {
    spendPence: metric ? metric.spendPence : null,
    clicks: metric ? metric.clicks : null,
    googleAdsConversions: metric ? metric.conversions : null,
    metricNote: stored
      ? "Clicks and Google Ads conversions are the figures stored from Google Ads. They are not the same as Spires bookings."
      : "Clicks and Google Ads conversions are not on the stored spend rows yet. Spend can still be shown. Spires bookings below are not treated as Google Ads conversions.",
    leads: leads.sort((a, b) => a.date.localeCompare(b.date) || a.bookingNumber.localeCompare(b.bookingNumber)),
    unknownInPeriod,
    whatsappInPeriod,
  };
}

export function conversionMatch(campaigns: CampaignMetric[], bookings: Booking[], from: string, to: string): string {
  const single = campaigns.filter((row) => row.conversions === 1);
  if (!single.length) return "No stored Google Ads campaign in this range has exactly one conversion. A conversion count of null means the metric was not stored.";
  return single.map((row) => {
    const found = investigateCampaign({ campaignName: row.campaignName, from, to, bookings, campaigns }).leads
      .filter((lead) => lead.link === "Campaign name on the booking");
    if (!found.length) return `${row.campaignName} has 1 Google Ads conversion and no Spires booking with that campaign name in this range.`;
    return `${row.campaignName} has 1 Google Ads conversion. ${found.length} Spires record${found.length === 1 ? "" : "s"} name that campaign: ${found.map((lead) => lead.bookingNumber).join(", ")}.`;
  }).join(" ");
}

export { formatGbp };
