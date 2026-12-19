export const SEASONAL_WORDING =
  "Please note that additional charges apply to journeys taking place on Christmas Day, Boxing Day, New Year's Eve and New Year's Day. Any applicable seasonal surcharge will be included in your quotation before your booking is confirmed.";

const SEASONAL_DATES = {
  "2026-12-25": true,
  "2026-12-26": true,
  "2026-12-31": true,
  "2027-01-01": true,
};

export function londonDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function seasonOpen(now = new Date()) {
  return londonDate(now) <= "2027-01-01";
}

export function isSeasonalDate(value) {
  return Boolean(SEASONAL_DATES[String(value || "").slice(0, 10)]);
}

export function seasonalLegNotice(outboundDate, returnDate, isReturn, now = new Date()) {
  if (!seasonOpen(now)) return "";
  const outbound = isSeasonalDate(outboundDate);
  const returning = Boolean(isReturn) && isSeasonalDate(returnDate);
  if (!outbound && !returning) return "";
  return SEASONAL_WORDING;
}
