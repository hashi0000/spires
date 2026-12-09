/** Soho Farmhouse fares. Amounts match spires-website/js/airport-prices.js. */

export const SOHO_FARES = {
  oxford: { standard: { oneWay: 55, return: null }, eight: { oneWay: 75, return: null } },
  heathrow: { standard: { oneWay: 150, return: 290 }, eight: { oneWay: 190, return: 370 } },
  gatwick: { standard: { oneWay: 205, return: 400 }, eight: { oneWay: 250, return: 485 } },
  luton: { standard: { oneWay: 150, return: 290 }, eight: { oneWay: 190, return: 370 } },
  stansted: { standard: { oneWay: 200, return: 390 }, eight: { oneWay: 245, return: 475 } },
  birmingham: { standard: { oneWay: 135, return: 260 }, eight: { oneWay: 170, return: 330 } },
  bristol: { standard: { oneWay: 180, return: 350 }, eight: { oneWay: 220, return: 425 } },
  londonCity: { standard: { oneWay: 210, return: 410 }, eight: { oneWay: 260, return: 505 } },
} as const;

export type SohoFare = { route: string; vehicle: "standard" | "eight"; amount: number | null; kind: "one_way" | "return" | "return_unavailable" };

function vehicleKey(value: unknown): "standard" | "eight" | "" {
  const key = String(value || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "8_seater" || key === "eight" || key === "vito" || key === "8seater") return "eight";
  if (key === "standard" || key === "standard_car" || key === "standardcar") return "standard";
  return "";
}

function placeKey(value: unknown): string {
  const text = String(value || "");
  if (/\bsoho farmhouse\b/i.test(text)) return "soho";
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

export function sohoFarmhouseFare(journey: {
  pickup?: unknown;
  destination?: unknown;
  vehicle?: unknown;
  vehicleType?: unknown;
  bookingType?: unknown;
  returnJourney?: unknown;
  stops?: unknown[];
}): SohoFare | null {
  if ((journey.stops || []).length > 2) return null;
  const from = placeKey(journey.pickup);
  const to = placeKey(journey.destination);
  const vehicle = vehicleKey(journey.vehicle || journey.vehicleType);
  if (!from || !to || from === to || (from !== "soho" && to !== "soho")) return null;
  const other = from === "soho" ? to : from;
  const row = SOHO_FARES[other as keyof typeof SOHO_FARES];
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
