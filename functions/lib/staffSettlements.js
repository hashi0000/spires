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
exports.attachStaffInvoice = exports.reopenStaffSettlement = exports.recordSettlementPayment = exports.finaliseStaffSettlement = void 0;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const quoteWorkflow_1 = require("./quotes/quoteWorkflow");
const paymentAmount_1 = require("./paymentAmount");
const staffEarnings_1 = require("./staffEarnings");
const fail = (code, message) => {
    throw new functions.https.HttpsError(code, message);
};
const LOCKED = new Set(["approved", "partially_paid", "paid", "reconciled"]);
function requireAdmin(context) {
    const auth = context.auth;
    if (!auth)
        throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
    const email = String(auth.token.email || "").trim().toLowerCase();
    if (!(0, quoteWorkflow_1.isQuoteAdmin)(email))
        fail("permission-denied", "Admin access required.");
    return email;
}
function asDate(value) {
    if (value && typeof value === "object" && typeof value.toDate === "function") {
        const date = value.toDate();
        if (!Number.isNaN(date.getTime())) {
            return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
        }
    }
    const text = String(value || "");
    if (/^\d{4}-\d{2}-\d{2}/.test(text))
        return text.slice(0, 10);
    const parsed = new Date(text);
    if (!text || Number.isNaN(parsed.getTime()))
        return "";
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(parsed);
}
function asRow(value) {
    const row = value;
    if (!row || !row.staffId || !row.mode)
        return null;
    return row;
}
function settlementIdFor(month, staffId) {
    return `set-${month}-${staffId}`.replace(/[^\w:-]/g, "").slice(0, 700);
}
/** Approve one person's month. Earnings must already be agreed on each job. Nothing is paid automatically. */
exports.finaliseStaffSettlement = functions.https.onCall(async (data, context) => {
    const email = requireAdmin(context);
    const staffId = String(data?.staffId || "").trim();
    const month = String(data?.month || "");
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    if (!staffId || !/^\d{4}-\d{2}$/.test(month) || jobs.length === 0 || jobs.length > 200) {
        fail("invalid-argument", "Choose a month and at least one job.");
    }
    const adjustments = (Array.isArray(data?.adjustments) ? data.adjustments : []).slice(0, 40).map((row) => ({
        note: String(row?.note || "").slice(0, 240),
        amountPence: Math.round(Number(row?.amountPence) || 0),
    }));
    const db = admin.firestore();
    const settlementId = settlementIdFor(month, staffId);
    const byBooking = new Map();
    for (const job of jobs) {
        const bookingId = String(job?.bookingId || "");
        const leg = job?.leg === "return" ? "return" : "outbound";
        if (!bookingId)
            fail("invalid-argument", "A selected job has no booking.");
        const legs = byBooking.get(bookingId) || [];
        if (!legs.includes(leg))
            legs.push(leg);
        byBooking.set(bookingId, legs);
    }
    const keys = [];
    for (const [bookingId, legs] of byBooking) {
        for (const leg of legs)
            keys.push((0, staffEarnings_1.lineKey)(bookingId, staffId, leg));
    }
    for (const key of keys) {
        const hit = await db.collection("financeSettlements").where("lineKeys", "array-contains", key).get();
        const clash = hit.docs.find((row) => row.id !== settlementId && LOCKED.has(String(row.get("status"))));
        if (clash)
            fail("already-exists", "A selected job is already in another settlement.");
    }
    const reference = `STL-SET-${month.replace("-", "")}-${staffId.slice(0, 8).toUpperCase()}`;
    const sameReference = await db.collection("financeSettlements").where("reference", "==", reference).get();
    if (sameReference.docs.some((row) => row.id !== settlementId))
        fail("already-exists", "That settlement reference is already used.");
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
        const bookingSnaps = new Map();
        for (const bookingId of byBooking.keys()) {
            const snap = await tx.get(db.collection("bookings").doc(bookingId));
            if (!snap.exists)
                fail("not-found", "A selected booking no longer exists.");
            bookingSnaps.set(bookingId, snap);
        }
        const current = await tx.get(db.collection("financeSettlements").doc(settlementId));
        if (current.exists && LOCKED.has(String(current.get("status"))))
            fail("failed-precondition", "This settlement is already finalised.");
        const lines = [];
        const fareOnce = new Map();
        let earningsPence = 0;
        let collectedPence = 0;
        let owedBackPence = 0;
        for (const [bookingId, legs] of byBooking) {
            const booking = bookingSnaps.get(bookingId).data() || {};
            const locks = (booking.earningsLocks || {});
            const fare = (0, paymentAmount_1.agreedFarePence)(booking);
            const stored = (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : []).map(asRow).filter((row) => Boolean(row));
            for (const leg of legs) {
                const key = (0, staffEarnings_1.lineKey)(bookingId, staffId, leg);
                if (locks[key] && locks[key] !== settlementId)
                    fail("already-exists", "A selected job is already in another settlement.");
                const date = asDate(leg === "return" ? booking.returnPickupTime || booking.returnDateTime : booking.pickupTime || booking.dateTime);
                if (date.slice(0, 7) !== month)
                    fail("failed-precondition", "A selected journey is outside this month.");
                const rows = (0, staffEarnings_1.rowsForLeg)(stored, staffId, leg, legs);
                if (!rows.length) {
                    if (!stored.some((row) => row.staffId === staffId))
                        fail("failed-precondition", "Earnings are pending review on a selected job.");
                    continue;
                }
                const position = (0, staffEarnings_1.jobPosition)({ farePence: fare, staff: rows });
                if (position.pending)
                    fail("failed-precondition", "Earnings are pending review on a selected job.");
                const lineEarnings = position.staffEarningsPence || 0;
                const lineCollected = position.lines.reduce((sum, row) => sum + Math.round(row.collectedPence || 0), 0);
                if (!fareOnce.has(bookingId))
                    fareOnce.set(bookingId, fare);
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
        if (!lines.length)
            fail("failed-precondition", "Earnings are pending review on a selected job.");
        const farePence = Array.from(fareOnce.values()).reduce((sum, value) => sum + value, 0);
        const adjustmentPence = adjustments.reduce((sum, row) => sum + row.amountPence, 0);
        const periodDuePence = earningsPence - collectedPence + adjustmentPence;
        const due = (0, staffEarnings_1.payablePence)(periodDuePence, previousBalancePence);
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
            retainedPence: farePence - earningsPence,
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
            const snap = bookingSnaps.get(bookingId);
            const locks = { ...(snap.get("earningsLocks") || {}) };
            for (const leg of legs)
                locks[(0, staffEarnings_1.lineKey)(bookingId, staffId, leg)] = settlementId;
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
exports.recordSettlementPayment = functions.https.onCall(async (data, context) => {
    const email = requireAdmin(context);
    const settlementId = String(data?.settlementId || "");
    const requestId = String(data?.clientRequestId || "");
    const amountPence = Math.round(Number(data?.amountPence) || 0);
    if (!settlementId || !requestId || amountPence <= 0)
        fail("invalid-argument", "Enter the payment amount.");
    const ref = admin.firestore().collection("financeSettlements").doc(settlementId);
    await admin.firestore().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || !LOCKED.has(String(snap.get("status"))))
            fail("failed-precondition", "Approve the settlement before recording a payment.");
        const payments = Array.isArray(snap.get("payments")) ? [...snap.get("payments")] : [];
        if (payments.some((row) => row && row.clientRequestId === requestId))
            return;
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
exports.reopenStaffSettlement = functions.https.onCall(async (data, context) => {
    const email = requireAdmin(context);
    const settlementId = String(data?.settlementId || "");
    const reason = String(data?.reason || "").trim();
    if (!settlementId || reason.length < 8)
        fail("invalid-argument", "Record a reason before reopening a settlement.");
    const db = admin.firestore();
    const ref = db.collection("financeSettlements").doc(settlementId);
    await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || !LOCKED.has(String(snap.get("status"))))
            fail("failed-precondition", "Only a finalised settlement can be reopened.");
        const keys = new Set(Array.isArray(snap.get("lineKeys")) ? snap.get("lineKeys") : []);
        const storedLines = (Array.isArray(snap.get("lines")) ? snap.get("lines") : []);
        const bookingIds = Array.from(new Set(storedLines.map((line) => String(line.bookingId || "")).filter((value) => value.length > 0)));
        const bookings = [];
        for (const bookingId of bookingIds) {
            if (!bookingId)
                continue;
            bookings.push(await tx.get(db.collection("bookings").doc(bookingId)));
        }
        tx.update(ref, {
            status: "reopened",
            reopenedBy: email,
            reopenedAt: admin.firestore.FieldValue.serverTimestamp(),
            reopenReason: reason.slice(0, 500),
        });
        for (const booking of bookings) {
            if (!booking.exists)
                continue;
            const locks = { ...(booking.get("earningsLocks") || {}) };
            for (const key of Object.keys(locks))
                if (keys.has(key))
                    delete locks[key];
            tx.update(booking.ref, { earningsLocks: locks, revision: Number(booking.get("revision") || 0) + 1 });
        }
        tx.create(db.collection("financeAudit").doc(), { action: "settlement_reopened", detail: `${settlementId}: ${reason.slice(0, 180)}`, by: email, at: admin.firestore.FieldValue.serverTimestamp() });
    });
    return { ok: true };
});
exports.attachStaffInvoice = functions.https.onCall(async (data, context) => {
    const email = requireAdmin(context);
    const settlementId = String(data?.settlementId || "");
    const contentType = String(data?.contentType || "");
    const name = String(data?.fileName || "invoice").replace(/[^\w.-]/g, "").slice(0, 80) || "invoice";
    if (!settlementId || !["application/pdf", "image/jpeg", "image/png"].includes(contentType))
        fail("invalid-argument", "Upload a PDF or image.");
    const bytes = Buffer.from(String(data?.dataBase64 || ""), "base64");
    if (!bytes.length || bytes.length > 5 * 1024 * 1024)
        fail("invalid-argument", "The file must be 5MB or smaller.");
    const ref = admin.firestore().collection("financeSettlements").doc(settlementId);
    const snap = await ref.get();
    if (!snap.exists)
        fail("not-found", "Settlement not found.");
    if (snap.get("selfBilled") !== true && data?.selfBilled === true)
        fail("failed-precondition", "Self-billing has not been agreed for this person.");
    const path = `staff-invoices/${settlementId}/${Date.now()}-${name}`;
    await admin.storage().bucket().file(path).save(bytes, { contentType, resumable: false, metadata: { metadata: { uploadedBy: email } } });
    await ref.set({ invoicePath: path, invoiceFileName: name, invoiceUploadedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    await admin.firestore().collection("financeAudit").add({ action: "staff_invoice_attached", detail: settlementId, by: email, at: admin.firestore.FieldValue.serverTimestamp() });
    return { ok: true };
});
