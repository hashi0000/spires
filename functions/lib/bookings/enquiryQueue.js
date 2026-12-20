"use strict";
/** Enquiries awaiting a first staff response. An acknowledgement is not a response. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.QUEUE_CLOSED_STATUSES = void 0;
exports.bookingStatus = bookingStatus;
exports.queueClosed = queueClosed;
exports.shouldEnterQueue = shouldEnterQueue;
exports.queueEntryFields = queueEntryFields;
exports.responseClearsQueue = responseClearsQueue;
exports.nextCounter = nextCounter;
exports.canCountEntry = canCountEntry;
exports.otherEnquiryCount = otherEnquiryCount;
exports.queueCopy = queueCopy;
exports.manualResponsePatch = manualResponsePatch;
exports.canUndoManualResponse = canUndoManualResponse;
exports.applyQueueCounter = applyQueueCounter;
exports.QUEUE_CLOSED_STATUSES = [
    "confirmed",
    "allocated",
    "completed",
    "cancelled",
    "declined",
    "archived",
    "no_show",
];
const CUSTOMER_SOURCES = new Set(["website", "customer_app"]);
const MANUAL_METHODS = new Set(["whatsapp", "telephone", "email", "other"]);
function bookingStatus(data) {
    return String(data.status || data.adminStatus || data.customerStatus || "").toLowerCase();
}
function queueClosed(data) {
    if (exports.QUEUE_CLOSED_STATUSES.includes(bookingStatus(data)))
        return true;
    if (data.archived === true)
        return true;
    if (data.duplicate === true)
        return true;
    if (data.syntheticMeasurementTest === true)
        return true;
    const source = String(data.source || "");
    if (source === "admin" || source === "internal" || source === "family" || source === "test")
        return true;
    return false;
}
/** New guest and portal requests only. Legacy rows without this flag stay out of the count. */
function shouldEnterQueue(record) {
    if (!CUSTOMER_SOURCES.has(String(record.source || "")))
        return false;
    return !queueClosed(record);
}
function queueEntryFields() {
    return { awaitingStaffResponse: true };
}
function responseClearsQueue(kind) {
    return kind === "quote_sent";
}
function nextCounter(current, delta) {
    const safe = Number.isFinite(current) && current > 0 ? current : 0;
    return delta === 1 ? safe + 1 : Math.max(0, safe - 1);
}
function canCountEntry(data) {
    return data.awaitingStaffResponse === true && data.queueCounted !== true && !queueClosed(data);
}
function otherEnquiryCount(total, ownIncluded) {
    if (!Number.isFinite(total) || total < 0)
        return null;
    const other = total - (ownIncluded ? 1 : 0);
    if (other < 0)
        return null;
    return other;
}
function queueCopy(other) {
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
function manualResponsePatch(actor, method) {
    const chosen = MANUAL_METHODS.has(method) ? method : "other";
    return { awaitingStaffResponse: false, staffRespondedBy: actor, staffResponseMethod: chosen };
}
function canUndoManualResponse(data) {
    if (data.awaitingStaffResponse === true)
        return false;
    if (queueClosed(data))
        return false;
    return MANUAL_METHODS.has(String(data.staffResponseMethod || ""));
}
/** In-memory counter used to prove retries and concurrent enters cannot double-count. */
function applyQueueCounter(count, event, inQueue) {
    if (event === "enter" || event === "retry-enter") {
        if (inQueue)
            return { count, inQueue };
        return { count: count + 1, inQueue: true };
    }
    if (event === "leave" || event === "retry-leave") {
        if (!inQueue)
            return { count, inQueue };
        return { count: Math.max(0, count - 1), inQueue: false };
    }
    if (inQueue)
        return { count, inQueue };
    return { count: count + 1, inQueue: true };
}
