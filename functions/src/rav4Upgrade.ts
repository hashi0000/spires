/**
 * Optional Toyota RAV4 Hybrid boot-space upgrade for Standard Car bookings.
 * Confirmed upgrades add £10 one way or £15 once for a return.
 * Requested upgrades stay out of the payable total until staff confirm.
 */

export const RAV4_UPGRADE_ONE_WAY_POUNDS = 10;
export const RAV4_UPGRADE_RETURN_POUNDS = 15;

export type Rav4UpgradeStatus = "none" | "requested" | "confirmed" | "substituted_refunded";

export type Rav4UpgradeRecord = {
  requested: boolean;
  status: Rav4UpgradeStatus;
  feePounds: number;
  feePence: number;
  includedInPayable: boolean;
  bookingType: "one_way" | "return";
  note: string;
  refundRecorded?: boolean;
  refundNote?: string;
  refundedAt?: string;
  confirmedAt?: string;
  confirmedBy?: string;
};

export const RAV4_UPGRADE_COPY = {
  heading: "Need extra boot space?",
  description: "Reserve our Toyota RAV4 Hybrid for extra room for your suitcases and bags.",
  oneWayLabel: "Reserve the RAV4 for £10 extra",
  returnLabel: "Reserve the RAV4 for £15 extra for both journeys",
  pendingNote: "RAV4 reservation is subject to confirmation. The £ upgrade is not taken until we confirm the vehicle.",
  confirmedNote: "Toyota RAV4 Hybrid reserved for this booking.",
  refundNote: "If we must send a different suitable vehicle after confirming the RAV4 upgrade, we refund the upgrade fee.",
} as const;

export const STANDARD_CAR_CUSTOMER_DESCRIPTION =
  "Up to 4 passengers. Hyundai Ioniq or similar. Luggage space depends on the number and size of your bags.";

const VENUE_ADDRESS = /estelle manor|eynskam hall|\box29\s*6pn\b|soho farmhouse/i;

export function rav4UpgradeFeePounds(bookingType: string, pickup = "", destination = ""): number {
  const fromVenue = VENUE_ADDRESS.test(pickup);
  const involvesVenue = fromVenue || VENUE_ADDRESS.test(destination);
  if (bookingType === "return") return involvesVenue ? 25 : RAV4_UPGRADE_RETURN_POUNDS;
  return fromVenue ? 15 : RAV4_UPGRADE_ONE_WAY_POUNDS;
}

export function isRav4FleetVehicle(vehicle: { make?: string | null; model?: string | null; notes?: string | null } | null | undefined): boolean {
  const text = [vehicle?.make, vehicle?.model, vehicle?.notes].filter(Boolean).join(" ").toLowerCase();
  return /\brav4\b/.test(text);
}

export function buildRav4Upgrade(input: {
  vehicleType?: string | null;
  bookingType?: string | null;
  requested?: unknown;
  status?: string | null;
  note?: string | null;
  pickup?: string | null;
  destination?: string | null;
  refundRecorded?: unknown;
  refundNote?: string | null;
  refundedAt?: string | null;
  confirmedAt?: string | null;
  confirmedBy?: string | null;
}): Rav4UpgradeRecord | null {
  if (String(input.vehicleType || "") !== "standard") return null;
  const requested = input.requested === true || input.requested === "true" || input.requested === "yes" || input.requested === "on";
  if (!requested && input.status !== "confirmed" && input.status !== "substituted_refunded" && input.status !== "requested") {
    return null;
  }
  const bookingType = input.bookingType === "return" ? "return" : "one_way";
  const feePounds = rav4UpgradeFeePounds(bookingType, String(input.pickup || ""), String(input.destination || ""));
  let status: Rav4UpgradeStatus = "none";
  if (input.status === "confirmed" || input.status === "substituted_refunded" || input.status === "requested") {
    status = input.status;
  } else if (requested) {
    status = "requested";
  }
  if (status === "none") return null;
  const includedInPayable = status === "confirmed";
  return {
    requested: true,
    status,
    feePounds,
    feePence: feePounds * 100,
    includedInPayable,
    bookingType,
    note: String(input.note || "").trim(),
    refundRecorded: input.refundRecorded === true,
    refundNote: String(input.refundNote || "").trim() || undefined,
    refundedAt: String(input.refundedAt || "").trim() || undefined,
    confirmedAt: String(input.confirmedAt || "").trim() || undefined,
    confirmedBy: String(input.confirmedBy || "").trim() || undefined,
  };
}

/** Customer request path when live fleet reservation cannot be verified yet. */
export function requestedRav4Upgrade(vehicleType: string, bookingType: string, pickup = "", destination = ""): Rav4UpgradeRecord | null {
  return buildRav4Upgrade({ vehicleType, bookingType, requested: true, status: "requested", pickup, destination });
}

export function confirmRav4Upgrade(
  existing: Rav4UpgradeRecord | null | undefined,
  actor: string,
  atIso: string
): Rav4UpgradeRecord | null {
  if (!existing || !existing.requested) return null;
  return {
    ...existing,
    status: "confirmed",
    includedInPayable: true,
    confirmedAt: atIso,
    confirmedBy: actor || "staff",
    refundRecorded: false,
    refundNote: undefined,
    refundedAt: undefined,
  };
}

export function recordRav4SubstitutionRefund(
  existing: Rav4UpgradeRecord | null | undefined,
  note: string,
  atIso: string
): Rav4UpgradeRecord | null {
  if (!existing || existing.status !== "confirmed") return null;
  return {
    ...existing,
    status: "substituted_refunded",
    includedInPayable: false,
    refundRecorded: true,
    refundNote: String(note || "").trim() || RAV4_UPGRADE_COPY.refundNote,
    refundedAt: atIso,
  };
}

export function rav4UpgradePayablePence(booking: { rav4Upgrade?: Rav4UpgradeRecord | null }): number {
  const upgrade = booking.rav4Upgrade;
  if (!upgrade || upgrade.status !== "confirmed" || !upgrade.includedInPayable) return 0;
  return Math.max(0, Math.round(Number(upgrade.feePence) || Number(upgrade.feePounds) * 100 || 0));
}

export function rav4UpgradeCustomerLine(upgrade: Rav4UpgradeRecord | null | undefined): string {
  if (!upgrade || !upgrade.requested) return "";
  if (upgrade.status === "confirmed") {
    return `RAV4 Hybrid reserved (+£${upgrade.feePounds}).`;
  }
  if (upgrade.status === "substituted_refunded") {
    return `RAV4 upgrade fee refunded after a different suitable vehicle was used.`;
  }
  return `RAV4 Hybrid requested (+£${upgrade.feePounds}, subject to confirmation).`;
}

export function rav4UpgradeAdminLine(upgrade: Rav4UpgradeRecord | null | undefined): string {
  if (!upgrade || !upgrade.requested) return "";
  const base = `RAV4 upgrade £${upgrade.feePounds} · ${upgrade.status.replace(/_/g, " ")}`;
  if (upgrade.status === "confirmed") return `${base}. Reserve RAV4 for every applicable leg.`;
  if (upgrade.status === "substituted_refunded") return `${base}. ${upgrade.refundNote || RAV4_UPGRADE_COPY.refundNote}`;
  return `${base}. Not in payable total until confirmed.`;
}
