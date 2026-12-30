// GENERATED from functions/src. Edit the source, then run tools/sync-document-renderer.cjs.
/**
 * Optional Toyota RAV4 Hybrid boot-space upgrade for Standard Car bookings.
 * Confirmed upgrades add £10 one way or £15 once for a return.
 * Requested upgrades stay out of the payable total until staff confirm.
 */
export const RAV4_UPGRADE_ONE_WAY_POUNDS = 10;
export const RAV4_UPGRADE_RETURN_POUNDS = 15;
export const RAV4_UPGRADE_COPY = {
    heading: "Need extra boot space?",
    description: "Reserve our Toyota RAV4 Hybrid for extra room for your suitcases and bags.",
    oneWayLabel: "Reserve the RAV4 for £10 extra",
    returnLabel: "Reserve the RAV4 for £15 extra for both journeys",
    pendingNote: "RAV4 reservation is subject to confirmation. The £ upgrade is not taken until we confirm the vehicle.",
    confirmedNote: "Toyota RAV4 Hybrid reserved for this booking.",
    refundNote: "If we must send a different suitable vehicle after confirming the RAV4 upgrade, we refund the upgrade fee.",
};
export const STANDARD_CAR_CUSTOMER_DESCRIPTION = "Up to 4 passengers. Hyundai Ioniq or similar. Luggage space depends on the number and size of your bags.";
const VENUE_ADDRESS = /estelle manor|eynskam hall|\box29\s*6pn\b|soho farmhouse/i;
export function rav4UpgradeFeePounds(bookingType, pickup = "", destination = "") {
    const fromVenue = VENUE_ADDRESS.test(pickup);
    const involvesVenue = fromVenue || VENUE_ADDRESS.test(destination);
    if (bookingType === "return")
        return involvesVenue ? 25 : RAV4_UPGRADE_RETURN_POUNDS;
    return fromVenue ? 15 : RAV4_UPGRADE_ONE_WAY_POUNDS;
}
export function isRav4FleetVehicle(vehicle) {
    const text = [vehicle?.make, vehicle?.model, vehicle?.notes].filter(Boolean).join(" ").toLowerCase();
    return /\brav4\b/.test(text);
}
export function buildRav4Upgrade(input) {
    if (String(input.vehicleType || "") !== "standard")
        return null;
    const requested = input.requested === true || input.requested === "true" || input.requested === "yes" || input.requested === "on";
    if (!requested && input.status !== "confirmed" && input.status !== "substituted_refunded" && input.status !== "requested") {
        return null;
    }
    const bookingType = input.bookingType === "return" ? "return" : "one_way";
    const feePounds = rav4UpgradeFeePounds(bookingType, String(input.pickup || ""), String(input.destination || ""));
    let status = "none";
    if (input.status === "confirmed" || input.status === "substituted_refunded" || input.status === "requested") {
        status = input.status;
    }
    else if (requested) {
        status = "requested";
    }
    if (status === "none")
        return null;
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
export function requestedRav4Upgrade(vehicleType, bookingType, pickup = "", destination = "") {
    return buildRav4Upgrade({ vehicleType, bookingType, requested: true, status: "requested", pickup, destination });
}
export function confirmRav4Upgrade(existing, actor, atIso) {
    if (!existing || !existing.requested)
        return null;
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
export function recordRav4SubstitutionRefund(existing, note, atIso) {
    if (!existing || existing.status !== "confirmed")
        return null;
    return {
        ...existing,
        status: "substituted_refunded",
        includedInPayable: false,
        refundRecorded: true,
        refundNote: String(note || "").trim() || RAV4_UPGRADE_COPY.refundNote,
        refundedAt: atIso,
    };
}
export function rav4UpgradePayablePence(booking) {
    const upgrade = booking.rav4Upgrade;
    if (!upgrade || upgrade.status !== "confirmed" || !upgrade.includedInPayable)
        return 0;
    return Math.max(0, Math.round(Number(upgrade.feePence) || Number(upgrade.feePounds) * 100 || 0));
}
export function rav4UpgradeCustomerLine(upgrade) {
    if (!upgrade || !upgrade.requested)
        return "";
    if (upgrade.status === "confirmed") {
        return `RAV4 Hybrid reserved (+£${upgrade.feePounds}).`;
    }
    if (upgrade.status === "substituted_refunded") {
        return `RAV4 upgrade fee refunded after a different suitable vehicle was used.`;
    }
    return `RAV4 Hybrid requested (+£${upgrade.feePounds}, subject to confirmation).`;
}
export function rav4UpgradeAdminLine(upgrade) {
    if (!upgrade || !upgrade.requested)
        return "";
    const base = `RAV4 upgrade £${upgrade.feePounds} · ${upgrade.status.replace(/_/g, " ")}`;
    if (upgrade.status === "confirmed")
        return `${base}. Reserve RAV4 for every applicable leg.`;
    if (upgrade.status === "substituted_refunded")
        return `${base}. ${upgrade.refundNote || RAV4_UPGRADE_COPY.refundNote}`;
    return `${base}. Not in payable total until confirmed.`;
}
