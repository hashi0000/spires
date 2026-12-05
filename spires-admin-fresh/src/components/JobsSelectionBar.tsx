import React, { useMemo, useState } from "react";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import type { Booking, Driver } from "../types/types";
import { auth, db, functions } from "../utils/firebase";
import { getCallableErrorMessage } from "../utils/callableErrorMessage";
import { applyBulkJobUpdates } from "../utils/applyBulkJobUpdates";
import {
  jobSelectionKey,
  parseChargePounds,
  planBulkChargeDrafts,
  planBulkPaymentLines,
  poundsFromPence,
  type JobCardLeg,
} from "../utils/jobCardActions";
import { commitQuickLegComplete, commitQuickPayment } from "../utils/quickBookingWrite";
import { hasTimedReturn } from "../utils/journeyLegs";

export type SelectedJobRow = {
  key: string;
  booking: Booking;
  leg: JobCardLeg;
};

export function JobsSelectionBar({
  selectedRows,
  selectedKeys,
  onSelectedKeysChange,
  onMessage,
  drivers = [],
}: {
  selectedRows: SelectedJobRow[];
  selectedKeys: string[];
  onSelectedKeysChange: (keys: string[]) => void;
  onMessage: (message: string) => void;
  drivers?: Driver[];
}) {
  const [busy, setBusy] = useState(false);
  const [confirmPay, setConfirmPay] = useState<"paid" | "completed_paid" | "">("");
  const [method, setMethod] = useState("cash");
  const [chargeOpen, setChargeOpen] = useState(false);
  const [chargeAlsoComplete, setChargeAlsoComplete] = useState(false);
  const [chargeAmounts, setChargeAmounts] = useState<Record<string, string>>({});
  const [chargeDriver, setChargeDriver] = useState("");
  const [chargeReturnDriver, setChargeReturnDriver] = useState("");
  const [chargeMethod, setChargeMethod] = useState("cash");
  const [batchId] = useState(() => `batch_${Date.now()}`);

  const paymentLines = useMemo(
    () => planBulkPaymentLines(selectedRows.map((row) => ({ key: row.key, booking: row.booking as any, leg: row.leg }))),
    [selectedRows]
  );
  const chargeDrafts = useMemo(
    () => planBulkChargeDrafts(selectedRows.map((row) => ({ key: row.key, booking: row.booking as any }))),
    [selectedRows]
  );
  const activeDrivers = drivers.filter((driver) => driver.active && driver.id && driver.staffRole !== "pa");

  const completeOne = async (row: SelectedJobRow) => {
    const booking = row.booking;
    if (!booking.id) throw new Error("Missing booking id.");
    if (row.leg === "booking" && hasTimedReturn(booking)) {
      await commitQuickLegComplete(db, booking, "outbound", auth.currentUser?.uid || "");
      return;
    }
    const leg = row.leg === "return" ? "return" : "outbound";
    await commitQuickLegComplete(db, booking, leg, auth.currentUser?.uid || "");
  };

  const payOne = async (row: SelectedJobRow, lineAmountPence: number, requestBatch: string) => {
    if (!row.booking.id || !(lineAmountPence > 0)) return;
    await commitQuickPayment(functions, row.booking, poundsFromPence(lineAmountPence), method, {
      clientRequestId: `bulk_pay_${requestBatch}_${row.booking.id}_${row.leg}`,
      leg: row.leg,
      note: "Bulk payment from jobs list",
    });
  };

  const runComplete = async () => {
    if (busy || selectedRows.length === 0) return;
    setBusy(true);
    const succeeded: string[] = [];
    const failed: string[] = [];
    for (const row of selectedRows) {
      try {
        await completeOne(row);
        succeeded.push(row.key);
      } catch (err) {
        failed.push(`${row.booking.bookingNumber}: ${getCallableErrorMessage(err)}`);
      }
    }
    onSelectedKeysChange(selectedKeys.filter((key) => !succeeded.includes(key)));
    onMessage(
      [
        succeeded.length ? `Completed ${succeeded.length} ${succeeded.length === 1 ? "job" : "jobs"}.` : "No jobs were completed.",
        failed.length ? `Failed: ${failed.join(" ")}` : "",
      ].filter(Boolean).join(" ")
    );
    setBusy(false);
  };

  const runPayments = async (alsoComplete: boolean) => {
    if (busy) return;
    const requestBatch = `${batchId}_${Date.now()}`;
    setBusy(true);
    const succeeded: string[] = [];
    const failed: string[] = [];
    const skipped: string[] = [];
    for (const line of paymentLines) {
      const row = selectedRows.find((item) => item.key === line.key);
      if (!row) continue;
      try {
        if (line.skipPayment || line.amountPence == null || line.amountPence <= 0) {
          if (alsoComplete) {
            await completeOne(row);
            succeeded.push(row.key);
          } else {
            skipped.push(`${line.label}: ${line.exception || "No payment recorded"}`);
          }
          continue;
        }
        await payOne(row, line.amountPence, requestBatch);
        if (alsoComplete) await completeOne(row);
        succeeded.push(row.key);
      } catch (err) {
        failed.push(`${line.label}: ${getCallableErrorMessage(err)}`);
      }
    }
    onSelectedKeysChange(selectedKeys.filter((key) => !succeeded.includes(key)));
    onMessage(
      [
        succeeded.length ? `Updated ${succeeded.length} ${succeeded.length === 1 ? "job" : "jobs"}.` : "No jobs were updated.",
        skipped.length ? `Skipped: ${skipped.join(" ")}` : "",
        failed.length ? `Failed: ${failed.join(" ")}` : "",
      ].filter(Boolean).join(" ")
    );
    setConfirmPay("");
    setBusy(false);
  };

  const openCharges = (alsoComplete: boolean) => {
    const amounts: Record<string, string> = {};
    chargeDrafts.forEach((draft) => {
      amounts[draft.key] = draft.defaultAmount;
    });
    setChargeAmounts(amounts);
    setChargeDriver("");
    setChargeReturnDriver("");
    setChargeMethod(method);
    setChargeAlsoComplete(alsoComplete);
    setChargeOpen(true);
  };

  const saveCharges = async () => {
    if (busy) return;
    const requestBatch = `${batchId}_charge_${Date.now()}`;
    setBusy(true);
    const succeeded: string[] = [];
    const failed: string[] = [];
    const moneySaved = new Set<string>();
    const driverSaved = new Set<string>();
    const revisionAfter = new Map<string, number>();
    let moneyCount = 0;
    let driverCount = 0;
    for (const draft of chargeDrafts) {
      const row = selectedRows.find((item) => item.key === draft.key);
      if (!row?.booking.id) continue;
      const parsed = chargeAlsoComplete
        ? { ok: true as const, pence: draft.outstandingPence }
        : parseChargePounds(chargeAmounts[draft.key] || "");
      if (!parsed.ok) {
        failed.push(`${draft.bookingNumber}: ${parsed.reason}`);
        continue;
      }
      const bookingId = row.booking.id;
      let revision = revisionAfter.get(bookingId) ?? Number(row.booking.revision || 0);
      let paidThisRow = false;
      try {
        if (parsed.pence > 0 && !moneySaved.has(bookingId)) {
          if (draft.needsFare) {
            revision += 1;
            await updateDoc(doc(db, "bookings", bookingId), {
              actualFare: parsed.pence / 100,
              revision,
              updatedAt: serverTimestamp(),
            });
          }
          await commitQuickPayment(functions, { ...row.booking, revision }, poundsFromPence(parsed.pence), chargeMethod, {
            clientRequestId: `bulk_charge_${requestBatch}_${bookingId}`,
            leg: row.leg,
            note: draft.needsFare ? "Money charged entered from the jobs list. The booking total was blank." : "Money charged entered from the jobs list.",
          });
          revision += 1;
          moneySaved.add(bookingId);
          revisionAfter.set(bookingId, revision);
          moneyCount += 1;
          paidThisRow = true;
        }
        const isReturn = Boolean(row.booking.bookingType === "return" || row.booking.returnTrip || row.booking.returnPickupTime || row.booking.returnDateTime);
        const nextReturnDriver = isReturn ? chargeReturnDriver : "";
        const driverPatch: { driverId?: string; returnDriverId?: string; allocatedTime?: string } = {};
        if (chargeDriver && chargeDriver !== draft.driverId) driverPatch.driverId = chargeDriver;
        if (nextReturnDriver && nextReturnDriver !== String(row.booking.returnDriverId || "")) driverPatch.returnDriverId = nextReturnDriver;
        if ((driverPatch.driverId || driverPatch.returnDriverId) && !driverSaved.has(bookingId)) {
          if (driverPatch.driverId) driverPatch.allocatedTime = new Date().toISOString();
          await applyBulkJobUpdates(db, [{ id: bookingId, revision, patch: driverPatch }]);
          driverSaved.add(bookingId);
          revision += 1;
          revisionAfter.set(bookingId, revision);
          driverCount += 1;
        }
        if (chargeAlsoComplete && row.booking.status !== "completed" && row.booking.status !== "cancelled") {
          await completeOne({ ...row, booking: { ...row.booking, revision } });
        }
        if (paidThisRow || driverSaved.has(bookingId) || chargeAlsoComplete) succeeded.push(row.key);
      } catch (err) {
        if (paidThisRow) succeeded.push(row.key);
        failed.push(`${draft.bookingNumber}: ${getCallableErrorMessage(err)}`);
      }
    }
    onSelectedKeysChange(selectedKeys.filter((key) => !succeeded.includes(key)));
    onMessage(
      [
        moneyCount ? `Recorded the balance still owed on ${moneyCount} ${moneyCount === 1 ? "job" : "jobs"}.` : "",
        driverCount ? `Linked ${driverCount} ${driverCount === 1 ? "job" : "jobs"} to a driver.` : "",
        chargeAlsoComplete && succeeded.length ? "Completed jobs were marked paid only up to the agreed fare." : "",
        !moneyCount && !driverCount && !chargeAlsoComplete ? "Nothing was saved. Enter an amount or choose a driver." : "",
        failed.length ? `Failed: ${failed.join(" ")}` : "",
      ].filter(Boolean).join(" ")
    );
    setChargeOpen(false);
    setBusy(false);
  };

  if (selectedRows.length === 0) return null;

  return (
    <>
      <section className="jobs-selection-bar" aria-label="Selected job actions">
        <p className="jobs-selection-count">{selectedRows.length} selected</p>
        <div className="jobs-selection-actions">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void runComplete()}>
            Mark completed
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => openCharges(false)}>
            Record money charged
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => openCharges(false)}>
            Record as paid
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => openCharges(true)}>
            Mark completed and paid
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onSelectedKeysChange([])}>
            Clear
          </button>
        </div>
      </section>
      {chargeOpen ? (
        <div className="jobs-payment-sheet" role="dialog" aria-modal="true" aria-label="Record money charged">
          <div className="jobs-payment-sheet-card jobs-payment-sheet-card--wide">
            <h3>{chargeAlsoComplete ? "Mark completed and paid" : "Record money charged"}</h3>
            <p>{chargeAlsoComplete
              ? "Each job is marked completed and the balance still owed is recorded as received. Money already recorded is not added again. A job that is already paid in full gets no further payment."
              : "A paid flag with no amount is not treated as money received. The balance still owed is filled in below. Change a figure when the amount charged was different. This does not create driver earnings."}</p>
            <label>
              Payment method for this save
              <select value={chargeMethod} onChange={(event) => setChargeMethod(event.target.value)} disabled={busy}>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank transfer">Bank transfer</option>
              </select>
            </label>
            <label>
              First journey driver
              <select value={chargeDriver} onChange={(event) => setChargeDriver(event.target.value)} disabled={busy}>
                <option value="">Leave the first journey unchanged</option>
                {activeDrivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
              </select>
            </label>
            <label>
              Return driver
              <select value={chargeReturnDriver} onChange={(event) => setChargeReturnDriver(event.target.value)} disabled={busy}>
                <option value="">Leave the return unchanged</option>
                {activeDrivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
              </select>
            </label>
            <p className="jobs-payment-note">Use the return driver when a different person did the second journey. Leave it unchanged when the same driver did both. Finance lists each completed leg under the driver saved on it. Choose All time for jobs from earlier months.</p>
            <ul className="jobs-payment-list">
              {chargeDrafts.map((draft) => (
                <li key={draft.key}>
                  <strong>{draft.customer}</strong>
                  <span>{draft.bookingNumber}{draft.farePence > 0 ? ` · Booking total £${poundsFromPence(draft.farePence)}` : " · No booking total stored"}{draft.alreadyRecorded ? ` · £${poundsFromPence(draft.receivedPence)} already recorded` : ""}</span>
                  {chargeAlsoComplete ? (
                    <span>{draft.needsFare ? "No booking total is stored, so no payment will be added." : draft.outstandingPence > 0 ? `£${poundsFromPence(draft.outstandingPence)} will be recorded. That is the balance still owed.` : "The agreed fare is already recorded. No further payment will be added."}</span>
                  ) : (
                    <label>
                      Money charged
                      <input
                        inputMode="decimal"
                        value={chargeAmounts[draft.key] || ""}
                        placeholder={draft.alreadyRecorded ? "Leave blank to keep the recorded amount" : "0.00"}
                        onChange={(event) => setChargeAmounts((current) => ({ ...current, [draft.key]: event.target.value }))}
                        disabled={busy}
                      />
                    </label>
                  )}
                </li>
              ))}
            </ul>
            <div className="jobs-selection-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveCharges()}>
                {busy ? "Saving…" : "Save money and driver"}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setChargeOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {confirmPay ? (
        <div className="jobs-payment-sheet" role="dialog" aria-modal="true" aria-label="Confirm bulk payment">
          <div className="jobs-payment-sheet-card">
            <h3>{confirmPay === "completed_paid" ? "Mark completed and paid" : "Record as paid"}</h3>
            <p>Review each selected job and the amount that will be recorded. Journey status and payment stay independent.</p>
            <label>
              Payment method for this save
              <select value={method} onChange={(event) => setMethod(event.target.value)} disabled={busy}>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank transfer">Bank transfer</option>
              </select>
            </label>
            <ul className="jobs-payment-list">
              {paymentLines.map((line) => (
                <li key={line.key} className={line.exception ? "is-exception" : undefined}>
                  <strong>{line.label}</strong>
                  {line.exception ? (
                    <span>{line.exception}</span>
                  ) : (
                    <span>£{poundsFromPence(line.amountPence || 0)} outstanding after deposits and part payments</span>
                  )}
                </li>
              ))}
            </ul>
            {paymentLines.some((line) => line.exception) ? (
              <p className="jobs-payment-note">Flagged jobs will not receive a payment on this save. They stay selected if the payment step is skipped or fails.</p>
            ) : null}
            <div className="jobs-selection-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void runPayments(confirmPay === "completed_paid")}
              >
                {busy ? "Saving…" : "Confirm and save"}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirmPay("")}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function selectedRowsFromKeys(
  keys: string[],
  rows: Array<{ booking: Booking; leg?: { leg?: string } | null }>
): SelectedJobRow[] {
  const map = new Map<string, SelectedJobRow>();
  rows.forEach((row) => {
    if (!row.booking.id) return;
    const leg: JobCardLeg = row.leg?.leg === "return" ? "return" : row.leg?.leg === "outbound" ? "outbound" : "booking";
    const key = jobSelectionKey(row.booking.id, leg);
    map.set(key, { key, booking: row.booking, leg });
  });
  return keys.map((key) => map.get(key)).filter((row): row is SelectedJobRow => Boolean(row));
}
