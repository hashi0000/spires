import { schoolLines } from './schoolRuns';
import * as admin from "firebase-admin";
import * as functions from "firebase-functions/v1";
import { requireDriver } from "./driverAccess";
import { agreedFarePence } from "./paymentAmount";
import { jobPosition, type StaffEarningInput } from "./staffEarnings";

const fail = (code: functions.https.FunctionsErrorCode, message: string): never => { throw new functions.https.HttpsError(code, message); };

/** Approved statements for the signed-in driver only. Drafts, other drivers and company costs stay in the office. */
export const driverOwnSettlements = functions.https.onCall(async (_data, context) => {
  const driverId = await requireDriver(context);
  const snap = await admin.firestore().collection("financeSettlements").where("driverId", "==", driverId).get();
  const visible = new Set(["approved", "partially_paid", "paid", "reconciled"]);
  const settlements = [];
  for (const row of snap.docs.map((doc) => doc.data()).filter((row) => visible.has(String(row.status)))) {
    let invoiceUrl = "";
    if (row.invoicePath) {
      try {
        const [url] = await admin.storage().bucket().file(String(row.invoicePath)).getSignedUrl({ action: "read", expires: Date.now() + 15 * 60 * 1000 });
        invoiceUrl = url;
      } catch {
        invoiceUrl = "";
      }
    }
    const moneyOrNull = (value: unknown) => value == null || value === "" ? null : Math.round(Number(value) || 0);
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
      lines: Array.isArray(row.lines) ? row.lines.map((line: any) => ({
        bookingNumber: line.bookingNumber || "",
        date: line.date || "",
        leg: line.leg || "",
        description: line.description || "",
        farePence: line.farePence == null ? null : Math.round(Number(line.farePence) || 0),
        earningsPence: line.earningsPence == null ? null : Math.round(Number(line.earningsPence) || 0),
      })) : [],
    });
  }
  if (settlements.length > 24) fail("resource-exhausted", "Ask the office for older statements.");
  return { settlements };
});

/** Earnings recorded for the signed-in person. Other people's amounts are not included. */
export const driverOwnEarnings = functions.https.onCall(async (_data, context) => {
  const staffId = await requireDriver(context);
  const snap = await admin.firestore().collection("bookings").where("staffIds", "array-contains", staffId).limit(100).get();
  const jobs = snap.docs.map((doc) => {
    const booking = doc.data();
    const rows = (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : []).filter((row: StaffEarningInput) => row && row.staffId === staffId);
    const position = jobPosition({ farePence: agreedFarePence(booking), staff: rows });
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
  const months = await admin.firestore().collection("schoolRegisters").where("staffIds","array-contains",staffId).get();
  // Finalised school pay already appears on the driver's statement.
  const approved = months.empty ? [] : (await admin.firestore().collection("financeSettlements").where("driverId","==",staffId).get()).docs;
  const closed = new Set(approved.filter(s=>["approved","paid","partially_paid","reconciled"].includes(s.get("status"))).map(s=>s.get("month")));
  const school = months.docs.filter(doc=>!closed.has(doc.id)).flatMap(doc => schoolLines(doc.get('days'),doc.get('rates')))
    .filter(line=>line.staffId===staffId)
    .map(({date,description,bookingNumber,earningsPence})=>({
      date,description,bookingNumber,earningsPence,pending:false,collectedPence:0,owedToStaffPence:earningsPence,owedToCompanyPence:0
    }));
  return { jobs: [...school.reverse(),...jobs] };
});
