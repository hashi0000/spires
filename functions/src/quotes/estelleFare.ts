/**
 * Estelle Manor airport fares.
 * Derived from the Witney baseline in spires-website/js/airport-prices.js.
 * One way: nearest £5 to Witney one way + £5.
 * Return: nearest £5 to Witney return + £10.
 * The return baseline already includes the published return discount.
 * Do not add the supplement again. Airports with no Witney fare stay unpublished.
 */

const WITNEY_AIRPORT = {
  heathrow: { standard: { oneWay: 108, return: 212 }, eight: { oneWay: 140, return: 275 } },
  gatwick: { standard: { oneWay: 160, return: 315 }, eight: { oneWay: 205, return: 395 } },
  stansted: { standard: { oneWay: 172, return: 334 }, eight: { oneWay: 210, return: 410 } },
  luton: { standard: { oneWay: 125, return: 240 }, eight: { oneWay: 155, return: 300 } },
} as const;

const ONE_WAY_SUPPLEMENT = 5;
const RETURN_SUPPLEMENT = 10;

export type EstelleFare = { route: string; vehicle: "standard" | "eight"; amount: number | null; kind: "one_way" | "return" | "return_unavailable" };

function roundToNearestFive(amount: number): number {
  return Math.round(amount / 5) * 5;
}

function derived(prices: { oneWay: number; return: number }): { oneWay: number; return: number } {
  return {
    oneWay: roundToNearestFive(prices.oneWay + ONE_WAY_SUPPLEMENT),
    return: roundToNearestFive(prices.return + RETURN_SUPPLEMENT),
  };
}

export const ESTELLE_FARES = Object.fromEntries(
  Object.entries(WITNEY_AIRPORT).map(([id, row]) => [id, { standard: derived(row.standard), eight: derived(row.eight) }])
) as {
  [K in keyof typeof WITNEY_AIRPORT]: {
    standard: { oneWay: number; return: number };
    eight: { oneWay: number; return: number };
  };
};

function vehicleKey(value: unknown): "standard" | "eight" | "" {
  const key = String(value || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "8_seater" || key === "eight" || key === "vito" || key === "8seater") return "eight";
  if (key === "standard" || key === "standard_car" || key === "standardcar") return "standard";
  return "";
}

function isEstelle(text: string): boolean {
  return /\bestelle manor\b/i.test(text) || /\beynsham hall\b/i.test(text) || /\box29\s*6pn\b/i.test(text);
}

const ESTELLE_OXFORD = {
  standard: { oneWay: 45, return: null },
  eight: { oneWay: 65, return: null },
};

function placeKey(value: unknown): string {
  const text = String(value || "");
  if (isEstelle(text)) return "estelle";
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

export function estelleManorFare(journey: {
  pickup?: unknown;
  destination?: unknown;
  vehicle?: unknown;
  vehicleType?: unknown;
  bookingType?: unknown;
  returnJourney?: unknown;
  stops?: unknown[];
}): EstelleFare | null {
  if ((journey.stops || []).length > 2) return null;
  const from = placeKey(journey.pickup);
  const to = placeKey(journey.destination);
  const vehicle = vehicleKey(journey.vehicle || journey.vehicleType);
  if (!from || !to || from === to || (from !== "estelle" && to !== "estelle")) return null;
  const other = from === "estelle" ? to : from;
  const row = other === "oxford" ? ESTELLE_OXFORD : ESTELLE_FARES[other as keyof typeof ESTELLE_FARES];
  if (!row || !vehicle) return null;
  const prices = row[vehicle];
  const wantReturn = journey.bookingType === "return" || journey.returnJourney === true;
  if (wantReturn) {
    return prices.return == null
      ? { route: other, vehicle, amount: null, kind: "return_unavailable" }
      : { route: other, vehicle, amount: prices.return, kind: "return" };
  }
  return { route: other, vehicle, amount: prices.oneWay, kind: "one_way" };
}
