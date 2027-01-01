import { schoolLines } from './schoolRuns';
import * as admin from "firebase-admin";
import * as functions from "firebase-functions/v1";
import { isQuoteAdmin } from "./quotes/quoteWorkflow";
import { agreedFarePence } from "./paymentAmount";
import { jobPosition, lineKey, payablePence, rowsForLeg, type StaffEarningInput } from "./staffEarnings";

const fail = (code: functions.https.FunctionsErrorCode, message: string): never => {
  throw new functions.https.HttpsError(code, message);
};

const LOCKED = new Set(["approved", "partially_paid", "paid", "reconciled"]);

function requireAdmin(context: functions.https.CallableContext): string {
  const auth = context.auth;
  if (!auth) throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  const email = String(auth.token.email || "").trim().toLowerCase();
  if (!isQuoteAdmin(email)) fail("permission-denied", "Admin access required.");
  return email;
}

function asDate(value: unknown): string {
  if (value && typeof value === "object" && typeof (value as { toDate?: () => Date }).toDate === "function") {
    const date = (value as { toDate: () => Date }).toDate();
    if (!Number.isNaN(date.getTime())) {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    }
  }
  const text = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (!text || Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(parsed);
}

function asRow(value: unknown): StaffEarningInput | null {
  const row = value as StaffEarningInput;
  if (!row || !row.staffId || !row.mode) return null;
  return row;
}

function settlementIdFor(month: string, staffId: string): string {
  return `set-${month}-${staffId}`.replace(/[^\w:-]/g, "").slice(0, 700);
}

/** Approve one person's month. Earnings must already be agreed on each job. Nothing is paid automatically. */
export const finaliseStaffSettlement = functions.https.onCall(async (data, context) => {
  const email = requireAdmin(context);
  const staffId = String(data?.staffId || "").trim();
  const month = String(data?.month || "");
  const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
  if (!staffId || !/^\d{4}-\d{2}$/.test(month) || jobs.length > 200) {
    fail("invalid-argument", "Choose a month and at least one job.");
  }
  const adjustments = (Array.isArray(data?.adjustments) ? data.adjustments : []).slice(0, 40).map((row: { note?: string; amountPence?: number }) => ({
    note: String(row?.note || "").slice(0, 240),
    amountPence: Math.round(Number(row?.amountPence) || 0),
  }));
  const db = admin.firestore();
  const settlementId = settlementIdFor(month, staffId);
  const byBooking = new Map<string, string[]>();
  for (const job of jobs) {
    const bookingId = String(job?.bookingId || "");
    const leg = job?.leg === "return" ? "return" : "outbound";
    if (!bookingId) fail("invalid-argument", "A selected job has no booking.");
    const legs = byBooking.get(bookingId) || [];
    if (!legs.includes(leg)) legs.push(leg);
    byBooking.set(bookingId, legs);
  }

  const keys: string[] = [];
  for (const [bookingId, legs] of byBooking) {
    for (const leg of legs) keys.push(lineKey(bookingId, staffId, leg));
  }
  for (const key of keys) {
    const hit = await db.collection("financeSettlements").where("lineKeys", "array-contains", key).get();
    const clash = hit.docs.find((row) => row.id !== settlementId && LOCKED.has(String(row.get("status"))));
    if (clash) fail("already-exists", "A selected job is already in another settlement.");
  }

  const reference = `STL-SET-${month.replace("-", "")}-${staffId.slice(0, 8).toUpperCase()}`;
  const sameReference = await db.collection("financeSettlements").where("reference", "==", reference).get();
  if (sameReference.docs.some((row) => row.id !== settlementId)) fail("already-exists", "That settlement reference is already used.");

  const profile = (await db.collection("driverPrivate").doc(staffId).get()).data() || {};
  const priorSnap = await db.collection("financeSettlements").where("staffId", "==", staffId).get();
  const prior = priorSnap.docs
    .map((row) => row.data())
    .filter((row) => String(row.month || "") < month && LOCKED.has(String(row.status)))
    .sort((a, b) => String(a.month) < String(b.month) ? 1 : -1)[0];
  const previousBalancePence = prior
    ? Math.round(Number(prior.payablePence ?? prior.duePence) || 0) - Math.round(Number(prior.paidPence) || 0)
    : 0;

  const result = await db.runTransaction(async (tx) => {
    const bookingSnaps = new Map<string, admin.firestore.DocumentSnapshot>();
    for (const bookingId of byBooking.keys()) {
      const snap = await tx.get(db.collection("bookings").doc(bookingId));
      if (!snap.exists) fail("not-found", "A selected booking no longer exists.");
      bookingSnaps.set(bookingId, snap);
    }
    const current = await tx.get(db.collection("financeSettlements").doc(settlementId));
    if (current.exists && LOCKED.has(String(current.get("status")))) fail("failed-precondition", "This settlement is already finalised.");

    const register = (await tx.get(db.collection("schoolRegisters").doc(month))).data() || {};
    const school = schoolLines(register.days, register.rates).filter(line => line.staffId === staffId);
    if ((school.length || data.schoolRevision != null) && data.schoolRevision !== (register.revision || 0)) {
      fail("failed-precondition", "Review the current school register before approving this settlement.");
    }
    const schoolPence = school.reduce((n,line) => n + line.earningsPence,0);
    const lines: Record<string, unknown>[] = [...school];
    for (const entry of school) keys.push("school:" + entry.date + ":" + entry.leg + ":" + staffId);
    const fareOnce = new Map<string, number>();
    let earningsPence = schoolPence;
    let collectedPence = 0;
    let owedBackPence = 0;
    for (const [bookingId, legs] of byBooking) {
      const booking = bookingSnaps.get(bookingId)!.data() || {};
      const locks = (booking.earningsLocks || {}) as Record<string, string>;
      const fare = agreedFarePence(booking);
      const stored = (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : []).map(asRow).filter((row): row is StaffEarningInput => Boolean(row));
      for (const leg of legs) {
        const key = lineKey(bookingId, staffId, leg);
        if (locks[key] && locks[key] !== settlementId) fail("already-exists", "A selected job is already in another settlement.");
        const date = asDate(leg === "return" ? booking.returnPickupTime || booking.returnDateTime : booking.pickupTime || booking.dateTime);
        if (date.slice(0, 7) !== month) fail("failed-precondition", "A selected journey is outside this month.");
        const rows = rowsForLeg(stored, staffId, leg, legs);
        if (!rows.length) {
          if (!stored.some((row) => row.staffId === staffId)) fail("failed-precondition", "Earnings are pending review on a selected job.");
          continue;
        }
        const position = jobPosition({ farePence: fare, staff: rows });
        if (position.pending) fail("failed-precondition", "Earnings are pending review on a selected job.");
        const lineEarnings = position.staffEarningsPence || 0;
        const lineCollected = position.lines.reduce((sum, row) => sum + Math.round(row.collectedPence || 0), 0);
        if (!fareOnce.has(bookingId)) fareOnce.set(bookingId, fare);
        earningsPence += lineEarnings;
        collectedPence += lineCollected;
        owedBackPence += position.owedBackPence || 0;
        const from = leg === "return" ? booking.returnPickupLocation : booking.pickupLocation;
        const to = leg === "return" ? booking.returnDestination : booking.destination;
        lines.push({
          bookingId,
          bookingNumber: booking.bookingNumber || bookingId,
          leg,
          date,
          description: `${from || ""} to ${to || ""}`.trim(),
          farePence: fare,
          earningsPence: lineEarnings,
          collectedPence: lineCollected,
        });
      }
    }
    if (!lines.length) fail("failed-precondition", "Earnings are pending review on a selected job.");
    const farePence = Array.from(fareOnce.values()).reduce((sum, value) => sum + value, 0);
    const adjustmentPence = adjustments.reduce((sum: number, row: { amountPence: number }) => sum + row.amountPence, 0);
    const periodDuePence = earningsPence - collectedPence + adjustmentPence;
    const due = payablePence(periodDuePence, previousBalancePence);
    const payload = {
      staffId,
      driverId: staffId,
      month,
      status: due === 0 ? "paid" : "approved",
      reference,
      lineKeys: keys,
      lines,
      farePence,
      earningsPence,
      collectedPence,
      owedBackPence,
      schoolPence,
      retainedPence: farePence - (earningsPence - schoolPence),
      adjustmentPence,
      adjustments,
      previousBalancePence,
      periodDuePence,
      payablePence: due,
      duePence: due,
      paidPence: Math.round(Number(current.get("paidPence")) || 0),
      payments: current.get("payments") || [],
      legalName: profile.legalName || "",
      selfBilled: profile.selfBillingAuthorised === true,
      directorRelated: profile.employmentStatus === "director",
      statementOnly: profile.selfBillingAuthorised !== true,
      approvedBy: email,
      approvedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    tx.set(db.collection("financeSettlements").doc(settlementId), payload, { merge: true });
    for (const [bookingId, legs] of byBooking) {
      const snap = bookingSnaps.get(bookingId)!;
      const locks = { ...((snap.get("earningsLocks") || {}) as Record<string, string>) };
      for (const leg of legs) locks[lineKey(bookingId, staffId, leg)] = settlementId;
      tx.update(snap.ref, { earningsLocks: locks, revision: Number(snap.get("revision") || 0) + 1 });
    }
    tx.create(db.collection("financeAudit").doc(), {
      action: "settlement_approved",
      detail: settlementId,
      by: email,
      at: admin.firestore.FieldValue.serverTimestamp(),
    });
    return { settlementId, reference, payablePence: due };
  });
  return result;
});

export const recordSettlementPayment = functions.https.onCall(async (data, context) => {
  const email = requireAdmin(context);
  const settlementId = String(data?.settlementId || "");
  const requestId = String(data?.clientRequestId || "");
  const amountPence = Math.round(Number(data?.amountPence) || 0);
  if (!settlementId || !requestId || amountPence <= 0) fail("invalid-argument", "Enter the payment amount.");
  const ref = admin.firestore().collection("financeSettlements").doc(settlementId);
  await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !LOCKED.has(String(snap.get("status")))) fail("failed-precondition", "Approve the settlement before recording a payment.");
    const payments = Array.isArray(snap.get("payments")) ? [...snap.get("payments")] : [];
    if (payments.some((row) => row && row.clientRequestId === requestId)) return;
    payments.push({ clientRequestId: requestId, amountPence, at: new Date().toISOString(), by: email, paidOn: String(data?.paidOn || new Date().toISOString().slice(0, 10)) });
    const paid = payments.reduce((sum, row) => sum + Math.round(Number(row.amountPence) || 0), 0);
    const due = Math.round(Number(snap.get("payablePence") ?? snap.get("duePence")) || 0);
    const target = due < 0 ? -due : due;
    const status = paid <= 0 ? (due === 0 ? "paid" : "approved") : paid < target ? "partially_paid" : "paid";
    tx.update(ref, { payments, paidPence: paid, status, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    tx.create(admin.firestore().collection("financeAudit").doc(), { action: "settlement_payment", detail: settlementId, by: email, at: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

export const reopenStaffSettlement = functions.https.onCall(async (data, context) => {
  const email = requireAdmin(context);
  const settlementId = String(data?.settlementId || "");
  const reason = String(data?.reason || "").trim();
  if (!settlementId || reason.length < 8) fail("invalid-argument", "Record a reason before reopening a settlement.");
  const db = admin.firestore();
  const ref = db.collection("financeSettlements").doc(settlementId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !LOCKED.has(String(snap.get("status")))) fail("failed-precondition", "Only a finalised settlement can be reopened.");
    const keys = new Set<string>(Array.isArray(snap.get("lineKeys")) ? snap.get("lineKeys") : []);
    const storedLines = (Array.isArray(snap.get("lines")) ? snap.get("lines") : []) as { bookingId?: string }[];
    const bookingIds = Array.from(new Set(storedLines.map((line) => String(line.bookingId || "")).filter((value) => value.length > 0)));
    const bookings = [];
    for (const bookingId of bookingIds) {
      if (!bookingId) continue;
      bookings.push(await tx.get(db.collection("bookings").doc(bookingId)));
    }
    tx.update(ref, {
      status: "reopened",
      reopenedBy: email,
      reopenedAt: admin.firestore.FieldValue.serverTimestamp(),
      reopenReason: reason.slice(0, 500),
    });
    for (const booking of bookings) {
      if (!booking.exists) continue;
      const locks = { ...((booking.get("earningsLocks") || {}) as Record<string, string>) };
      for (const key of Object.keys(locks)) if (keys.has(key)) delete locks[key];
      tx.update(booking.ref, { earningsLocks: locks, revision: Number(booking.get("revision") || 0) + 1 });
    }
    tx.create(db.collection("financeAudit").doc(), { action: "settlement_reopened", detail: `${settlementId}: ${reason.slice(0, 180)}`, by: email, at: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

export const attachStaffInvoice = functions.https.onCall(async (data, context) => {
  const email = requireAdmin(context);
  const settlementId = String(data?.settlementId || "");
  const contentType = String(data?.contentType || "");
  const name = String(data?.fileName || "invoice").replace(/[^\w.-]/g, "").slice(0, 80) || "invoice";
  if (!settlementId || !["application/pdf", "image/jpeg", "image/png"].includes(contentType)) fail("invalid-argument", "Upload a PDF or image.");
  const bytes = Buffer.from(String(data?.dataBase64 || ""), "base64");
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) fail("invalid-argument", "The file must be 5MB or smaller.");
  const ref = admin.firestore().collection("financeSettlements").doc(settlementId);
  const snap = await ref.get();
  if (!snap.exists) fail("not-found", "Settlement not found.");
  if (snap.get("selfBilled") !== true && data?.selfBilled === true) fail("failed-precondition", "Self-billing has not been agreed for this person.");
  const path = `staff-invoices/${settlementId}/${Date.now()}-${name}`;
  await admin.storage().bucket().file(path).save(bytes, { contentType, resumable: false, metadata: { metadata: { uploadedBy: email } } });
  await ref.set({ invoicePath: path, invoiceFileName: name, invoiceUploadedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await admin.firestore().collection("financeAudit").add({ action: "staff_invoice_attached", detail: settlementId, by: email, at: admin.firestore.FieldValue.serverTimestamp() });
  return { ok: true };
});
