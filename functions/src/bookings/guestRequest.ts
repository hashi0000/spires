import { readAttribution } from "../marketing/attribution";
import { createHash, randomBytes } from "crypto";
import { onlineTermsAcceptance } from "../terms/bookingTerms";
import { placeRecord } from "../locations/placeRecord";
import { applyStopEnds, hasExtraStops, OPEN_RETURN_NOTICE, readStops, validateStops } from "./journeyStops";
import { assessExecutiveBooking } from "../quotes/executiveService";
import { sohoFarmhouseFare } from "../quotes/sohoFare";
import { estelleManorFare } from "../quotes/estelleFare";
import { cotswoldsRequest } from "../cotswoldsPolicy";
import { CURRENT_WAITING_VERSION } from "../airportWaitingPolicy";
import { normaliseCustomerPaymentMethod } from "./customerPaymentMethod";
import { requestedRav4Upgrade } from "../rav4Upgrade";
import { customerRav4Request, readJourneyCounts } from "./vehicleExtras";

export const OFFICE_PHONE = "07776 897772";
export const CONTACT_HELPER = "Please provide a phone number or email address so we can respond to your request.";
export const CONTACT_REQUIRED_MESSAGE = `${CONTACT_HELPER} You can also call us on ${OFFICE_PHONE}.`;
export const GUEST_RATE_LIMIT = 8;
export const GUEST_RATE_WINDOW_MS = 60 * 60 * 1000;
export const GUEST_CLAIM_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const GUEST_CLAIM_ORIGIN = "https://customer.spires-taxis.com/claim";
export const GUEST_RATE_MESSAGE = `We already have several recent requests from these details. Please call ${OFFICE_PHONE} if you still need help, and do not send the form again.`;

export function isGuestRateError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { code?: string }).code === "RATE");
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;
const SUBMISSION_PATTERN = /^[A-Za-z0-9_-]{16,80}$/;

export type GuestContactBy = "email" | "phone" | "both";

export type PreparedGuest = {
  ok: true;
  spam?: false;
  submissionId: string;
  contactHash: string;
  record: Record<string, unknown>;
  claim: { token: string; hash: string; email: string } | null;
};

export type GuestPrepareResult =
  | PreparedGuest
  | { ok: true; spam: true }
  | { ok: false; error: string };

export type RateRow = { count: number; windowStart: number };

export type GuestDb = {
  getSubmission(id: string): Promise<{ bookingId: string; bookingNumber: string } | null>;
  getRate(key: string): Promise<RateRow | null>;
  insert(input: {
    submissionId: string;
    bookingId: string;
    bookingNumber: string;
    record: Record<string, unknown>;
    ipHash: string;
    contactHash: string;
    ipRate: RateRow;
    contactRate: RateRow;
    claim: { hash: string; email: string; bookingId: string; expiresAt: number } | null;
  }): Promise<{ duplicate: boolean; bookingId: string; bookingNumber: string }>;
};

export type GuestCommitResult =
  | {
      ok: true;
      duplicate: boolean;
      bookingId: string;
      bookingNumber: string;
      claimToken: string;
      email: string;
      phone: string;
      name: string;
    }
  | { ok: false; status: number; error: string };

