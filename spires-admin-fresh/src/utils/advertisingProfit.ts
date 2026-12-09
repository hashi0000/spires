import { bookingMoney } from "./bookingMoney";
import { adsAttributionCategory, classifyRouteService, type AdsAttributionCategory } from "./routePerformance";
import { jobPosition, type StaffEarningInput } from "./staffEarnings";

export type AdvertisingJob = {
  category: AdsAttributionCategory;
  route: string;
  farePence: number;
  retainedPence: number | null;
  customerKey: string;
};

export function summariseAdvertising(jobs: AdvertisingJob[], spendPence: number) {
  const spend = Math.max(0, Math.round(spendPence));
  const summarise = (category: AdsAttributionCategory) => {
    const rows = jobs.filter((job) => job.category === category);
    const retainedKnown = rows.every((job) => job.retainedPence != null);
    const retained = retainedKnown ? rows.reduce((sum, job) => sum + (job.retainedPence || 0), 0) : null;
    const fare = rows.reduce((sum, job) => sum + job.farePence, 0);
    const customers = new Set(rows.map((job) => job.customerKey).filter(Boolean));
    return {
      bookings: rows.length,
      customers: customers.size,
      farePence: fare,
      retainedPence: retained,
      costPerBookingPence: rows.length && spend ? Math.round(spend / rows.length) : null,
      grossRoas: spend ? fare / spend : null,
      contributionAfterAdvertisingPence: retained == null ? null : retained - spend,
    };
  };
  const attributed = jobs.filter((job) => job.category !== "other");
  const repeats = new Set<string>();
  const seen = new Set<string>();
  for (const job of attributed) {
    if (!job.customerKey) continue;
    if (seen.has(job.customerKey)) repeats.add(job.customerKey);
    seen.add(job.customerKey);
  }
  const routes = new Map<string, { bookings: number; farePence: number; retainedPence: number | null }>();
  for (const job of attributed) {
    const current = routes.get(job.route) || { bookings: 0, farePence: 0, retainedPence: 0 };
    current.bookings += 1;
    current.farePence += job.farePence;
    if (job.retainedPence == null || current.retainedPence == null) current.retainedPence = null;
    else current.retainedPence += job.retainedPence;
    routes.set(job.route, current);
  }
  return {
    spendPence: spend,
    verified: summarise("verified"),
    likely: summarise("likely"),
    unknown: summarise("other"),
    repeatCustomers: repeats.size,
    routes: Array.from(routes.entries()).map(([route, row]) => ({ route, ...row })),
  };
}

export function advertisingJobs(bookings: Array<Record<string, unknown>>): AdvertisingJob[] {
  return bookings.map((booking) => {
    const rows = Array.isArray(booking.staffEarnings) ? booking.staffEarnings as StaffEarningInput[] : [];
    const farePence = bookingMoney(booking).totalPence;
    const position = rows.length ? jobPosition({ farePence, staff: rows }) : null;
    const email = String(booking.email || booking.hirerEmail || "").trim().toLowerCase();
    return {
      category: adsAttributionCategory(booking as never),
      route: classifyRouteService(booking as never),
      farePence,
      retainedPence: position && !position.pending ? position.retainedPence : null,
      customerKey: email || String(booking.hirerPhone || ""),
    };
  });
}
