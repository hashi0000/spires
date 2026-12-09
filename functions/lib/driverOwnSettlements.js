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
exports.driverOwnEarnings = exports.driverOwnSettlements = void 0;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const driverAccess_1 = require("./driverAccess");
const paymentAmount_1 = require("./paymentAmount");
const staffEarnings_1 = require("./staffEarnings");
const fail = (code, message) => { throw new functions.https.HttpsError(code, message); };
/** Approved statements for the signed-in driver only. Drafts, other drivers and company costs stay in the office. */
exports.driverOwnSettlements = functions.https.onCall(async (_data, context) => {
    const driverId = await (0, driverAccess_1.requireDriver)(context);
    const snap = await admin.firestore().collection("financeSettlements").where("driverId", "==", driverId).get();
    const visible = new Set(["approved", "partially_paid", "paid", "reconciled"]);
    const settlements = [];
    for (const row of snap.docs.map((doc) => doc.data()).filter((row) => visible.has(String(row.status)))) {
        let invoiceUrl = "";
        if (row.invoicePath) {
            try {
                const [url] = await admin.storage().bucket().file(String(row.invoicePath)).getSignedUrl({ action: "read", expires: Date.now() + 15 * 60 * 1000 });
                invoiceUrl = url;
            }
            catch {
                invoiceUrl = "";
            }
        }
        const moneyOrNull = (value) => value == null || value === "" ? null : Math.round(Number(value) || 0);
        settlements.push({
            month: row.month || "",
            status: row.status || "",
            reference: row.reference || "",
            farePence: moneyOrNull(row.farePence),
            earningsPence: moneyOrNull(row.earningsPence),
            commissionPence: moneyOrNull(row.commissionPence),
            cashCollectedPence: moneyOrNull(row.cashCollectedPence ?? row.collectedPence),
            duePence: moneyOrNull(row.payablePence ?? row.duePence),
            paidPence: Math.round(Number(row.paidPence) || 0),
            selfBilled: row.selfBilled === true,
            invoiceUrl,
            lines: Array.isArray(row.lines) ? row.lines.map((line) => ({
                bookingNumber: line.bookingNumber || "",
                date: line.date || "",
                leg: line.leg || "",
                description: line.description || "",
                farePence: line.farePence == null ? null : Math.round(Number(line.farePence) || 0),
                earningsPence: line.earningsPence == null ? null : Math.round(Number(line.earningsPence) || 0),
            })) : [],
        });
    }
    if (settlements.length > 24)
        fail("resource-exhausted", "Ask the office for older statements.");
    return { settlements };
});
/** Earnings recorded for the signed-in person. Other people's amounts are not included. */
exports.driverOwnEarnings = functions.https.onCall(async (_data, context) => {
    const staffId = await (0, driverAccess_1.requireDriver)(context);
    const snap = await admin.firestore().collection("bookings").where("staffIds", "array-contains", staffId).limit(100).get();
    const jobs = snap.docs.map((doc) => {
        const booking = doc.data();
        const rows = (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : []).filter((row) => row && row.staffId === staffId);
        const position = (0, staffEarnings_1.jobPosition)({ farePence: (0, paymentAmount_1.agreedFarePence)(booking), staff: rows });
        return {
            bookingNumber: booking.bookingNumber || doc.id,
            date: String(booking.pickupTime || booking.dateTime || "").slice(0, 10),
            description: `${booking.pickupLocation || ""} to ${booking.destination || ""}`.trim(),
            pending: position.pending,
            earningsPence: position.pending ? null : position.staffEarningsPence,
            collectedPence: position.lines.reduce((sum, row) => sum + Math.round(row.collectedPence || 0), 0),
            owedToStaffPence: position.pending ? null : position.outstandingStaffPence,
            owedToCompanyPence: position.pending ? null : position.owedBackPence,
        };
    });
    return { jobs };
});