function parsePlace(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export const HEARD_ABOUT_LABELS: Record<string, string> = {
  google: "Google",
  facebook: "Facebook",
  instagram: "Instagram",
  friend_or_family: "Friend or family",
  used_before: "Used us before",
  website: "Your website",
  other: "Other",
};

export function heardAboutLabel(code: unknown, detail?: unknown): string {
  const key = str(code);
  const label = HEARD_ABOUT_LABELS[key];
  if (!label) return "";
  const extra = str(detail).replace(/\s+/g, " ").slice(0, 80);
  return key === "other" && extra ? `${label}: ${extra}` : label;
}

function flag(value: unknown): boolean {
  return value === true || value === "true" || value === "yes" || value === "on";
}

function isYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isHm(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function splitDateTime(value: string): { date: string; time: string } {
  if (!value.includes("T")) return { date: "", time: "" };
  const [date, rest] = value.split("T");
  return { date: date || "", time: (rest || "").slice(0, 5) };
}

export type QuoteReturn = {
  openReturn: boolean;
  returnDate: string;
  returnWhen: string;
  returnLandingTime: string;
  returnTimeToBeConfirmed: boolean;
};

/** Quote requests may omit a return clock time. A flight-monitored landing is not stored as a pickup time. */
export function resolveQuoteReturn(body: Record<string, unknown>, dateTime: string): { ok: true; value: QuoteReturn } | { ok: false; error: string } {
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
  if (!isYmd(returnDate)) return { ok: false, error: "Return bookings need a return date." };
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

export function requestFollowUpText(input: {
  returnTimeToBeConfirmed?: boolean;
  flightDetailsToFollow?: boolean;
  returnFlightDetailsToFollow?: boolean;
}): string {
  const parts: string[] = [];
  if (input.returnTimeToBeConfirmed) parts.push("Return time to be confirmed.");
  if (input.flightDetailsToFollow || input.returnFlightDetailsToFollow) parts.push("Flight details to follow.");
  return parts.join(" ");
}

export function confirmationBlockReason(booking: Record<string, unknown>): string {
  const text = requestFollowUpText({
    returnTimeToBeConfirmed: booking.returnTimeToBeConfirmed === true,
    flightDetailsToFollow: booking.flightDetailsToFollow === true,
    returnFlightDetailsToFollow: booking.returnFlightDetailsToFollow === true,
  });
  if (!text) return "";
  return `${text} Confirmation and driver allocation stay blocked until those details are saved.`;
}

function collectionLeg(
  body: Record<string, unknown>,
  prefix: "" | "return",
  active: boolean,
  now: number,
  hints: { deferFixedAck?: boolean; locationFallback?: string; knownDate?: string } = {}
): { ok: true; fields: Record<string, unknown> } | { ok: false; error: string } {
  if (!active) return { ok: true, fields: {} };
  const key = (name: string) => (prefix ? `${prefix}${name[0].toUpperCase()}${name.slice(1)}` : name);
  const kind = str(body[key("collectionLocationKind")]) === "hotel" ? "hotel" : "terminal";
  const requested = str(body[key("collectionArrangement")]);
  const arrangement = kind === "hotel" || requested === "fixed_time" ? "fixed_time" : "flight_monitored";
  const flight = str(body[prefix ? "returnFlightNumber" : "flightNumber"]);
  const arrival = str(body[key("arrivalDate")]);
  const landingRaw = str(body[key("landingTime")]).slice(0, 5);
  const landingTime = arrangement === "flight_monitored" && isHm(landingRaw) ? landingRaw : "";
  let arrivalDate = isYmd(arrival) ? arrival : "";
  if (!arrivalDate && flight && isYmd(hints.knownDate || "")) arrivalDate = hints.knownDate || "";
  const flightDetailsToFollow = arrangement === "flight_monitored" && (!flight || !arrivalDate);
  if (arrangement === "fixed_time" && !hints.deferFixedAck && !flag(body[key("fixedTimeAcknowledged")])) {
    return { ok: false, error: "Tick the box to confirm this collection time will not be flight monitored." };
  }
  const location = (str(body[key("collectionLocation")]) || hints.locationFallback || "").slice(0, 240);
  if (!location) return { ok: false, error: "Enter the exact collection location, including the terminal or hotel." };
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

export function collectionTerms(
  body: Record<string, unknown>,
  airportCollection: boolean,
  returnAirportCollection: boolean,
  now: number,
  hints: { outboundDate?: string; returnDate?: string; outboundPlace?: string; returnPlace?: string; returnClockSet?: boolean } = {}
): { ok: true; fields: Record<string, unknown> } | { ok: false; error: string } {
  const requested = flag(body.assistanceRequested) || Boolean(str(body.assistanceNote)) || flag(body.walkingAid) || flag(body.wheelchairCarriage);
  const note = str(body.assistanceNote).slice(0,500);
  if (requested && !note) return { ok:false, error:'Tell us what practical assistance is needed.' };
  const general = { assistanceRequested:requested, assistanceNote:requested ? note : '', walkingAid:requested && flag(body.walkingAid), wheelchairCarriage:requested && flag(body.wheelchairCarriage) };
  if (!airportCollection && !returnAirportCollection) return { ok: true, fields: general };
  if (str(body.waitingPolicyVersion) !== CURRENT_WAITING_VERSION) return { ok: false, error: "The collection terms have changed. Reload the booking form and review the current waiting policy." };
  const outbound = collectionLeg(body, "", airportCollection, now, {
    locationFallback: hints.outboundPlace,
    knownDate: hints.outboundDate,
  });
  if (!outbound.ok) return outbound;
  const returning = collectionLeg(body, "return", returnAirportCollection, now, {
    deferFixedAck: hints.returnClockSet === false,
    locationFallback: hints.returnPlace,
    knownDate: hints.returnDate,
  });
  if (!returning.ok) return returning;
  return {
    ok: true,
    fields: {
      ...general,
      waitingPolicyVersion: CURRENT_WAITING_VERSION,
      ...outbound.fields,
      ...returning.fields,
    },
  };
}

export function normaliseGuestEmail(value: string): string {
  const email = value.trim().toLowerCase();
  return EMAIL_PATTERN.test(email) ? email : "";
}

/** Accept mobiles, landlines and international numbers. Empty is allowed. */
export function normaliseGuestPhone(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const compact = trimmed.replace(/[\s().-]/g, "");
  if (!PHONE_PATTERN.test(compact)) return null;
  return compact;
}

export function hashGuestKey(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function clientIpHash(forwardedFor: unknown): string {
  const first = str(forwardedFor).split(",")[0].trim() || "unknown";
  return hashGuestKey(first).slice(0, 40);
}

export function newGuestClaimToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashGuestKey(token) };
}

export function guestBookingNumber(now: number): string {
  return `SP${now.toString(36).toUpperCase()}${randomBytes(4).toString("hex").toUpperCase()}`;
}

export function nextGuestRate(
  current: RateRow | null,
  now: number,
  limit = GUEST_RATE_LIMIT,
  windowMs = GUEST_RATE_WINDOW_MS
): { allowed: boolean; next: RateRow } {
  if (!current || now - current.windowStart >= windowMs) {
    return { allowed: true, next: { count: 1, windowStart: now } };
  }
  if (current.count >= limit) return { allowed: false, next: current };
  return { allowed: true, next: { count: current.count + 1, windowStart: current.windowStart } };
}

export function prepareGuestBooking(
  body: Record<string, unknown>,
  options: {
    now: number;
    todayYmd: string;
    bookingNumber: string;
    claimToken?: { token: string; hash: string } | null;
    executiveEnabled?: boolean;
  }
): GuestPrepareResult {
  if (str(body._gotcha)) return { ok: true, spam: true };

  const name = str(body.name).slice(0, 120);
  if (name.length < 2) return { ok: false, error: "Please enter your full name." };

  const email = normaliseGuestEmail(str(body.email));
  if (str(body.email) && !email) {
    return { ok: false, error: "Enter a valid email address, or leave it blank if you have given a phone number." };
  }
  const phone = normaliseGuestPhone(str(body.phone));
  if (phone === null) {
    return { ok: false, error: "Enter a phone number we can call, including the area code. Mobile numbers and landlines are both fine." };
  }
  if (!email && !phone) return { ok: false, error: CONTACT_REQUIRED_MESSAGE };

  const pickup = str(body.pickup).slice(0, 240);
  const destination = str(body.destination).slice(0, 240);
  const stops = readStops(body, "stops", pickup, destination);
  const stopError = validateStops(stops);
  if (stopError) return { ok: false, error: stopError };
  const ends = applyStopEnds(stops);
  if (ends.pickup.length < 3 || ends.destination.length < 3) {
    return { ok: false, error: "Enter a pickup address and a destination." };
  }

  const direct = splitDateTime(str(body.dateTime));
  const date = str(body.date) || direct.date;
  const time = str(body.time) || direct.time;
  if (!isYmd(date) || !isHm(time)) return { ok: false, error: "Enter the date and pickup time." };
  if (date < options.todayYmd) return { ok: false, error: "Choose a travel date that is today or later." };
  const dateTime = `${date}T${time}`;

  const vehicleType = str(body.vehicleType);
  const bookingTypeEarly = str(body.bookingType) === "return" ? "return" : "one_way";
  const counts = readJourneyCounts({
    vehicleType: vehicleType === "8_seater" || vehicleType === "executive" ? vehicleType : "standard",
    bookingType: bookingTypeEarly,
    passengers: body.passengers,
    luggage: body.luggage,
    returnPassengers: body.returnPassengers,
    returnLuggage: body.returnLuggage,
    reuseOutboundCounts: body.reuseOutboundCounts,
  });
  if (vehicleType === "standard" || vehicleType === "8_seater" || vehicleType === "executive") {
    if (!counts.ok) return { ok: false, error: counts.error };
  }
  const passengers = counts.ok ? Number(counts.fields.passengers) : 0;
  let executiveFields: Record<string, unknown> = {};
  if (vehicleType === "executive") {
    const decision = assessExecutiveBooking({
      enabled: options.executiveEnabled,
      passengers,
      bookingType: str(body.bookingType),
      journeyType: str(body.journeyType),
      pickup: ends.pickup,
      destination: ends.destination,
      stops,
      returnPickup: str(body.returnPickupLocation),
      returnDestination: str(body.returnDestination),
      returnStops: str(body.bookingType) === "return" ? readStops(body, "returnStops", str(body.returnPickupLocation), str(body.returnDestination)) : [],
    });
    if (!decision.ok) return { ok: false, error: decision.error };
    executiveFields = decision.fields;
  } else if (vehicleType !== "standard" && vehicleType !== "8_seater") {
    return { ok: false, error: "Please choose a Standard Car or an 8 Seater." };
  }

  const bookingType = bookingTypeEarly;
  const returnStops = bookingType === "return" ? readStops(body, "returnStops", str(body.returnPickupLocation), str(body.returnDestination)) : [];
  const returnEnds = applyStopEnds(returnStops);
  const returnPickupLocation = returnEnds.pickup.slice(0, 240);
  const returnDestination = returnEnds.destination.slice(0, 240);
  const returnNoticeNote = str(body.returnNoticeNote).slice(0, 400);
  if (bookingType === "return") {
    const returnStopError = validateStops(returnStops);
    if (returnStopError) return { ok: false, error: `Return: ${returnStopError}` };
  }
  const resolvedReturn = resolveQuoteReturn(body, dateTime);
  if (!resolvedReturn.ok) return resolvedReturn;
  const { openReturn, returnDate, returnWhen, returnLandingTime, returnTimeToBeConfirmed } = resolvedReturn.value;

  const terms = onlineTermsAcceptance({
    termsAccepted: body.termsAccepted === true || body.termsAccepted === "yes",
    termsVersion: str(body.termsVersion),
    channel: "website",
  });
  if (!terms.ok) return { ok: false, error: terms.error };

  const airportCollection = flag(body.airportCollection);
  const returnAirportCollection = bookingType === "return" && flag(body.returnAirportCollection);
  const collection = collectionTerms(body, airportCollection, returnAirportCollection, options.now, {
    outboundDate: date,
    returnDate,
    outboundPlace: ends.pickup,
    returnPlace: returnPickupLocation,
    returnClockSet: Boolean(returnWhen),
  });
  if (!collection.ok) return collection;
  const hire = cotswoldsRequest(body, dateTime, vehicleType, options.now);
  if (!hire.ok) return hire;
  const paymentChoice = normaliseCustomerPaymentMethod(body.paymentMethod);
  if (!paymentChoice.ok) return { ok: false, error: paymentChoice.error };
  const paymentMethod = paymentChoice.method;
  const details = (str(body.specialRequirements) || str(body.notes) || str(body.message)).slice(0, 2000);
  const websiteEnquiryRef = /^ST-[A-Z0-9]{6}$/.test(str(body.websiteEnquiryRef)) ? str(body.websiteEnquiryRef) : "";
  const rawLandingPath = str(body.websiteLandingPath);
  const websiteLandingPath = rawLandingPath.startsWith("/") ? rawLandingPath.slice(0, 200) : "";
  const websitePageUrl = str(body.websitePageUrl).startsWith("https://www.spires-taxis.com/")
    ? str(body.websitePageUrl).slice(0, 500)
    : "";
  const heardCode = str(body.heardAbout);
  const heardAbout = HEARD_ABOUT_LABELS[heardCode] ? heardCode : "";
  const heardAboutDetail = heardAbout === "other" ? str(body.heardAboutDetail).replace(/\s+/g, " ").slice(0, 80) : "";
  const contactBy: GuestContactBy = email && phone ? "both" : email ? "email" : "phone";
  const submissionId = SUBMISSION_PATTERN.test(str(body.submissionId)) ? str(body.submissionId) : "";
  const claim = email
    ? {
        token: options.claimToken?.token || "",
        hash: options.claimToken?.hash || "",
        email,
      }
    : null;

  const pickupPlace = placeRecord(parsePlace(body.pickupPlace) || ends.pickupPlace, ends.pickup);
  const destinationPlace = placeRecord(parsePlace(body.destinationPlace) || ends.destinationPlace, ends.destination);
  const record: Record<string, unknown> = {
    source: "website",
    marketingAttribution: readAttribution(body.marketingAttribution, options.now),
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
    extraStops: hasExtraStops(stops) || hasExtraStops(returnStops),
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
    openReturnNotice: openReturn ? OPEN_RETURN_NOTICE : "",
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
    ...customerRav4Request({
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
        ? requestedRav4Upgrade(vehicleType, bookingType, ends.pickup, ends.destination)
        : null;
      return rav4 ? { rav4Upgrade: rav4 } : {};
    })(),
    ...executiveFields,
    ...(() => {
      const soho = sohoFarmhouseFare({
        pickup: ends.pickup,
        destination: ends.destination,
        vehicleType,
        bookingType,
        stops,
      });
      if (soho && soho.amount != null) return { sohoSuggestedFarePounds: soho.amount, sohoFareKind: soho.kind };
      const estelle = estelleManorFare({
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

export async function commitGuestBooking(
  db: GuestDb,
  prepared: PreparedGuest,
  meta: { now: number; ipHash: string; bookingId: string }
): Promise<GuestCommitResult> {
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
      error: GUEST_RATE_MESSAGE,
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
          expiresAt: meta.now + GUEST_CLAIM_TTL_MS,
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

export function decideGuestClaim(input: {
  claim: { bookingId: string; email: string; used: boolean; expiresAt: number } | null;
  accountEmail: string;
  now: number;
}): { ok: true; bookingId: string } | { ok: false; error: string } {
  if (!input.claim || !input.claim.bookingId) return { ok: false, error: "This link is not valid." };
  if (input.claim.used) return { ok: false, error: "This request is already linked to an account." };
  if (input.claim.expiresAt <= input.now) {
    return { ok: false, error: `This link has expired. Your request is still saved. Call us on ${OFFICE_PHONE} if you need help.` };
  }
  const accountEmail = normaliseGuestEmail(input.accountEmail);
  if (!accountEmail) return { ok: false, error: "An email address is required before this request can be added to an account." };
  if (accountEmail !== normaliseGuestEmail(input.claim.email)) {
    return { ok: false, error: "Sign in with the email address on this request." };
  }
  return { ok: true, bookingId: input.claim.bookingId };
}

/** Fields written when a verified claim succeeds. One booking only. */
export function guestClaimPatch(uid: string): { uid: string; accountLinked: true } {
  return { uid, accountLinked: true };
}
