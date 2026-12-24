import { createHash } from "crypto";
import { collectionMode } from "./bookings/collectionMode";
import { londonWallTimeToUtcMs, londonYmd, parseJourneyInstant } from "./londonTime";

export const FAMILY_PUSH_SENT = "familyPushSent";
export const FAMILY_PUSH_URL = "/office-jobs";
const DUE_FROM_MS = 45 * 60 * 1000;
const DUE_UNTIL_MS = 75 * 60 * 1000;
const ACTIVE = new Set(["pending", "confirmed", "allocated"]);

export type FamilyPushNotice = {
  title: string;
  body: string;
  tag: string;
  url: "/office-jobs";
  dedupeId: string;
};

export type FamilyPushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

type Row = Record<string, unknown> | null | undefined;

function text(value: unknown): string {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function millis(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "object" && value !== null && "toDate" in value && typeof (value as { toDate: () => Date }).toDate === "function") {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime()) ? null : date.getTime();
  }
  const date = new Date(value as string | number | Date);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  return value.slice(0, max - 1).trimEnd() + "…";
}

function londonWhen(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

function ignored(bookingId: string, data: Row): boolean {
  if (!data) return true;
  if (data.brand === "spires_international") return true;
  if (bookingId.startsWith("synthetic-measurement-")) return true;
  return text(data.bookingNumber).toUpperCase().startsWith("TEST");
}

function cancelled(data: Row): boolean {
  return text(data?.status) === "cancelled" || text(data?.customerStatus) === "cancelled";
}

function completed(data: Row): boolean {
  return text(data?.status) === "completed" || text(data?.adminStatus) === "completed";
}

function pickupMs(data: Row): number | null {
  const timed = parseJourneyInstant(data?.pickupTime) || parseJourneyInstant(data?.dateTime);
  return timed ? timed.getTime() : null;
}

function returnMs(data: Row): number | null {
  const timed = parseJourneyInstant(data?.returnPickupTime) || parseJourneyInstant(data?.returnDateTime);
  return timed ? timed.getTime() : null;
}

function clock(value: unknown): string {
  const raw = text(value);
  return /^\d{2}:\d{2}$/.test(raw) ? raw : "";
}

function scheduledArrivalMs(data: Row, leg: "outbound" | "return"): number | null {
  const day = text(leg === "return" ? (data?.returnArrivalDate || data?.returnDate) : data?.arrivalDate);
  const landing = clock(leg === "return" ? data?.returnLandingTime : data?.landingTime);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !landing) return null;
  return londonWallTimeToUtcMs(`${day}T${landing}`);
}

function flightMonitored(data: Row, leg: "outbound" | "return"): boolean {
  return collectionMode(data || {}, leg) === "flight_monitored";
}

function verifiedLanding(data: Row, leg: "outbound" | "return"): boolean {
  const status = text(leg === "return" ? data?.returnLandingStatus : data?.landingStatus);
  const at = leg === "return" ? data?.returnVerifiedLandingAt : data?.verifiedLandingAt;
  return status === "actual" && Boolean(at);
}

function collectionUnderway(data: Row, leg: "outbound" | "return"): boolean {
  return Boolean(
    data?.[leg + "PassengerReadyAt"]
    || data?.[leg + "PassengerOnboardAt"]
    || data?.[leg + "CompletedAt"]
    || text(data?.[leg + "Status"]) === "completed"
    || text(data?.[leg + "Status"]) === "cancelled"
  );
}

function flexibleDay(data: Row, leg: "outbound" | "return"): string {
  if (flightMonitored(data, leg) || collectionUnderway(data, leg)) return "";
  if (leg === "return") {
    if (returnMs(data) != null) return "";
    const flexible = data?.openReturn === true || data?.returnTimeToBeConfirmed === true;
    return flexible ? text(data?.returnDate || data?.returnArrivalDate) : "";
  }
  if (pickupMs(data) != null && data?.pickupTimeToBeConfirmed !== true) return "";
  return data?.pickupTimeToBeConfirmed === true ? text(data?.arrivalDate) || londonYmd(pickupMs(data) || Date.now()) : "";
}

