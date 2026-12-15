import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import * as functions from "firebase-functions/v1";
import { isQuoteAdmin } from "../quotes/quoteWorkflow";
import { canCountEntry, canUndoManualResponse, manualResponsePatch, nextCounter, otherEnquiryCount, queueClosed } from "./enquiryQueue";

const db = () => admin.firestore();
const counterRef = () => db().collection("stats").doc("enquiryQueue");

function requireAdmin(context: functions.https.CallableContext): string {
  if (!context.auth) throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  const email = String(context.auth.token.email || "");
  if (!isQuoteAdmin(email)) throw new functions.https.HttpsError("permission-denied", "Admin access required.");
  return email.trim().toLowerCase();
}

function counterWrite(tx: FirebaseFirestore.Transaction, current: number, delta: 1 | -1): void {
  tx.set(counterRef(), { count: nextCounter(current, delta) }, { merge: true });
}

export async function enterEnquiryQueue(bookingId: string): Promise<void> {
  await db().runTransaction(async (tx) => {
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await tx.get(ref);
    const counter = await tx.get(counterRef());
    const data = snap.data() || {};
    if (!canCountEntry(data)) return;
    const current = Number(counter.data()?.count);
    tx.set(ref, { queueCounted: true }, { merge: true });
    counterWrite(tx, current, 1);
  });
}

export async function leaveEnquiryQueue(
  bookingId: string,
  patch: Record<string, unknown>
): Promise<boolean> {
  return db().runTransaction(async (tx) => {
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await tx.get(ref);
    const counter = await tx.get(counterRef());
    if (!snap.exists || snap.data()?.awaitingStaffResponse !== true) return false;
    tx.set(ref, { awaitingStaffResponse: false, queueCounted: false, ...patch }, { merge: true });
    counterWrite(tx, Number(counter.data()?.count), -1);
    return true;
  });
}

export async function leaveEnquiryQueueIfClosed(bookingId: string, data: FirebaseFirestore.DocumentData): Promise<void> {
  if (data.awaitingStaffResponse !== true || !queueClosed(data)) return;
  await leaveEnquiryQueue(bookingId, { staffResponseMethod: "status", queueLeftReason: bookingStatusSafe(data) });
}

function bookingStatusSafe(data: FirebaseFirestore.DocumentData): string {
  return String(data.status || data.adminStatus || "");
}

/** Puts a quote back in the queue when delivery fails before any successful send. */
export async function restoreQuoteQueue(bookingId: string): Promise<void> {
  await db().runTransaction(async (tx) => {
    const ref = db().collection("bookings").doc(bookingId);
    const snap = await tx.get(ref);
    const counter = await tx.get(counterRef());
    const data = snap.data() || {};
    if (!snap.exists || data.awaitingStaffResponse === true) return;
    if (data.staffResponseMethod !== "quote" || data.quoteEmailSentAt || queueClosed(data)) return;
    tx.set(ref, {
      awaitingStaffResponse: true,
      queueCounted: true,
      staffRespondedAt: FieldValue.delete(),
      staffRespondedBy: FieldValue.delete(),
      staffResponseMethod: FieldValue.delete(),
    }, { merge: true });
    counterWrite(tx, Number(counter.data()?.count), 1);
  });
}

export async function otherEnquiryCountFor(bookingId: string): Promise<number | null> {
  try {
    const snap = await counterRef().get();
    const total = snap.exists ? Number(snap.data()?.count) : Number.NaN;
    const booking = bookingId ? await db().collection("bookings").doc(bookingId).get() : null;
    const row = booking?.data() || {};
    const own = Boolean(booking?.exists && row.awaitingStaffResponse === true && row.queueCounted === true);
    return otherEnquiryCount(total, own);
  } catch (err) {
    functions.logger.error("enquiry queue count failed", err);
    return null;
  }
}

export const markEnquiryResponded = functions.https.onCall(async (data, context) => {
  const actor = requireAdmin(context);
  const bookingId = String((data as { bookingId?: string })?.bookingId || "").trim();
  if (!bookingId || bookingId.includes("/")) {
    throw new functions.https.HttpsError("invalid-argument", "A booking is required.");
  }
  const undo = (data as { undo?: boolean })?.undo === true;
  const ref = db().collection("bookings").doc(bookingId);
  const changed = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const counter = await tx.get(counterRef());
    if (!snap.exists) throw new functions.https.HttpsError("not-found", "Booking not found.");
    const row = snap.data() || {};
    const current = Number(counter.data()?.count);
    if (undo) {
      if (!canUndoManualResponse(row)) {
        throw new functions.https.HttpsError("failed-precondition", "This response mark cannot be undone.");
      }
      tx.set(ref, {
        awaitingStaffResponse: true,
        queueCounted: true,
        staffRespondedAt: FieldValue.delete(),
        staffRespondedBy: FieldValue.delete(),
        staffResponseMethod: FieldValue.delete(),
      }, { merge: true });
      counterWrite(tx, current, 1);
      return true;
    }
    if (row.awaitingStaffResponse !== true) return false;
    const method = String((data as { method?: string })?.method || "other");
    tx.set(ref, {
      ...manualResponsePatch(actor, method),
      staffRespondedAt: FieldValue.serverTimestamp(),
      queueCounted: false,
    }, { merge: true });
    counterWrite(tx, current, -1);
    return true;
  });
  return { ok: true, changed, statusUnchanged: true };
});

/** Optional repair. It counts saved enquiries that missed their counter update. It does not flag older bookings or replace the counter. */
export const reconcileEnquiryQueue = functions.https.onCall(async (data, context) => {
  requireAdmin(context);
  const apply = (data as { apply?: boolean })?.apply === true;
  const counted = await db().collection("bookings").where("awaitingStaffResponse", "==", true).count().get();
  const eligible = counted.data().count;
  const counterSnap = await counterRef().get();
  const raw = counterSnap.exists ? Number(counterSnap.data()?.count) : Number.NaN;
  const pending = await db().collection("bookings").where("status", "==", "pending").select("source", "guestRequest", "awaitingStaffResponse", "syntheticMeasurementTest").limit(400).get();
  let historicalUnanswered = 0;
  pending.docs.forEach((row) => {
    const item = row.data();
    if (item.awaitingStaffResponse === true || item.syntheticMeasurementTest === true) return;
    if (item.source === "website" || item.source === "customer_app" || item.guestRequest === true) historicalUnanswered += 1;
  });
  let repaired = 0;
  if (apply) {
    const flagged = await db().collection("bookings").where("awaitingStaffResponse", "==", true).select("queueCounted").limit(400).get();
    for (const row of flagged.docs) {
      if (row.data().queueCounted === true) continue;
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
