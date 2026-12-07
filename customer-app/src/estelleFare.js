/** Match spires-website/js/airport-prices.js. Derived from the Witney baseline. Do not add the supplement again. */

const WITNEY_AIRPORT = {
  heathrow: { standard: { oneWay: 108, return: 212 }, eight: { oneWay: 140, return: 275 } },
  gatwick: { standard: { oneWay: 160, return: 315 }, eight: { oneWay: 205, return: 395 } },
  stansted: { standard: { oneWay: 172, return: 334 }, eight: { oneWay: 210, return: 410 } },
  luton: { standard: { oneWay: 125, return: 240 }, eight: { oneWay: 155, return: 300 } },
};

function roundToNearestFive(amount) {
  return Math.round(amount / 5) * 5;
}

function derived(prices) {
  return {
    oneWay: roundToNearestFive(prices.oneWay + 5),
    return: roundToNearestFive(prices.return + 10),
  };
}

const ESTELLE_FARES = Object.fromEntries(
  Object.entries(WITNEY_AIRPORT).map(([id, row]) => [id, { standard: derived(row.standard), eight: derived(row.eight) }])
);

function vehicleKey(value) {
  const key = String(value || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "8_seater" || key === "eight" || key === "vito") return "eight";
  if (key === "standard" || key === "standard_car") return "standard";
  return "";
}

const ESTELLE_OXFORD = {
  standard: { oneWay: 45, return: null },
  eight: { oneWay: 65, return: null },
};

function placeKey(value) {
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

export function estelleManorFare(journey) {
  const from = placeKey(journey && journey.pickup);
  const to = placeKey(journey && journey.destination);
  const vehicle = vehicleKey(journey && journey.vehicleType);
  if (!from || !to || from === to || (from !== "estelle" && to !== "estelle") || !vehicle) return null;
  const other = from === "estelle" ? to : from;
  const row = other === "oxford" ? ESTELLE_OXFORD : ESTELLE_FARES[other];
  if (!row) return null;
  const prices = row[vehicle];
  return journey.bookingType === "return" ? prices.return : prices.oneWay;
}
