"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HEARD_ABOUT_LABELS = exports.GUEST_RATE_MESSAGE = exports.GUEST_CLAIM_ORIGIN = exports.GUEST_CLAIM_TTL_MS = exports.GUEST_RATE_WINDOW_MS = exports.GUEST_RATE_LIMIT = exports.CONTACT_REQUIRED_MESSAGE = exports.CONTACT_HELPER = exports.OFFICE_PHONE = void 0;
exports.isGuestRateError = isGuestRateError;
exports.heardAboutLabel = heardAboutLabel;
exports.resolveQuoteReturn = resolveQuoteReturn;
exports.requestFollowUpText = requestFollowUpText;
exports.confirmationBlockReason = confirmationBlockReason;
exports.collectionTerms = collectionTerms;
exports.normaliseGuestEmail = normaliseGuestEmail;
exports.normaliseGuestPhone = normaliseGuestPhone;
exports.hashGuestKey = hashGuestKey;
exports.clientIpHash = clientIpHash;
exports.newGuestClaimToken = newGuestClaimToken;
exports.guestBookingNumber = guestBookingNumber;
exports.nextGuestRate = nextGuestRate;
exports.prepareGuestBooking = prepareGuestBooking;
exports.commitGuestBooking = commitGuestBooking;
exports.decideGuestClaim = decideGuestClaim;
exports.guestClaimPatch = guestClaimPatch;
const attribution_1 = require("../marketing/attribution");
const crypto_1 = require("crypto");
const bookingTerms_1 = require("../terms/bookingTerms");
const placeRecord_1 = require("../locations/placeRecord");
const journeyStops_1 = require("./journeyStops");
const executiveService_1 = require("../quotes/executiveService");
const sohoFare_1 = require("../quotes/sohoFare");
const estelleFare_1 = require("../quotes/estelleFare");
const cotswoldsPolicy_1 = require("../cotswoldsPolicy");
const airportWaitingPolicy_1 = require("../airportWaitingPolicy");
const customerPaymentMethod_1 = require("./customerPaymentMethod");
const rav4Upgrade_1 = require("../rav4Upgrade");
const vehicleExtras_1 = require("./vehicleExtras");
const guestPhone_1 = require("./guestPhone");
exports.OFFICE_PHONE = "07776 897772";
exports.CONTACT_HELPER = guestPhone_1.GUEST_PHONE_REQUIRED_MESSAGE;
exports.CONTACT_REQUIRED_MESSAGE = `${guestPhone_1.GUEST_PHONE_REQUIRED_MESSAGE} You can also call us on ${exports.OFFICE_PHONE}.`;
exports.GUEST_RATE_LIMIT = 8;
exports.GUEST_RATE_WINDOW_MS = 60 * 60 * 1000;
exports.GUEST_CLAIM_TTL_MS = 14 * 24 * 60 * 60 * 1000;
exports.GUEST_CLAIM_ORIGIN = "https://customer.spires-taxis.com/claim";
exports.GUEST_RATE_MESSAGE = `We already have several recent requests from these details. Please call ${exports.OFFICE_PHONE} if you still need help, and do not send the form again.`;
function isGuestRateError(err) {
    return Boolean(err && typeof err === "object" && err.code === "RATE");
}
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SUBMISSION_PATTERN = /^[A-Za-z0-9_-]{16,80}$/;
function parsePlace(value) {
    if (typeof value !== "string")
        return value;
    try {
        return JSON.parse(value);
    }
    catch {
        return null;
    }
}
function str(value) {
    return typeof value === "string" ? value.trim() : "";
}
exports.HEARD_ABOUT_LABELS = {
    google: "Google",
    facebook: "Facebook",
    instagram: "Instagram",
    friend_or_family: "Friend or family",
    used_before: "Used us before",
    website: "Your website",
    other: "Other",
};
function heardAboutLabel(code, detail) {
    const key = str(code);
    const label = exports.HEARD_ABOUT_LABELS[key];
    if (!label)
        return "";
    const extra = str(detail).replace(/\s+/g, " ").slice(0, 80);
    return key === "other" && extra ? `${label}: ${extra}` : label;
}
function flag(value) {
    return value === true || value === "true" || value === "yes" || value === "on";
}
function isYmd(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function isHm(value) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
function splitDateTime(value) {
    if (!value.includes("T"))
        return { date: "", time: "" };
    const [date, rest] = value.split("T");
    return { date: date || "", time: (rest || "").slice(0, 5) };
}
/** Quote requests may omit a return clock time. A flight-monitored landing is not stored as a pickup time. */
function resolveQuoteReturn(body, dateTime) {
    if (str(body.bookingType) !== "return") {
        return { ok: true, value: { openReturn: false, returnDate: "", returnWhen: "", returnLandingTime: "", returnTimeToBeConfirmed: false } };
    }
    const explicitOpen = body.openReturn === true || body.openReturn === "yes";
    const direct = splitDateTime(str(body.returnDateTime) || str(body.returnPickupTime));
    const returnDate = str(body.returnDate) || direct.date;
    let rawTime = explicitOpen ? "" : str(body.returnTime) || direct.time;
    const airport = flag(body.returnAirportCollection);
    const flightMonitored = airport && str(body.returnCollectionLocationKind) !== "hotel" && str(body.returnCollectionArrangement) !== "fixed_time";
    const landingField = str(body.returnLandingTime).slice(0, 5);
    let landing = flightMonitored && isHm(landingField) ? landingField : "";
    if (flightMonitored && !explicitOpen && !landing && isHm(rawTime)) {
        landing = rawTime.slice(0, 5);
        rawTime = "";
    }
    const hasTime = isHm(rawTime);
    if (!isYmd(returnDate))
        return { ok: false, error: "Return bookings need a return date." };
    if (!hasTime && !explicitOpen && !flightMonitored) {
        return { ok: false, error: "Enter the return pickup time, or choose return time to be confirmed." };
    }
    const outboundDate = dateTime.slice(0, 10);
    if (hasTime && `${returnDate}T${rawTime}` < dateTime) {
        return { ok: false, error: "The return needs to be at the same time as the outward journey, or later." };
    }
    if (!hasTime && returnDate < outboundDate) {
        return { ok: false, error: "The return date needs to be the same day as the outward journey, or later." };
    }
    const returnWhen = hasTime ? `${returnDate}T${rawTime}` : "";
    return {
        ok: true,
        value: {
            openReturn: explicitOpen && !returnWhen,
            returnDate,
            returnWhen,
            returnLandingTime: landing,
            returnTimeToBeConfirmed: !returnWhen && !landing,
        },
    };
}
function requestFollowUpText(input) {
    const parts = [];
    if (input.returnTimeToBeConfirmed)
        parts.push("Return time to be confirmed.");
    if (input.flightDetailsToFollow || input.returnFlightDetailsToFollow)
        parts.push("Flight details to follow.");
    return parts.join(" ");
}
function confirmationBlockReason(booking) {
    const text = requestFollowUpText({
        returnTimeToBeConfirmed: booking.returnTimeToBeConfirmed === true,
        flightDetailsToFollow: booking.flightDetailsToFollow === true,
        returnFlightDetailsToFollow: booking.returnFlightDetailsToFollow === true,
    });
    if (!text)
        return "";
    return `${text} Confirmation and driver allocation stay blocked until those details are saved.`;
}
function collectionLeg(body, prefix, active, now, hints = {}) {
    if (!active)
        return { ok: true, fields: {} };
    const key = (name) => (prefix ? `${prefix}${name[0].toUpperCase()}${name.slice(1)}` : name);
    const kind = str(body[key("collectionLocationKind")]) === "hotel" ? "hotel" : "terminal";
    const requested = str(body[key("collectionArrangement")]);
    const arrangement = kind === "hotel" || requested === "fixed_time" ? "fixed_time" : "flight_monitored";
    const flight = str(body[prefix ? "returnFlightNumber" : "flightNumber"]);
    const arrival = str(body[key("arrivalDate")]);
    const landingRaw = str(body[key("landingTime")]).slice(0, 5);
    const landingTime = arrangement === "flight_monitored" && isHm(landingRaw) ? landingRaw : "";
    let arrivalDate = isYmd(arrival) ? arrival : "";
    if (!arrivalDate && flight && isYmd(hints.knownDate || ""))
        arrivalDate = hints.knownDate || "";
    const flightDetailsToFollow = arrangement === "flight_monitored" && (!flight || !arrivalDate);
    if (arrangement === "fixed_time" && !hints.deferFixedAck && !flag(body[key("fixedTimeAcknowledged")])) {
        return { ok: false, error: "Tick the box to confirm this collection time will not be flight monitored." };
    }
    const location = (str(body[key("collectionLocation")]) || hints.locationFallback || "").slice(0, 240);
    if (!location)
        return { ok: false, error: "Enter the exact collection location, including the terminal or hotel." };
    const acceptedAt = new Date(now).toISOString();
    return {
        ok: true,
        fields: {
            [key("collectionLocationKind")]: kind,
            [key("collectionArrangement")]: arrangement,
            [key("collectionLocation")]: location,
            [key("arrivalDate")]: arrivalDate,
            [key("landingTime")]: landingTime,
            [key("flightDetailsToFollow")]: flightDetailsToFollow,
            [key("precedingFlight")]: flag(body[key("precedingFlight")]),
            [key("travellingIndependently")]: flag(body[key("travellingIndependently")]),
            [key("assistanceRequested")]: flag(body[key("assistanceRequested")]),
            [key("assistanceNote")]: str(body[key("assistanceNote")]).slice(0, 500),
            [key("walkingAid")]: flag(body[key("walkingAid")]),
            [key("wheelchairCarriage")]: flag(body[key("wheelchairCarriage")]),
            [key("fixedTimeAcknowledged")]: arrangement === "fixed_time",
            [key("collectionTermsAcceptedAt")]: acceptedAt,
            [key("flightNumberReferenceOnly")]: arrangement === "fixed_time" && Boolean(flight),
        },
    };
}
function collectionTerms(body, airportCollection, returnAirportCollection, now, hints = {}) {
    const requested = flag(body.assistanceRequested) || Boolean(str(body.assistanceNote)) || flag(body.walkingAid) || flag(body.wheelchairCarriage);
    const note = str(body.assistanceNote).slice(0, 500);
    if (requested && !note)
        return { ok: false, error: 'Tell us what practical assistance is needed.' };
    const general = { assistanceRequested: requested, assistanceNote: requested ? note : '', walkingAid: requested && flag(body.walkingAid), wheelchairCarriage: requested && flag(body.wheelchairCarriage) };
    if (!airportCollection && !returnAirportCollection)
        return { ok: true, fields: general };
    if (str(body.waitingPolicyVersion) !== airportWaitingPolicy_1.CURRENT_WAITING_VERSION)
        return { ok: false, error: "The collection terms have changed. Reload the booking form and review the current waiting policy." };
    const outbound = collectionLeg(body, "", airportCollection, now, {
        locationFallback: hints.outboundPlace,
        knownDate: hints.outboundDate,
    });
    if (!outbound.ok)
        return outbound;
    const returning = collectionLeg(body, "return", returnAirportCollection, now, {
        deferFixedAck: hints.returnClockSet === false,
        locationFallback: hints.returnPlace,
        knownDate: hints.returnDate,
    });
    if (!returning.ok)
        return returning;
    return {
        ok: true,
        fields: {
            ...general,
            waitingPolicyVersion: airportWaitingPolicy_1.CURRENT_WAITING_VERSION,
            ...outbound.fields,
            ...returning.fields,
        },
    };
}
function normaliseGuestEmail(value) {
    const email = value.trim().toLowerCase();
    return EMAIL_PATTERN.test(email) ? email : "";
}
/** Guest requests need a UK or international telephone number. Empty, invalid, and placeholder values are rejected. */
function normaliseGuestPhone(value) {
    return (0, guestPhone_1.requireGuestPhone)(value);
}
function hashGuestKey(value) {
    return (0, crypto_1.createHash)("sha256").update(value).digest("hex");
}
function clientIpHash(forwardedFor) {
    const first = str(forwardedFor).split(",")[0].trim() || "unknown";
    return hashGuestKey(first).slice(0, 40);
}
function newGuestClaimToken() {
    const token = (0, crypto_1.randomBytes)(32).toString("base64url");
    return { token, hash: hashGuestKey(token) };
}
function guestBookingNumber(now) {
    return `SP${now.toString(36).toUpperCase()}${(0, crypto_1.randomBytes)(4).toString("hex").toUpperCase()}`;
}
function nextGuestRate(current, now, limit = exports.GUEST_RATE_LIMIT, windowMs = exports.GUEST_RATE_WINDOW_MS) {
    if (!current || now - current.windowStart >= windowMs) {
        return { allowed: true, next: { count: 1, windowStart: now } };
    }
    if (current.count >= limit)
        return { allowed: false, next: current };
    return { allowed: true, next: { count: current.count + 1, windowStart: current.windowStart } };
}
function prepareGuestBooking(body, options) {
    if (str(body._gotcha))
        return { ok: true, spam: true };
    const name = str(body.name).slice(0, 120);
    if (name.length < 2)
        return { ok: false, error: "Please enter your full name." };
    const email = normaliseGuestEmail(str(body.email));
    if (str(body.email) && !email) {
        return { ok: false, error: "Enter a valid email address, or leave it blank if you have given a phone number." };
    }
    const phone = normaliseGuestPhone(str(body.phone));
    if (!str(body.phone))
        return { ok: false, error: guestPhone_1.GUEST_PHONE_REQUIRED_MESSAGE };
    if (phone === null)
        return { ok: false, error: guestPhone_1.GUEST_PHONE_INVALID_MESSAGE };
    const pickup = str(body.pickup).slice(0, 240);
    const destination = str(body.destination).slice(0, 240);
    const stops = (0, journeyStops_1.readStops)(body, "stops", pickup, destination);
    const stopError = (0, journeyStops_1.validateStops)(stops);
    if (stopError)
        return { ok: false, error: stopError };
    const ends = (0, journeyStops_1.applyStopEnds)(stops);
    if (ends.pickup.length < 3 || ends.destination.length < 3) {
        return { ok: false, error: "Enter a pickup address and a destination." };
    }
    const direct = splitDateTime(str(body.dateTime));
    const date = str(body.date) || direct.date;
    const time = str(body.time) || direct.time;
    if (!isYmd(date) || !isHm(time))
        return { ok: false, error: "Enter the date and pickup time." };
    if (date < options.todayYmd)
        return { ok: false, error: "Choose a travel date that is today or later." };
    const dateTime = `${date}T${time}`;
    const vehicleType = str(body.vehicleType);
    const bookingTypeEarly = str(body.bookingType) === "return" ? "return" : "one_way";
    const counts = (0, vehicleExtras_1.readJourneyCounts)({
        vehicleType: vehicleType === "8_seater" || vehicleType === "executive" ? vehicleType : "standard",
        bookingType: bookingTypeEarly,
        passengers: body.passengers,
        luggage: body.luggage,
        returnPassengers: body.returnPassengers,
        returnLuggage: body.returnLuggage,
        reuseOutboundCounts: body.reuseOutboundCounts,
    });
    if (vehicleType === "standard" || vehicleType === "8_seater" || vehicleType === "executive") {
        if (!counts.ok)
            return { ok: false, error: counts.error };
    }
    const passengers = counts.ok ? Number(counts.fields.passengers) : 0;
    let executiveFields = {};
    if (vehicleType === "executive") {
        const decision = (0, executiveService_1.assessExecutiveBooking)({
            enabled: options.executiveEnabled,
            passengers,
            bookingType: str(body.bookingType),
            journeyType: str(body.journeyType),
            pickup: ends.pickup,
            destination: ends.destination,
            stops,
            returnPickup: str(body.returnPickupLocation),
            returnDestination: str(body.returnDestination),
            returnStops: str(body.bookingType) === "return" ? (0, journeyStops_1.readStops)(body, "returnStops", str(body.returnPickupLocation), str(body.returnDestination)) : [],
        });
        if (!decision.ok)
            return { ok: false, error: decision.error };
        executiveFields = decision.fields;
    }
    else if (vehicleType !== "standard" && vehicleType !== "8_seater") {
        return { ok: false, error: "Please choose a Standard Car or an 8 Seater." };
    }
    const bookingType = bookingTypeEarly;
    const returnStops = bookingType === "return" ? (0, journeyStops_1.readStops)(body, "returnStops", str(body.returnPickupLocation), str(body.returnDestination)) : [];
    const returnEnds = (0, journeyStops_1.applyStopEnds)(returnStops);
    const returnPickupLocation = returnEnds.pickup.slice(0, 240);
    const returnDestination = returnEnds.destination.slice(0, 240);
    const returnNoticeNote = str(body.returnNoticeNote).slice(0, 400);
    if (bookingType === "return") {
        const returnStopError = (0, journeyStops_1.validateStops)(returnStops);
        if (returnStopError)
            return { ok: false, error: `Return: ${returnStopError}` };
    }
    const resolvedReturn = resolveQuoteReturn(body, dateTime);
    if (!resolvedReturn.ok)
        return resolvedReturn;
    const { openReturn, returnDate, returnWhen, returnLandingTime, returnTimeToBeConfirmed } = resolvedReturn.value;
    const terms = (0, bookingTerms_1.onlineTermsAcceptance)({
        termsAccepted: body.termsAccepted === true || body.termsAccepted === "yes",
        termsVersion: str(body.termsVersion),
        channel: "website",
    });
    if (!terms.ok)
        return { ok: false, error: terms.error };
    const airportCollection = flag(body.airportCollection);
    const returnAirportCollection = bookingType === "return" && flag(body.returnAirportCollection);
    const collection = collectionTerms(body, airportCollection, returnAirportCollection, options.now, {
        outboundDate: date,
        returnDate,
        outboundPlace: ends.pickup,
        returnPlace: returnPickupLocation,
        returnClockSet: Boolean(returnWhen),
    });
    if (!collection.ok)
        return collection;
    const hire = (0, cotswoldsPolicy_1.cotswoldsRequest)(body, dateTime, vehicleType, options.now);
    if (!hire.ok)
        return hire;
    const paymentChoice = (0, customerPaymentMethod_1.normaliseCustomerPaymentMethod)(body.paymentMethod);
    if (!paymentChoice.ok)
        return { ok: false, error: paymentChoice.error };
    const paymentMethod = paymentChoice.method;
    const details = (str(body.specialRequirements) || str(body.notes) || str(body.message)).slice(0, 2000);
    const websiteEnquiryRef = /^ST-[A-Z0-9]{6}$/.test(str(body.websiteEnquiryRef)) ? str(body.websiteEnquiryRef) : "";
    const rawLandingPath = str(body.websiteLandingPath);
    const websiteLandingPath = rawLandingPath.startsWith("/") ? rawLandingPath.slice(0, 200) : "";
    const websitePageUrl = str(body.websitePageUrl).startsWith("https://www.spires-taxis.com/")
        ? str(body.websitePageUrl).slice(0, 500)
        : "";
    const heardCode = str(body.heardAbout);
    const heardAbout = exports.HEARD_ABOUT_LABELS[heardCode] ? heardCode : "";
    const heardAboutDetail = heardAbout === "other" ? str(body.heardAboutDetail).replace(/\s+/g, " ").slice(0, 80) : "";
    const contactBy = email && phone ? "both" : email ? "email" : "phone";
    const submissionId = SUBMISSION_PATTERN.test(str(body.submissionId)) ? str(body.submissionId) : "";
    const claim = email
        ? {
            token: options.claimToken?.token || "",
            hash: options.claimToken?.hash || "",
            email,
        }
        : null;
    const pickupPlace = (0, placeRecord_1.placeRecord)(parsePlace(body.pickupPlace) || ends.pickupPlace, ends.pickup);
    const destinationPlace = (0, placeRecord_1.placeRecord)(parsePlace(body.destinationPlace) || ends.destinationPlace, ends.destination);
    const record = {
        source: "website",
        marketingAttribution: (0, attribution_1.readAttribution)(body.marketingAttribution, options.now),
        guestRequest: true,
        accountLinked: false,
        createdByFunction: true,
        bookingNumber: options.bookingNumber,
        bookingMethod: "internet",
        name,
        hirerName: name,
        email,
        hirerEmail: email,
        phone,
        hirerPhone: phone,
        contactBy,
        pickup: ends.pickup,
        pickupLocation: ends.pickup,
        destination: ends.destination,
        stops,
        extraStops: (0, journeyStops_1.hasExtraStops)(stops) || (0, journeyStops_1.hasExtraStops)(returnStops),
        ...(pickupPlace ? { pickupPlace } : {}),
        ...(destinationPlace ? { destinationPlace } : {}),
        dateTime,
        pickupTime: dateTime,
        ...(counts.ok ? counts.fields : {}),
        luggageNote: str(body.luggageNote).slice(0, 500),
        specialRequirements: details,
        notes: details,
        bookingType,
        returnTrip: bookingType === "return",
        returnDateTime: bookingType === "return" ? returnWhen : "",
        returnPickupTime: bookingType === "return" ? returnWhen : "",
        returnDate: bookingType === "return" ? returnDate : "",
        openReturn: openReturn,
        returnNoticeNote: bookingType === "return" ? returnNoticeNote : "",
        openReturnNotice: openReturn ? journeyStops_1.OPEN_RETURN_NOTICE : "",
        returnStops: bookingType === "return" ? returnStops : [],
        returnPickupLocation: bookingType === "return" ? returnPickupLocation : "",
        returnDestination: bookingType === "return" ? returnDestination : "",
        airportCollection,
        returnAirportCollection,
        flightNumber: airportCollection ? str(body.flightNumber).slice(0, 40) : "",
        terminal: airportCollection ? str(body.terminal).slice(0, 40) : "",
        returnFlightNumber: returnAirportCollection ? str(body.returnFlightNumber).slice(0, 40) : "",
        ...collection.fields,
        returnLandingTime: bookingType === "return" ? returnLandingTime : "",
        returnTimeToBeConfirmed: bookingType === "return" && returnTimeToBeConfirmed,
        requestFollowUp: requestFollowUpText({
            returnTimeToBeConfirmed: bookingType === "return" && returnTimeToBeConfirmed,
            flightDetailsToFollow: collection.fields.flightDetailsToFollow === true,
            returnFlightDetailsToFollow: collection.fields.returnFlightDetailsToFollow === true,
        }),
        vehicleType,
        paymentMethod,
        paymentStatus: "pending",
        status: "pending",
        customerStatus: "pending",
        adminStatus: "pending",
        awaitingStaffResponse: true,
        ...(0, vehicleExtras_1.customerRav4Request)({
            vehicleType,
            bookingType,
            requested: flag(body.rav4UpgradeRequested),
            dateTime,
            returnDateTime: bookingType === "return" ? returnWhen : "",
            pickup: ends.pickup,
            destination: ends.destination,
        }),
        ...(() => {
            const rav4 = flag(body.rav4UpgradeRequested)
                ? (0, rav4Upgrade_1.requestedRav4Upgrade)(vehicleType, bookingType, ends.pickup, ends.destination)
                : null;
            return rav4 ? { rav4Upgrade: rav4 } : {};
        })(),
        ...executiveFields,
        ...(() => {
            const soho = (0, sohoFare_1.sohoFarmhouseFare)({
                pickup: ends.pickup,
                destination: ends.destination,
                vehicleType,
                bookingType,
                stops,
            });
            if (soho && soho.amount != null)
                return { sohoSuggestedFarePounds: soho.amount, sohoFareKind: soho.kind };
            const estelle = (0, estelleFare_1.estelleManorFare)({
                pickup: ends.pickup,
                destination: ends.destination,
                vehicleType,
                bookingType,
                stops,
            });
            return estelle && estelle.amount != null ? { estelleSuggestedFarePounds: estelle.amount, estelleFareKind: estelle.kind } : {};
        })(),
        ...hire.fields,
        depositRequired: false,
        depositStatus: "not_required",
        termsAccepted: true,
        termsVersion: terms.version,
        acceptanceMethod: "website",
        ...(heardAbout ? { heardAbout, heardAboutDetail } : {}),
        ...(websiteEnquiryRef ? { websiteEnquiryRef } : {}),
        ...(websiteLandingPath ? { websiteLandingPath } : {}),
        ...(websitePageUrl ? { websitePageUrl } : {}),
    };
    return {
        ok: true,
        submissionId,
        contactHash: hashGuestKey(`${email}|${phone}`),
        record,
        claim: claim && claim.hash ? claim : null,
    };
}
async function commitGuestBooking(db, prepared, meta) {
    const bookingNumber = String(prepared.record.bookingNumber || "");
    const email = String(prepared.record.email || "");
    const phone = String(prepared.record.phone || "");
    const name = String(prepared.record.name || "");
    if (prepared.submissionId) {
        const existing = await db.getSubmission(prepared.submissionId);
        if (existing) {
            return { ok: true, duplicate: true, ...existing, claimToken: "", email, phone, name };
        }
    }
    const ip = nextGuestRate(await db.getRate(`ip:${meta.ipHash}`), meta.now);
    const contact = nextGuestRate(await db.getRate(`contact:${prepared.contactHash}`), meta.now);
    if (!ip.allowed || !contact.allowed) {
        return {
            ok: false,
            status: 429,
            error: exports.GUEST_RATE_MESSAGE,
        };
    }
    const saved = await db.insert({
        submissionId: prepared.submissionId,
        bookingId: meta.bookingId,
        bookingNumber,
        record: prepared.record,
        ipHash: meta.ipHash,
        contactHash: prepared.contactHash,
        ipRate: ip.next,
        contactRate: contact.next,
        claim: prepared.claim
            ? {
                hash: prepared.claim.hash,
                email: prepared.claim.email,
                bookingId: meta.bookingId,
                expiresAt: meta.now + exports.GUEST_CLAIM_TTL_MS,
            }
            : null,
    });
    return {
        ok: true,
        duplicate: saved.duplicate,
        bookingId: saved.bookingId,
        bookingNumber: saved.bookingNumber,
        claimToken: saved.duplicate ? "" : prepared.claim?.token || "",
        email,
        phone,
        name,
    };
}
function decideGuestClaim(input) {
    if (!input.claim || !input.claim.bookingId)
        return { ok: false, error: "This link is not valid." };
    if (input.claim.used)
        return { ok: false, error: "This request is already linked to an account." };
    if (input.claim.expiresAt <= input.now) {
        return { ok: false, error: `This link has expired. Your request is still saved. Call us on ${exports.OFFICE_PHONE} if you need help.` };
    }
    const accountEmail = normaliseGuestEmail(input.accountEmail);
    if (!accountEmail)
        return { ok: false, error: "An email address is required before this request can be added to an account." };
    if (accountEmail !== normaliseGuestEmail(input.claim.email)) {
        return { ok: false, error: "Sign in with the email address on this request." };
    }
    return { ok: true, bookingId: input.claim.bookingId };
}
/** Fields written when a verified claim succeeds. One booking only. */
function guestClaimPatch(uid) {
    return { uid, accountLinked: true };
}
