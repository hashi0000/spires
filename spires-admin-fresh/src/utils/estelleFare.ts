/** Match functions/src/quotes/estelleFare.ts and spires-website/js/airport-prices.js. Derived from the Witney baseline. Do not add the supplement again. */

const WITNEY_AIRPORT = {
  heathrow: { standard: { oneWay: 108, return: 212 }, eight: { oneWay: 140, return: 275 } },
  gatwick: { standard: { oneWay: 160, return: 315 }, eight: { oneWay: 205, return: 395 } },
  stansted: { standard: { oneWay: 172, return: 334 }, eight: { oneWay: 210, return: 410 } },
  luton: { standard: { oneWay: 125, return: 240 }, eight: { oneWay: 155, return: 300 } },
};

function roundToNearestFive(amount: number): number {
  return Math.round(amount / 5) * 5;
}

function derived(prices: { oneWay: number; return: number }) {
  return {
    oneWay: roundToNearestFive(prices.oneWay + 5),
    return: roundToNearestFive(prices.return + 10),
  };
}

const ESTELLE_FARES = Object.fromEntries(
  Object.entries(WITNEY_AIRPORT).map(([id, row]) => [id, { standard: derived(row.standard), eight: derived(row.eight) }])
) as Record<string, { standard: { oneWay: number; return: number }; eight: { oneWay: number; return: number } }>;

function vehicleKey(value: unknown): "standard" | "eight" | "" {
  const key = String(value || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "8_seater" || key === "eight" || key === "vito") return "eight";
  if (key === "standard" || key === "standard_car") return "standard";
  return "";
}

const ESTELLE_OXFORD = {
  standard: { oneWay: 45, return: null as number | null },
  eight: { oneWay: 65, return: null as number | null },
};

function placeKey(value: unknown): string {
  const text = String(value || "");
  if (/\bestelle manor\b/i.test(text) || /\beynsham hall\b/i.test(text) || /\box29\s*6pn\b/i.test(text)) return "estelle";
  if (/\boxford (city centre|railway station|rail station|station)\b/i.test(text)) return "oxford";
  if (/\b(heathrow|lhr)\b/i.test(text)) return "heathrow";
  if (/\b(gatwick|lgw)\b/i.test(text)) return "gatwick";
  if (/\b(stansted|stn)\b/i.test(text)) return "stansted";
  if (/\bluton airport\b|\bltn\b/i.test(text)) return "luton";
  if (/\bbirmingham airport\b|\bbhx\b/i.test(text)) return "birmingham";
  if (/\bbristol airport\b|\bbrs\b/i.test(text)) return "bristol";
  if (/\blondon city airport\b|\blcy\b/i.test(text)) return "londonCity";
  return "";
}

export function estelleManorFare(journey: { pickup?: unknown; destination?: unknown; vehicleType?: unknown; bookingType?: unknown; stops?: unknown[] }): number | null {
  if ((journey.stops || []).length > 2) return null;
  const from = placeKey(journey.pickup);
  const to = placeKey(journey.destination);
  const vehicle = vehicleKey(journey.vehicleType);
  if (!from || !to || from === to || (from !== "estelle" && to !== "estelle") || !vehicle) return null;
  const other = from === "estelle" ? to : from;
  const row = other === "oxford" ? ESTELLE_OXFORD : ESTELLE_FARES[other];
  if (!row) return null;
  const prices = row[vehicle];
  return journey.bookingType === "return" ? prices.return : prices.oneWay;
}
