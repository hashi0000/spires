"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RAV4_RETURN_PENCE = exports.RAV4_ONE_WAY_PENCE = exports.EXCESS_LUGGAGE_PENCE = exports.EXCESS_LUGGAGE_LINE = exports.LUGGAGE_BOOT_WARNING = void 0;
exports.parseWholeCount = parseWholeCount;
exports.capacityMessage = capacityMessage;
exports.readJourneyCounts = readJourneyCounts;
exports.rav4Quote = rav4Quote;
exports.rav4SupplementPence = rav4SupplementPence;
exports.rav4ChargeReason = rav4ChargeReason;
exports.customerRav4Request = customerRav4Request;
exports.scheduleChanged = scheduleChanged;
exports.syncVehicleExtras = syncVehicleExtras;
exports.LUGGAGE_BOOT_WARNING = "Your fare includes luggage that fits in the boot of your booked vehicle. Please choose a vehicle with enough boot space for everything you're bringing. If your luggage needs space outside the boot at pickup, a £15 excess luggage charge applies to that journey where the driver can safely carry it. The driver has the final say on whether the luggage can be carried.";
exports.EXCESS_LUGGAGE_LINE = "Excess luggage at pickup — £15";
exports.EXCESS_LUGGAGE_PENCE = 1500;
exports.RAV4_ONE_WAY_PENCE = 1000;
exports.RAV4_RETURN_PENCE = 1500;
function textOf(value) {
    if (typeof value === "number" && Number.isFinite(value))
        return String(Math.trunc(value));
    if (typeof value === "string")
        return value.trim();
    return "";
}
function parseWholeCount(value, missing, invalid, min, max) {
    const text = textOf(value);
    if (!text)
        return { ok: false, error: missing };
    if (!/^\d+$/.test(text))
        return { ok: false, error: invalid };
    const parsed = Number(text);
    if (parsed < min || parsed > max)
        return { ok: false, error: invalid };
    return { ok: true, value: parsed };
}
function capacityMessage(vehicleType) {
    if (vehicleType === "8_seater")
        return "An 8 Seater can take up to 8 passengers.";
    if (vehicleType === "executive")
        return "Enter the number of passengers travelling, from 1 to 8. We confirm that an Executive Car is suitable before we accept the booking.";
    return "A Standard Car can take up to 4 passengers. Please choose the 8 Seater for larger groups.";
}
function maxPassengers(vehicleType) {
    return vehicleType === "8_seater" || vehicleType === "executive" ? 8 : 4;
}
function readJourneyCounts(input) {
    const passengers = parseWholeCount(input.passengers, "Enter the number of passengers.", capacityMessage(input.vehicleType), 1, maxPassengers(input.vehicleType));
    if (!passengers.ok)
        return passengers;
    const luggage = parseWholeCount(input.luggage, "Enter the luggage count. Choose 0 if there is no luggage.", "Enter the number of luggage pieces, from 0 to 10.", 0, 10);
    if (!luggage.ok)
        return luggage;
    const isReturn = input.bookingType === "return";
    const reuse = input.reuseOutboundCounts === true || input.reuseOutboundCounts === "yes"
        || (input.reuseOutboundCounts == null && textOf(input.returnPassengers) === "" && textOf(input.returnLuggage) === "");
    let returnPassengers = passengers.value;
    let returnLuggage = luggage.value;
    if (isReturn && !reuse) {
        const returnPax = parseWholeCount(input.returnPassengers, "Enter the return passenger count, or choose to use the outward counts.", capacityMessage(input.vehicleType), 1, maxPassengers(input.vehicleType));
        if (!returnPax.ok)
            return returnPax;
        const returnBags = parseWholeCount(input.returnLuggage, "Enter the return luggage count, or choose to use the outward counts.", "Enter the number of luggage pieces, from 0 to 10.", 0, 10);
        if (!returnBags.ok)
            return returnBags;
        returnPassengers = returnPax.value;
        returnLuggage = returnBags.value;
    }
    return {
        ok: true,
        fields: {
            passengers: passengers.value,
            luggage: luggage.value,
            returnPassengers: isReturn ? returnPassengers : "",
            returnLuggage: isReturn ? returnLuggage : "",
            reuseOutboundCounts: isReturn && reuse,
        },
    };
}
const VENUE_PICKUP = /estelle manor|eynskam hall|\box29\s*6pn\b|soho farmhouse/i;
function rav4Quote(input) {
    const bookingType = input.bookingType === "return" ? "return" : "one_way";
    const pickup = String(input.pickup || "");
    const destination = String(input.destination || "");
    const fromVenue = VENUE_PICKUP.test(pickup);
    const involvesVenue = fromVenue || VENUE_PICKUP.test(destination);
    const pence = bookingType === "return" ? (involvesVenue ? 2500 : exports.RAV4_RETURN_PENCE) : (fromVenue ? 1500 : exports.RAV4_ONE_WAY_PENCE);
    const pounds = pence / 100;
    return {
        pence,
        reason: bookingType === "return"
            ? `Toyota RAV4 Hybrid — £${pounds} for both journeys`
            : `Toyota RAV4 Hybrid — £${pounds}`,
    };
}
function rav4SupplementPence(bookingType, pickup = "", destination = "") {
    return rav4Quote({ bookingType, pickup, destination }).pence;
}
function rav4ChargeReason(bookingType, pickup = "", destination = "") {
    return rav4Quote({ bookingType, pickup, destination }).reason;
}
function customerRav4Request(input) {
    const requested = input.requested === true || input.requested === "yes";
    if (input.vehicleType !== "standard" || !requested) {
        return {
            rav4UpgradeRequested: false,
            rav4UpgradeStatus: "",
            rav4SupplementPence: 0,
            rav4CheckedBookingType: "",
            rav4CheckedDateTime: "",
            rav4CheckedReturnDateTime: "",
        };
    }
    const bookingType = input.bookingType === "return" ? "return" : "one_way";
    return {
        rav4UpgradeRequested: true,
        rav4UpgradeStatus: "requested",
        rav4SupplementPence: rav4Quote({ bookingType, pickup: input.pickup, destination: input.destination }).pence,
        rav4CheckedBookingType: bookingType,
        rav4CheckedDateTime: input.dateTime,
        rav4CheckedReturnDateTime: bookingType === "return" ? input.returnDateTime : "",
    };
}
function chargesOf(value) {
    return Array.isArray(value) ? value.map((row) => ({ ...row })) : [];
}
function withoutKind(charges, kind) {
    return charges.filter((row) => row.kind !== kind);
}
function minuteKey(value) {
    const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    return match ? `${match[1]}T${match[2]}` : value.trim();
}
function scheduleChanged(previous, bookingType, dateTime, returnDateTime) {
    if (!previous || !previous.rav4CheckedDateTime)
        return false;
    return String(previous.rav4CheckedBookingType || "") !== bookingType
        || minuteKey(String(previous.rav4CheckedDateTime || "")) !== minuteKey(dateTime)
        || minuteKey(String(previous.rav4CheckedReturnDateTime || "")) !== minuteKey(returnDateTime);
}
function syncVehicleExtras(previous, next) {
    const bookingType = String(next.bookingType || "") === "return" ? "return" : "one_way";
    const dateTime = String(next.dateTime || next.pickupTime || "");
    const returnDateTime = bookingType === "return" ? String(next.returnDateTime || next.returnPickupTime || "") : "";
    const standard = String(next.vehicleType || "") === "standard";
    const requested = next.rav4UpgradeRequested === true || next.rav4UpgradeRequested === "yes";
    let charges = withoutKind(withoutKind(chargesOf(next.additionalCharges ?? previous?.additionalCharges), "rav4"), "excess_luggage");
    const wasApproved = String(previous?.rav4UpgradeStatus || "") === "approved";
    const changed = scheduleChanged(previous, bookingType, dateTime, returnDateTime);
    const approveNow = next.rav4ApproveNow === true;
    const declineNow = next.rav4DeclineNow === true;
    const refundNow = next.rav4RefundNow === true;
    let status = "";
    let supplement = 0;
    let refundDue = Math.max(0, Math.round(Number(previous?.rav4RefundDuePence) || 0));
    let checkedType = "";
    let checkedDate = "";
    let checkedReturn = "";
    if (!standard || !requested) {
        if (wasApproved || refundNow) {
            status = "refunded";
            supplement = rav4Quote({
                bookingType: String(previous?.rav4CheckedBookingType || previous?.bookingType || bookingType),
                pickup: String(previous?.pickup || previous?.pickupLocation || ""),
                destination: String(previous?.destination || ""),
            }).pence;
            refundDue = supplement;
        }
    }
    else {
        const quote = rav4Quote({
            bookingType,
            pickup: String(next.pickup || next.pickupLocation || ""),
            destination: String(next.destination || ""),
        });
        supplement = quote.pence;
        const supplementChanged = Boolean(previous && previous.rav4UpgradeStatus === "approved" && Number(previous.rav4SupplementPence) > 0 && Number(previous.rav4SupplementPence) !== supplement);
        checkedType = String(previous?.rav4CheckedBookingType || bookingType);
        checkedDate = String(previous?.rav4CheckedDateTime || dateTime);
        checkedReturn = String(previous?.rav4CheckedReturnDateTime || (bookingType === "return" ? returnDateTime : ""));
        if (refundNow)
            status = "refunded";
        else if (declineNow)
            status = "declined";
        else if (approveNow)
            status = "approved";
        else if (wasApproved && !changed && !supplementChanged)
            status = "approved";
        else
            status = "requested";
        if (status === "approved" || status === "declined" || status === "refunded") {
            checkedType = bookingType;
            checkedDate = dateTime;
            checkedReturn = returnDateTime;
        }
        if (status === "approved") {
            charges.push({
                id: "rav4-upgrade",
                kind: "rav4",
                amountPence: supplement,
                reason: quote.reason,
                leg: bookingType === "return" ? "both" : "outbound",
            });
        }
        if (status === "refunded")
            refundDue = supplement;
    }
    if (next.excessLuggageOutbound === true) {
        charges.push({ id: "excess-luggage-outbound", kind: "excess_luggage", leg: "outbound", amountPence: exports.EXCESS_LUGGAGE_PENCE, reason: exports.EXCESS_LUGGAGE_LINE });
    }
    if (bookingType === "return" && next.excessLuggageReturn === true) {
        charges.push({ id: "excess-luggage-return", kind: "excess_luggage", leg: "return", amountPence: exports.EXCESS_LUGGAGE_PENCE, reason: exports.EXCESS_LUGGAGE_LINE });
    }
    return {
        rav4UpgradeRequested: standard && requested && status !== "refunded",
        rav4UpgradeStatus: status,
        rav4SupplementPence: status === "approved" || status === "requested" ? supplement : 0,
        rav4CheckedBookingType: checkedType,
        rav4CheckedDateTime: checkedDate,
        rav4CheckedReturnDateTime: checkedReturn,
        rav4RefundDuePence: refundDue,
        rav4ApproveNow: false,
        rav4DeclineNow: false,
        rav4RefundNow: false,
        additionalCharges: charges,
        excessLuggageOutbound: next.excessLuggageOutbound === true,
        excessLuggageReturn: bookingType === "return" && next.excessLuggageReturn === true,
    };
}
