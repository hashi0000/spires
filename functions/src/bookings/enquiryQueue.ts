/** Enquiries awaiting a first staff response. An acknowledgement is not a response. */

export const QUEUE_CLOSED_STATUSES = [
  "confirmed",
  "allocated",
  "completed",
  "cancelled",
  "declined",
  "archived",
  "no_show",
] as const;

const CUSTOMER_SOURCES = new Set(["website", "customer_app"]);
const MANUAL_METHODS = new Set(["whatsapp", "telephone", "email", "other"]);

export function bookingStatus(data: { status?: unknown; adminStatus?: unknown; customerStatus?: unknown }): string {
  return String(data.status || data.adminStatus || data.customerStatus || "").toLowerCase();
}

export function queueClosed(data: {
  status?: unknown;
  adminStatus?: unknown;
  customerStatus?: unknown;
  archived?: unknown;
  duplicate?: unknown;
  syntheticMeasurementTest?: unknown;
  source?: unknown;
}): boolean {
  if (QUEUE_CLOSED_STATUSES.includes(bookingStatus(data) as (typeof QUEUE_CLOSED_STATUSES)[number])) return true;
  if (data.archived === true) return true;
  if (data.duplicate === true) return true;
  if (data.syntheticMeasurementTest === true) return true;
  const source = String(data.source || "");
  if (source === "admin" || source === "internal" || source === "family" || source === "test") return true;
  return false;
}

/** New guest and portal requests only. Legacy rows without this flag stay out of the count. */
export function shouldEnterQueue(record: { source?: unknown; syntheticMeasurementTest?: unknown; duplicate?: unknown; status?: unknown }): boolean {
  if (!CUSTOMER_SOURCES.has(String(record.source || ""))) return false;
  return !queueClosed(record);
}

export function queueEntryFields(): { awaitingStaffResponse: true } {
  return { awaitingStaffResponse: true };
}

export function responseClearsQueue(kind: "acknowledgement" | "quote_queued" | "quote_sent" | "quote_failed" | "quote_skipped" | "viewed"): boolean {
  return kind === "quote_sent";
}

export function nextCounter(current: number, delta: 1 | -1): number {
  const safe = Number.isFinite(current) && current > 0 ? current : 0;
  return delta === 1 ? safe + 1 : Math.max(0, safe - 1);
}

export function canCountEntry(data: {
  awaitingStaffResponse?: unknown;
  queueCounted?: unknown;
  status?: unknown;
  archived?: unknown;
  duplicate?: unknown;
  syntheticMeasurementTest?: unknown;
  source?: unknown;
}): boolean {
  return data.awaitingStaffResponse === true && data.queueCounted !== true && !queueClosed(data);
}

export function otherEnquiryCount(total: number, ownIncluded: boolean): number | null {
  if (!Number.isFinite(total) || total < 0) return null;
  const other = total - (ownIncluded ? 1 : 0);
  if (other < 0) return null;
  return other;
}

export function queueCopy(other: number): { title: string; line: string; note: string } {
  const title = "Your request is in our queue";
  if (other === 0) {
    return {
      title,
      line: "Your request is currently the only enquiry awaiting review.",
      note: "We personally review every enquiry and prioritise journeys approaching their travel date.",
    };
  }
  if (other === 1) {
    return {
      title,
      line: "There is currently 1 other enquiry awaiting a response.",
      note: "We personally review every enquiry and prioritise journeys approaching their travel date.",
    };
  }
  if (other < 10) {
    return {
      title,
      line: `There are currently ${other} other enquiries awaiting a response.`,
      note: "We personally review every enquiry and prioritise journeys approaching their travel date.",
    };
  }
  return {
    title,
    line: `We're currently working through ${other} other enquiries. Thank you for your patience.`,
    note: "",
  };
}

export function manualResponsePatch(actor: string, method: string): { awaitingStaffResponse: false; staffRespondedBy: string; staffResponseMethod: string } {
  const chosen = MANUAL_METHODS.has(method) ? method : "other";
  return { awaitingStaffResponse: false, staffRespondedBy: actor, staffResponseMethod: chosen };
}

export function canUndoManualResponse(data: { awaitingStaffResponse?: unknown; staffResponseMethod?: unknown; status?: unknown; archived?: unknown }): boolean {
  if (data.awaitingStaffResponse === true) return false;
  if (queueClosed(data)) return false;
  return MANUAL_METHODS.has(String(data.staffResponseMethod || ""));
}

/** In-memory counter used to prove retries and concurrent enters cannot double-count. */
export function applyQueueCounter(
  count: number,
  event: "enter" | "leave" | "restore" | "retry-leave" | "retry-enter",
  inQueue: boolean
): { count: number; inQueue: boolean } {
  if (event === "enter" || event === "retry-enter") {
    if (inQueue) return { count, inQueue };
    return { count: count + 1, inQueue: true };
  }
  if (event === "leave" || event === "retry-leave") {
    if (!inQueue) return { count, inQueue };
    return { count: Math.max(0, count - 1), inQueue: false };
  }
  if (inQueue) return { count, inQueue };
  return { count: count + 1, inQueue: true };
}
