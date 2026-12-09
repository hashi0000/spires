/** Match spires-website/js/airport-prices.js. A suggestion only. It does not change an agreed fare. */

const SOHO_FARES = {
  oxford: { standard: { oneWay: 55, return: null }, eight: { oneWay: 75, return: null } },
  heathrow: { standard: { oneWay: 150, return: 290 }, eight: { oneWay: 190, return: 370 } },
  gatwick: { standard: { oneWay: 205, return: 400 }, eight: { oneWay: 250, return: 485 } },
  luton: { standard: { oneWay: 150, return: 290 }, eight: { oneWay: 190, return: 370 } },
  stansted: { standard: { oneWay: 200, return: 390 }, eight: { oneWay: 245, return: 475 } },
  birmingham: { standard: { oneWay: 135, return: 260 }, eight: { oneWay: 170, return: 330 } },
  bristol: { standard: { oneWay: 180, return: 350 }, eight: { oneWay: 220, return: 425 } },
  londonCity: { standard: { oneWay: 210, return: 410 }, eight: { oneWay: 260, return: 505 } },
};

function vehicleKey(value) {
  const key = String(value || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "8_seater" || key === "eight" || key === "vito") return "eight";
  if (key === "standard" || key === "standard_car") return "standard";
  return "";
}

function placeKey(value) {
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

export function sohoFarmhouseFare(journey) {
  const from = placeKey(journey && journey.pickup);
  const to = placeKey(journey && journey.destination);
  const vehicle = vehicleKey(journey && journey.vehicleType);
  if (!from || !to || from === to || (from !== "soho" && to !== "soho") || !vehicle) return null;
  const row = SOHO_FARES[from === "soho" ? to : from];
  if (!row) return null;
  const prices = row[vehicle];
  return journey.bookingType === "return" ? prices.return : prices.oneWay;
}