function route(from: unknown, to: unknown): string {
  const left = clip(text(from), 60);
  const right = clip(text(to), 60);
  if (left && right) return `${left} to ${right}`;
  return left || right;
}

function outboundRoute(data: Row): string {
  return route(data?.pickupLocation || data?.pickup, data?.destination);
}

function returnRoute(data: Row): string {
  return route(data?.returnPickupLocation || data?.destination, data?.returnDestination || data?.pickupLocation || data?.pickup);
}

function upcoming(data: Row, now: number): boolean {
  const outbound = pickupMs(data);
  const ret = returnMs(data);
  if (outbound == null && ret == null) return true;
  return (outbound != null && outbound > now - 2 * 60 * 1000) || (ret != null && ret > now - 2 * 60 * 1000);
}

function notice(input: {
  bookingId: string;
  bookingNumber: string;
  title: string;
  detail: string;
  whenMs: number | null;
  routeText: string;
  tag: string;
  dedupe: string;
}): FamilyPushNotice {
  const when = input.whenMs == null ? "" : londonWhen(input.whenMs);
  const parts = [input.detail, input.bookingNumber, when, input.routeText].map((part) => part.trim()).filter(Boolean);
  return {
    title: input.title,
    body: clip(parts.join(". "), 180),
    tag: clip(input.tag, 64),
    url: FAMILY_PUSH_URL,
    dedupeId: createHash("sha256").update(input.dedupe).digest("hex").slice(0, 40),
  };
}

export function familyPushSubscription(input: unknown): FamilyPushSubscription | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const endpoint = text(row.endpoint);
  const keys = row.keys && typeof row.keys === "object" ? row.keys as Record<string, unknown> : {};
  const p256dh = text(keys.p256dh);
  const auth = text(keys.auth);
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) return null;
  if (!/^[A-Za-z0-9_=-]{16,200}$/.test(p256dh) || !/^[A-Za-z0-9_=-]{10,200}$/.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

export function familyPushGone(statusCode: number | undefined): boolean {
  return statusCode === 404 || statusCode === 410;
}

/** One alert for a real booking change. Notes, payments and past jobs stay quiet. */
export function familyJobChangeNotice(before: Row, after: Row, bookingId: string, now: number): FamilyPushNotice | null {
  if (!after || ignored(bookingId, after)) return null;
  const number = text(after.bookingNumber) || "Job";
  const when = pickupMs(after);
  const base = {
    bookingId,
    bookingNumber: number,
    whenMs: when,
    routeText: outboundRoute(after),
    tag: `job-${bookingId}`,
  };
  if (!before) {
    if (cancelled(after) || !upcoming(after, now)) return null;
    return notice({ ...base, title: "New job", detail: "New job", dedupe: `created:${bookingId}:${when || returnMs(after) || "open"}` });
  }
  if (ignored(bookingId, before)) return null;
  if (!cancelled(before) && cancelled(after)) {
    if (!upcoming(before, now) && !upcoming(after, now)) return null;
    return notice({ ...base, title: "Job cancelled", detail: "Job cancelled", dedupe: `cancelled:${bookingId}` });
  }
  if (!upcoming(after, now)) return null;
  const timeChanged = pickupMs(before) !== when || returnMs(before) !== returnMs(after);
  const driverChanged = text(before.driverId) !== text(after.driverId) || text(before.returnDriverId) !== text(after.returnDriverId);
  const confirmed = !ACTIVE.has(text(before.status)) && ACTIVE.has(text(after.status));
  if (!timeChanged && !driverChanged && !confirmed) return null;
  const detail = timeChanged ? "Job time changed" : driverChanged ? "Driver changed" : "Job confirmed";
  const title = timeChanged ? "Job changed" : driverChanged ? "Driver changed" : "Job confirmed";
  return notice({
    ...base,
    title,
    detail,
    dedupe: `changed:${bookingId}:${when || ""}:${returnMs(after) || ""}:${text(after.driverId)}:${text(after.returnDriverId)}:${text(after.status)}`,
  });
}

function dueLeg(input: {
  bookingId: string;
  bookingNumber: string;
  leg: "outbound" | "return";
  at: number | null;
  routeText: string;
  now: number;
  kind?: "pickup" | "arrival" | "flexible";
}): FamilyPushNotice | null {
  if (input.at == null) return null;
  const kind = input.kind || "pickup";
  if (kind !== "flexible") {
    const until = input.at - input.now;
    if (until < DUE_FROM_MS || until > DUE_UNTIL_MS) return null;
  }
  const title = kind === "arrival"
    ? (input.leg === "return" ? "Return scheduled arrival in the next hour" : "Scheduled arrival in the next hour")
    : kind === "flexible"
      ? "Collection time still to be confirmed"
      : (input.leg === "return" ? "Return in the next hour" : "Pickup in the next hour");
  const detail = kind === "arrival" ? "Scheduled arrival, not a verified landing" : title;
  return notice({
    bookingId: input.bookingId,
    bookingNumber: input.bookingNumber,
    title,
    detail,
    whenMs: input.at,
    routeText: input.routeText,
    tag: `due-${input.bookingId}-${input.leg}`,
    dedupe: `due:${kind}:${input.bookingId}:${input.leg}:${kind === "flexible" ? londonYmd(input.now) : input.at}`,
  });
}

function flexibleNotice(data: Row, bookingId: string, leg: "outbound" | "return", now: number): FamilyPushNotice | null {
  const day = flexibleDay(data, leg);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day !== londonYmd(now)) return null;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(new Date(now)));
  if (hour !== 8) return null;
  return dueLeg({
    bookingId,
    bookingNumber: text(data?.bookingNumber) || "Job",
    leg,
    at: now,
    routeText: leg === "return" ? returnRoute(data) : outboundRoute(data),
    now,
    kind: "flexible",
  });
}

