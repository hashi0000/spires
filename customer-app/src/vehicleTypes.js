export const VEHICLE_TYPES = [
  {
    value: "standard",
    label: "Standard Car",
    examples: "Hyundai Ioniq or similar. Luggage space depends on the number and size of your bags.",
    capacity: "Up to 4 passengers",
    maxPassengers: 4,
  },
  {
    value: "8_seater",
    label: "8 Seater",
    examples: "Mercedes Vito or similar",
    capacity: "Up to 8 passengers",
    maxPassengers: 8,
  },
  {
    value: "executive",
    label: "Executive Car",
    examples: "Mercedes E Class or equivalent",
    capacity: "Suitability confirmed before acceptance",
    maxPassengers: 8,
  },
];

export const VEHICLE_ALLOCATION_DISCLAIMER =
  "Vehicle models are examples only and may vary depending on availability and booking requirements. Luggage capacity depends on passenger numbers. Please tell us about large or additional luggage when booking.";

export const RAV4_UPGRADE = {
  heading: "Need extra boot space?",
  description: "Reserve our Toyota RAV4 Hybrid for extra room for your suitcases and bags.",
  oneWayLabel: "Reserve the RAV4 for £10 extra",
  returnLabel: "Reserve the RAV4 for £15 extra for both journeys",
  oneWayPounds: 10,
  returnPounds: 15,
  pendingNote: "RAV4 reservation is subject to confirmation. The upgrade is not taken until we confirm the vehicle.",
};

export function rav4UpgradeFeePounds(bookingType, pickup, destination) {
  var venue = /estelle manor|eynskam hall|ox29\s*6pn|soho farmhouse/i;
  var fromVenue = venue.test(String(pickup || ""));
  var involves = fromVenue || venue.test(String(destination || ""));
  if (bookingType === "return") return involves ? 25 : RAV4_UPGRADE.returnPounds;
  return fromVenue ? 15 : RAV4_UPGRADE.oneWayPounds;
}

export function formatVehicleTypeLabel(type) {
  if (!type) return "Not specified";
  if (type === "executive") return "Executive Car";
  if (type === "8_seater" || type === "8-seater") return "8 Seater";
  if (type === "standard") return "Standard Car";
  return String(type).replace(/_/g, " ");
}

export function vehicleClassExamples(type) {
  if (type === "executive") return "Mercedes E Class or equivalent";
  if (type === "standard") return "Hyundai Ioniq or similar";
  if (type === "8_seater" || type === "8-seater") return "Mercedes Vito or similar";
  return "";
}

export function maxPassengersForVehicle(type) {
  if (type === "8_seater" || type === "8-seater" || type === "executive") return 8;
  return 4;
}

export const EXECUTIVE_SERVICE_ENABLED = true;

export function executiveServicePublic() {
  if (EXECUTIVE_SERVICE_ENABLED) return true;
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]") return false;
  return new URLSearchParams(window.location.search).get("executive") !== "0";
}
