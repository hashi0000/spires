import * as admin from "firebase-admin";
import * as functions from "firebase-functions/v1";
import { requireDriver } from "./driverAccess";

const fail = (code: functions.https.FunctionsErrorCode, message: string): never => { throw new functions.https.HttpsError(code, message); };

/** Approved statements for the signed-in driver only. Drafts, other drivers and company costs stay in the office. */
export const driverOwnSettlements = functions.https.onCall(async (_data, context) => {
  const driverId = await requireDriver(context);
  const snap = await admin.firestore().collection("financeSettlements").where("driverId", "==", driverId).get();
  const visible = new Set(["approved", "partially_paid", "paid", "reconciled"]);
  const settlements = snap.docs.map((row) => row.data()).filter((row) => visible.has(String(row.status))).map((row) => ({
    month: row.month || "",
    status: row.status || "",
    reference: row.reference || "",
    farePence: Math.round(Number(row.farePence) || 0),
    commissionPence: Math.round(Number(row.commissionPence) || 0),
    cashCollectedPence: Math.round(Number(row.cashCollectedPence) || 0),
    duePence: Math.round(Number(row.duePence) || 0),
    paidPence: Math.round(Number(row.paidPence) || 0),
    lines: Array.isArray(row.lines) ? row.lines.map((line: any) => ({
      bookingNumber: line.bookingNumber || "",
      date: line.date || "",
      leg: line.leg || "",
      farePence: line.farePence == null ? null : Math.round(Number(line.farePence) || 0),
    })) : [],
  }));
  if (settlements.length > 24) fail("resource-exhausted", "Ask the office for older statements.");
  return { settlements };
});