/** Alerts for journeys about an hour away. A completed or cancelled job is left out. */
export function familyJobDueNotices(data: Row, bookingId: string, now: number): FamilyPushNotice[] {
  if (!data || ignored(bookingId, data) || cancelled(data) || completed(data)) return [];
  if (!ACTIVE.has(text(data.status))) return [];
  const number = text(data.bookingNumber) || "Job";
  const notices: Array<FamilyPushNotice | null> = [];
  if (!collectionUnderway(data, "outbound")) {
    const outboundPickup = data?.pickupTimeToBeConfirmed === true ? null : pickupMs(data);
    if (outboundPickup != null) {
      notices.push(dueLeg({ bookingId, bookingNumber: number, leg: "outbound", at: outboundPickup, routeText: outboundRoute(data), now }));
    } else if (flightMonitored(data, "outbound")) {
      if (!verifiedLanding(data, "outbound")) {
        notices.push(dueLeg({ bookingId, bookingNumber: number, leg: "outbound", at: scheduledArrivalMs(data, "outbound"), routeText: outboundRoute(data), now, kind: "arrival" }));
      }
    } else {
      notices.push(flexibleNotice(data, bookingId, "outbound", now));
    }
  }
  if (text(data.returnStatus) !== "completed" && text(data.returnStatus) !== "cancelled" && !collectionUnderway(data, "return")) {
    const ret = returnMs(data);
    if (ret != null) {
      notices.push(dueLeg({ bookingId, bookingNumber: number, leg: "return", at: ret, routeText: returnRoute(data), now }));
    } else if (flightMonitored(data, "return")) {
      if (!verifiedLanding(data, "return")) {
        notices.push(dueLeg({ bookingId, bookingNumber: number, leg: "return", at: scheduledArrivalMs(data, "return"), routeText: returnRoute(data), now, kind: "arrival" }));
      }
    } else if (text(data.returnDate) || text(data.returnArrivalDate) || data?.returnTrip === true || data?.bookingType === "return") {
      notices.push(flexibleNotice(data, bookingId, "return", now));
    }
  }
  return notices.filter((row): row is FamilyPushNotice => Boolean(row));
}
