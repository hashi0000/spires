"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.reconcileEnquiryQueue = exports.markEnquiryResponded = void 0;
exports.enterEnquiryQueue = enterEnquiryQueue;
exports.leaveEnquiryQueue = leaveEnquiryQueue;
exports.leaveEnquiryQueueIfClosed = leaveEnquiryQueueIfClosed;
exports.restoreQuoteQueue = restoreQuoteQueue;
exports.otherEnquiryCountFor = otherEnquiryCountFor;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const functions = __importStar(require("firebase-functions/v1"));
const quoteWorkflow_1 = require("../quotes/quoteWorkflow");
const enquiryQueue_1 = require("./enquiryQueue");
const db = () => admin.firestore();
const counterRef = () => db().collection("stats").doc("enquiryQueue");
function requireAdmin(context) {
    if (!context.auth)
        throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
    const email = String(context.auth.token.email || "");
    if (!(0, quoteWorkflow_1.isQuoteAdmin)(email))
        throw new functions.https.HttpsError("permission-denied", "Admin access required.");
    return email.trim().toLowerCase();
}
function counterWrite(tx, current, delta) {
    tx.set(counterRef(), { count: (0, enquiryQueue_1.nextCounter)(current, delta) }, { merge: true });
}
async function enterEnquiryQueue(bookingId) {
    await db().runTransaction(async (tx) => {
        const ref = db().collection("bookings").doc(bookingId);
        const snap = await tx.get(ref);
        const counter = await tx.get(counterRef());
        const data = snap.data() || {};
        if (!(0, enquiryQueue_1.canCountEntry)(data))
            return;
        const current = Number(counter.data()?.count);
        tx.set(ref, { queueCounted: true }, { merge: true });
        counterWrite(tx, current, 1);
    });
}
async function leaveEnquiryQueue(bookingId, patch) {
    return db().runTransaction(async (tx) => {
        const ref = db().collection("bookings").doc(bookingId);
        const snap = await tx.get(ref);
        const counter = await tx.get(counterRef());
        if (!snap.exists || snap.data()?.awaitingStaffResponse !== true)
            return false;
        tx.set(ref, { awaitingStaffResponse: false, queueCounted: false, ...patch }, { merge: true });
        counterWrite(tx, Number(counter.data()?.count), -1);
        return true;
    });
}
async function leaveEnquiryQueueIfClosed(bookingId, data) {
    if (data.awaitingStaffResponse !== true || !(0, enquiryQueue_1.queueClosed)(data))
        return;
    await leaveEnquiryQueue(bookingId, { staffResponseMethod: "status", queueLeftReason: bookingStatusSafe(data) });
}
function bookingStatusSafe(data) {
    return String(data.status || data.adminStatus || "");
}
/** Puts a quote back in the queue when delivery fails before any successful send. */
async function restoreQuoteQueue(bookingId) {
    await db().runTransaction(async (tx) => {
        const ref = db().collection("bookings").doc(bookingId);
        const snap = await tx.get(ref);
        const counter = await tx.get(counterRef());
        const data = snap.data() || {};
        if (!snap.exists || data.awaitingStaffResponse === true)
            return;
        if (data.staffResponseMethod !== "quote" || data.quoteEmailSentAt || (0, enquiryQueue_1.queueClosed)(data))
            return;
        tx.set(ref, {
            awaitingStaffResponse: true,
            queueCounted: true,
            staffRespondedAt: firestore_1.FieldValue.delete(),
            staffRespondedBy: firestore_1.FieldValue.delete(),
            staffResponseMethod: firestore_1.FieldValue.delete(),
        }, { merge: true });
        counterWrite(tx, Number(counter.data()?.count), 1);
    });
}
async function otherEnquiryCountFor(bookingId) {
    try {
        const snap = await counterRef().get();
        const total = snap.exists ? Number(snap.data()?.count) : Number.NaN;
        const booking = bookingId ? await db().collection("bookings").doc(bookingId).get() : null;
        const row = booking?.data() || {};
        const own = Boolean(booking?.exists && row.awaitingStaffResponse === true && row.queueCounted === true);
        return (0, enquiryQueue_1.otherEnquiryCount)(total, own);
    }
    catch (err) {
        functions.logger.error("enquiry queue count failed", err);
        return null;
    }
}
exports.markEnquiryResponded = functions.https.onCall(async (data, context) => {
    const actor = requireAdmin(context);
    const bookingId = String(data?.bookingId || "").trim();
    if (!bookingId || bookingId.includes("/")) {
        throw new functions.https.HttpsError("invalid-argument", "A booking is required.");
    }
    const undo = data?.undo === true;
    const ref = db().collection("bookings").doc(bookingId);
    const changed = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const counter = await tx.get(counterRef());
        if (!snap.exists)
            throw new functions.https.HttpsError("not-found", "Booking not found.");
        const row = snap.data() || {};
        const current = Number(counter.data()?.count);
        if (undo) {
            if (!(0, enquiryQueue_1.canUndoManualResponse)(row)) {
                throw new functions.https.HttpsError("failed-precondition", "This response mark cannot be undone.");
            }
            tx.set(ref, {
                awaitingStaffResponse: true,
                queueCounted: true,
                staffRespondedAt: firestore_1.FieldValue.delete(),
                staffRespondedBy: firestore_1.FieldValue.delete(),
                staffResponseMethod: firestore_1.FieldValue.delete(),
            }, { merge: true });
            counterWrite(tx, current, 1);
            return true;
        }
        if (row.awaitingStaffResponse !== true)
            return false;
        const method = String(data?.method || "other");
        tx.set(ref, {
            ...(0, enquiryQueue_1.manualResponsePatch)(actor, method),
            staffRespondedAt: firestore_1.FieldValue.serverTimestamp(),
            queueCounted: false,
        }, { merge: true });
        counterWrite(tx, current, -1);
        return true;
    });
    return { ok: true, changed, statusUnchanged: true };
});
/** Optional repair. It counts saved enquiries that missed their counter update. It does not flag older bookings or replace the counter. */
exports.reconcileEnquiryQueue = functions.https.onCall(async (data, context) => {
    requireAdmin(context);
    const apply = data?.apply === true;
    const counted = await db().collection("bookings").where("awaitingStaffResponse", "==", true).count().get();
    const eligible = counted.data().count;
    const counterSnap = await counterRef().get();
    const raw = counterSnap.exists ? Number(counterSnap.data()?.count) : Number.NaN;
    const pending = await db().collection("bookings").where("status", "==", "pending").select("source", "guestRequest", "awaitingStaffResponse", "syntheticMeasurementTest").limit(400).get();
    let historicalUnanswered = 0;
    pending.docs.forEach((row) => {
        const item = row.data();
        if (item.awaitingStaffResponse === true || item.syntheticMeasurementTest === true)
            return;
        if (item.source === "website" || item.source === "customer_app" || item.guestRequest === true)
            historicalUnanswered += 1;
    });
    let repaired = 0;
    if (apply) {
        const flagged = await db().collection("bookings").where("awaitingStaffResponse", "==", true).select("queueCounted").limit(400).get();
        for (const row of flagged.docs) {
            if (row.data().queueCounted === true)
                continue;
            await enterEnquiryQueue(row.id);
            repaired += 1;
        }
    }
    const afterSnap = apply ? await counterRef().get() : counterSnap;
    const after = Number(afterSnap.data()?.count);
    return {
        ok: true,
        eligible,
        counter: Number.isFinite(after) ? after : null,
        previousCounter: Number.isFinite(raw) ? raw : null,
        repaired,
        applied: apply,
        historicalUnansweredNotIncluded: historicalUnanswered,
        historicalScanLimited: pending.size === 400,
    };
});
