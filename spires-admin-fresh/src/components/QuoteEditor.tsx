import React, { useEffect, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { doc, onSnapshot } from "firebase/firestore";
import { db, functions } from "../utils/firebase";
import { getCallableErrorMessage } from "../utils/callableErrorMessage";
import { paymentMethods } from "../utils/constants";
import { VEHICLE_TYPE_OPTIONS } from "../utils/vehicleTypes";
import { isBankTransferMethod, SPIRES_BANK_DETAILS } from "../utils/bankDetails";
import { depositStillDuePence, money, paymentSummary, quoteSendState } from "../utils/farePayment";
import { paymentDisplay } from "../utils/paymentDisplay";
import { fromDatetimeLocalValue } from "../utils/bookingDateTime";
import { CompleteJobActions } from "./CompleteJobActions";
import { hasTimedReturn } from "../utils/journeyLegs";

export type FareForm = {
  actualFare: string;
  vehicleType: string;
  paymentMethod: string;
  depositRequired: boolean;
  depositAmount: string;
  pickupLocation: string;
  destination: string;
  pickupTime: string;
  bookingType: string;
  returnPickupLocation: string;
  returnDestination: string;
  returnPickupTime: string;
  passengers?: number | string;
  status: string;
  jobKind?: string;
  invoiceStatus?: string;
};

type Props = {
  bookingId: string;
  form: FareForm;
  onChange: (patch: Partial<Omit<FareForm, "passengers" | "status">> & {
    jobKind?: string;
    invoiceStatus?: string;
  }) => void;
  onWorkflowStatus?: (status: string) => void;
  completionBooking?: Record<string, unknown> | null;
  seedBooking?: Record<string, unknown> | null;
};

type EmailRow = { id: string; kind: string; status: string; at: string };

const issueQuoteFn = httpsCallable(functions, "issueQuote");
const saveQuoteDraftFn = httpsCallable(functions, "saveQuoteDraft");
const sendPaymentRequestFn = httpsCallable(functions, "sendPaymentRequest");
const recordManualPaymentFn = httpsCallable(functions, "recordManualPayment");
const resendQuoteEmailFn = httpsCallable(functions, "resendQuoteEmail");
const retryEmailJobFn = httpsCallable(functions, "retryEmailJob");
const listBookingEmailsFn = httpsCallable(functions, "listBookingEmails");
const setRav4UpgradeStatusFn = httpsCallable(functions, "setRav4UpgradeStatus");

const EMAIL_LABELS: Record<string, string> = {
  quote: "Quote",
  payment_request: "Payment request",
  booking_confirmed: "Confirmation",
  payment_receipt: "Receipt",
  acceptance_customer: "Acceptance",
  acceptance_admin: "Office note",
};

function requestId(): string {
  return `pay${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function sentLabel(value: unknown): string {
  if (!value) return "";
  const raw = value as { toDate?: () => Date };
  const date = raw.toDate ? raw.toDate() : new Date(String(value));
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function QuoteEditor({ bookingId, form, onChange, onWorkflowStatus, completionBooking, seedBooking }: Props) {
  const [booking, setBooking] = useState<any>(null);
  const [paymentLink, setPaymentLink] = useState("");
  const [customerMessage, setCustomerMessage] = useState("");
  const [reissue, setReissue] = useState(false);
  const [payMode, setPayMode] = useState<"later" | "deposit" | "full" | "waive">(form.depositRequired ? "deposit" : "later");
  const [waiveReason, setWaiveReason] = useState("");
  const [panel, setPanel] = useState<"pay" | "record" | "correct" | "">("");
  const [requestKind, setRequestKind] = useState<"balance" | "deposit">("balance");
  const [requestAmount, setRequestAmount] = useState("");
  const [receivedAmount, setReceivedAmount] = useState("");
  const [receivedMethod, setReceivedMethod] = useState(form.paymentMethod || "bank transfer");
  const [receivedDate, setReceivedDate] = useState("");
  const [receivedNote, setReceivedNote] = useState("");
  const [correctTotal, setCorrectTotal] = useState("");
  const [correctReason, setCorrectReason] = useState("");
  const [emails, setEmails] = useState<EmailRow[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const payRequest = useRef(requestId());
  const recordRequest = useRef(requestId());

  useEffect(() => {
    if (seedBooking) {
      setBooking(seedBooking);
      setPaymentLink((current) => current || String(seedBooking.paymentLinkUrl || ""));
      return;
    }
    return onSnapshot(doc(db, "bookings", bookingId), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      setBooking(data);
      setPaymentLink((current) => current || data.paymentLinkUrl || "");
    }, () => setError("Could not refresh this booking. Close and reopen it before recording payment."));
  }, [bookingId, seedBooking]);

  useEffect(() => {
    if (seedBooking) return;
    listBookingEmailsFn({ bookingId })
      .then((res) => setEmails(((res.data as { emails?: EmailRow[] }).emails) || []))
      .catch(() => setEmails([]));
  }, [bookingId, message, seedBooking]);

  const receivedPence = booking?.amountReceivedPence != null
    ? Number(booking.amountReceivedPence)
    : booking?.paymentStatus === "paid"
      ? Math.round(Number(form.actualFare || booking?.actualFare || 0) * 100)
      : 0;
  const summary = paymentSummary(Number(form.actualFare || 0), receivedPence, booking?.paymentStatus);
  const payView = paymentDisplay((booking || {}) as Record<string, unknown>);
  const quoteState = quoteSendState(form.status);
  const canPay = form.status !== "cancelled";
  const depositDue = money(depositStillDuePence(Number(form.depositAmount || 0), receivedPence));
  const outstanding = money(summary.outstandingPence);

  function quotePayload(fare: string) {
    return {
      bookingId,
      normalFarePounds: fare,
      vehicleType: form.vehicleType,
      bookingType: form.bookingType === "return" ? "return" : "one_way",
      pickup: form.pickupLocation,
      destination: form.destination,
      dateTime: form.pickupTime ? fromDatetimeLocalValue(form.pickupTime) : "",
      returnPickupLocation: form.returnPickupLocation,
      returnDestination: form.returnDestination,
      returnPickupTime: form.returnPickupTime ? fromDatetimeLocalValue(form.returnPickupTime) : "",
      paymentRequirement: payMode === "later" || payMode === "waive" ? "later" : "advance",
      paymentDescription: payMode === "deposit" ? "deposit" : "full",
      amountRequestedPounds: payMode === "deposit" ? form.depositAmount : payMode === "full" ? fare : "",
      depositWaived: payMode === "waive",
      depositWaiveReason: payMode === "waive" ? waiveReason : "",
      paymentLinkUrl: paymentLink,
      customerMessage,
      reissue,
      passengers: form.passengers || 1,
    };
  }

  function fareValue(): string {
    const fare = String(form.actualFare || "").replace(/£/g, "").replace(/,/g, "").trim();
    if (!/^\d+(\.\d{1,2})?$/.test(fare)) {
      setError("Enter the agreed fare in pounds, for example 85.00.");
      return "";
    }
    if (payMode === "deposit" && !/^\d+(\.\d{1,2})?$/.test(String(form.depositAmount || "").trim())) {
      setError("Enter the deposit amount.");
      return "";
    }
    if (payMode === "waive" && waiveReason.trim().length < 3) {
      setError("Record a reason before waiving the deposit.");
      return "";
    }
    return fare;
  }

  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (err) {
      setError(getCallableErrorMessage(err));
    } finally {
      setBusy("");
    }
  }

  const latestQuote = booking?.status === "quote_rejected"
    ? "Customer declined this quote. Tick reissue to send an updated version."
    : booking?.quoteEmailStatus === "sent" && booking?.quoteEmailSentAt
    ? `Quote sent ${sentLabel(booking.quoteEmailSentAt)}.`
    : booking?.quoteEmailStatus === "queued"
      ? "Quote queued."
      : "";

  const rav4 = booking?.rav4Upgrade?.requested ? booking.rav4Upgrade : null;
  const rav4Status = String(rav4?.status || "requested");

  return (
    <div className="fare-desk">
      <div className="quote-money-summary" aria-label="Fare figures">
        <div>
          <span>Total agreed fare</span>
          <strong>{payView.fareLabel}</strong>
        </div>
        <div>
          <span>Deposit required</span>
          <strong>{payView.depositRequiredPence > 0 ? payView.money(payView.depositRequiredPence) : "No deposit required"}</strong>
        </div>
        <div>
          <span>Deposit received</span>
          <strong>{payView.money(payView.depositReceivedPence)}</strong>
        </div>
        <div>
          <span>Amount paid</span>
          <strong className={payView.amountPaidPence > 0 ? "is-paid" : ""}>{payView.money(payView.amountPaidPence)}</strong>
        </div>
        <div>
          <span>Amount currently due</span>
          <strong>{payView.fareRecorded ? payView.money(payView.amountCurrentlyDuePence) : payView.fareLabel}</strong>
        </div>
        <div>
          <span>Total outstanding balance</span>
          <strong className={payView.totalOutstandingPence > 0 ? "is-due" : "is-paid"}>{payView.fareRecorded ? payView.money(payView.totalOutstandingPence) : payView.fareLabel}</strong>
          <em className="fare-status">{payView.paymentLabel}</em>
        </div>
        <div>
          <span>Balance after required deposit</span>
          <strong>{payView.fareRecorded ? payView.money(payView.balanceAfterDepositPence) : payView.fareLabel}</strong>
        </div>
      </div>
      {summary.overpaymentPence > 0 ? <p className="fare-note">£{money(summary.overpaymentPence)} is recorded above the agreed fare. It stays in the payment history.</p> : null}
      {booking?.paymentStatus === "refunded" ? <p className="fare-note">This booking is marked refunded. Correct it under More actions if that is wrong.</p> : null}

      <div className="fare-pay-row">
        {completionBooking && !["completed", "cancelled"].includes(String(completionBooking.status || "")) ? (
          <CompleteJobActions
            booking={completionBooking as any}
            leg={hasTimedReturn(completionBooking as any) && String(completionBooking.outboundStatus || "") === "completed" ? "return" : "outbound"}
            onDone={(text) => setMessage(text)}
          />
        ) : null}
        {canPay ? <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => { setPanel(panel === "pay" ? "" : "pay"); setRequestKind("balance"); setRequestAmount(outstanding); payRequest.current = requestId(); }}>Request payment</button> : null}
        {canPay ? <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => { setPanel(panel === "record" ? "" : "record"); setReceivedAmount(""); recordRequest.current = requestId(); }}>Record payment</button> : null}
      </div>

      {panel === "pay" ? (
        <div className="fare-panel">
          <p className="text-sm mb-2">This sends a request. It does not record money received.</p>
          <label className="text-sm block mb-2">
            <input type="radio" checked={requestKind === "balance"} onChange={() => { setRequestKind("balance"); setRequestAmount(outstanding); }} /> Full outstanding balance (£{outstanding})
          </label>
          <label className="text-sm block mb-2">
            <input type="radio" checked={requestKind === "deposit"} onChange={() => { setRequestKind("deposit"); setRequestAmount(depositDue); }} /> Deposit or other amount
          </label>
          <label className="text-sm">Amount (£)
            <input className="form-input" value={requestAmount} onChange={(e) => setRequestAmount(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary mt-2" disabled={Boolean(busy)} onClick={() => run("paymail", async () => {
            const res = await sendPaymentRequestFn({
              bookingId,
              amountRequestedPounds: requestAmount,
              paymentDescription: requestKind === "deposit" ? "deposit" : "full",
              paymentLinkUrl: paymentLink,
              method: form.paymentMethod,
              clientRequestId: payRequest.current,
            });
            const data = res.data as { emailState?: string };
            if (data.emailState === "skipped") setMessage("This request was already sent.");
            else setMessage("Payment request sent. The booking is not marked paid.");
            setPanel("");
          })}>{busy === "paymail" ? "Sending…" : "Send request"}</button>
        </div>
      ) : null}

      {panel === "record" ? (
        <div className="fare-panel fare-panel--grid">
          <label className="text-sm">Amount received (£)
            <input className="form-input" value={receivedAmount} onChange={(e) => setReceivedAmount(e.target.value)} />
          </label>
          <label className="text-sm">Method
            <select className="form-input" value={receivedMethod} onChange={(e) => setReceivedMethod(e.target.value)}>
              {paymentMethods.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}
            </select>
          </label>
          <label className="text-sm">Date
            <input className="form-input" type="date" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} />
          </label>
          <label className="text-sm">Reference or note
            <input className="form-input" value={receivedNote} onChange={(e) => setReceivedNote(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => run("paid", async () => {
            const res = await recordManualPaymentFn({
              bookingId,
              mode: "add",
              amountPounds: receivedAmount,
              method: receivedMethod,
              paidOn: receivedDate,
              note: receivedNote,
              clientRequestId: recordRequest.current,
            });
            const data = res.data as { label?: string; duplicate?: boolean; confirmed?: boolean };
            if (data.confirmed) onWorkflowStatus?.("confirmed");
            setMessage(data.duplicate ? "This payment was already recorded." : `Payment recorded. Status: ${data.label || "updated"}.`);
            setPanel("");
            recordRequest.current = requestId();
          })}>{busy === "paid" ? "Saving…" : "Save payment"}</button>
        </div>
      ) : null}

      <div className="fare-controls">
        <label className="text-sm">Agreed fare (£)
          <input className="form-input" inputMode="decimal" value={form.actualFare || ""} onChange={(e) => onChange({ actualFare: e.target.value })} />
        </label>
        <label className="text-sm">Vehicle class
          <select className="form-input" value={form.vehicleType || ""} onChange={(e) => onChange({ vehicleType: e.target.value })}>
            <option value="">Not specified</option>
            {VEHICLE_TYPE_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
          </select>
        </label>
        <label className="text-sm">Payment method
          <select
            className="form-input"
            value={form.paymentMethod || "cash"}
            onChange={(e) => {
              const paymentMethod = e.target.value;
              onChange({
                paymentMethod,
                ...(paymentMethod === "account"
                  ? { jobKind: "account", invoiceStatus: "unbilled" }
                  : {}),
              });
            }}
          >
            {paymentMethods.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}
          </select>
        </label>
        <label className="text-sm">Payment before confirmation
          <select className="form-input" value={payMode} onChange={(e) => {
            const next = e.target.value as "later" | "deposit" | "full" | "waive";
            setPayMode(next);
            onChange({ depositRequired: next === "deposit", depositAmount: next === "deposit" ? form.depositAmount : "" });
          }}>
            <option value="later">Pay later</option>
            <option value="deposit">Require a deposit</option>
            <option value="full">Full advance payment</option>
            <option value="waive">Waive deposit</option>
          </select>
        </label>
        {payMode === "deposit" ? (
          <label className="text-sm">Deposit amount (£)
            <input className="form-input" inputMode="decimal" value={form.depositAmount || ""} onChange={(e) => onChange({ depositAmount: e.target.value })} />
          </label>
        ) : null}
        {payMode === "waive" ? (
          <label className="text-sm">Waiver reason
            <input className="form-input" value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} />
          </label>
        ) : null}
        <label className="text-sm fare-field--wide">Shift4 payment link
          <input className="form-input" value={paymentLink} onChange={(e) => setPaymentLink(e.target.value)} placeholder="https://" />
        </label>
      </div>
      {booking?.vehicleType === "executive" && booking?.executiveAvailability !== "accepted" ? (
        <p className="text-sm mb-3" style={{ padding: "0.75rem", border: "1px solid #C5A572", background: "#faf8f4" }}>
          Executive Car request. Awaiting availability confirmation. This is not a confirmed booking.
          {booking.executiveFareStatus === "quote_required"
            ? " There is no published fare for this pickup. Agree an individual fixed quote after you accept availability."
            : booking.proposedFarePounds
              ? ` Published fare for this area: £${Number(booking.proposedFarePounds).toFixed(0)}. It is not agreed until you accept availability and send a quote.`
              : ""}
          {" "}Do not send a quote, request payment, or record payment until availability is accepted on the booking.
        </p>
      ) : null}
      {rav4 ? (
        <div className="rav4-panel">
          <div>
            <p className="rav4-panel__title">Toyota RAV4 Hybrid</p>
            <p className="rav4-panel__meta"><span className="rav4-panel__status">{rav4Status.replace(/_/g, " ")}</span>{` · £${Number(rav4.feePounds || 0).toFixed(0)} supplement`}</p>
            <p className="rav4-panel__note">
              {rav4Status === "confirmed"
                ? "Included in the payable total. Reserve the RAV4 for every applicable leg."
                : rav4Status === "substituted_refunded"
                  ? "Upgrade fee refund path recorded. Record the payment refund separately if money was taken."
                  : "Not in the payable total until confirmed."}
            </p>
          </div>
          {rav4Status !== "confirmed" && rav4Status !== "substituted_refunded" ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={Boolean(busy)}
              onClick={async () => {
                setBusy("rav4-confirm");
                setError("");
                try {
                  await setRav4UpgradeStatusFn({ bookingId, action: "confirm" });
                  setMessage("RAV4 reservation confirmed.");
                } catch (err) {
                  setError(getCallableErrorMessage(err) || "Could not confirm the RAV4 upgrade.");
                } finally {
                  setBusy("");
                }
              }}
            >
              Confirm RAV4 reservation
            </button>
          ) : null}
          {rav4Status === "confirmed" ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={Boolean(busy)}
              onClick={async () => {
                setBusy("rav4-refund");
                setError("");
                try {
                  await setRav4UpgradeStatusFn({
                    bookingId,
                    action: "substitution_refund",
                    note: "Different suitable vehicle used after RAV4 confirmation. Refund the upgrade fee.",
                  });
                  setMessage("RAV4 substitution refund recorded. Record any payment refund separately.");
                } catch (err) {
                  setError(getCallableErrorMessage(err) || "Could not record the RAV4 refund path.");
                } finally {
                  setBusy("");
                }
              }}
            >
              Record substitution refund
            </button>
          ) : null}
        </div>
      ) : null}
      <details className="quote-section">
        <summary>Fare guidance</summary>
        <p className="text-xs text-gray-600">Published airport prices are for Oxford only. Quote Abingdon, Kidlington, Witney, Bicester, Didcot and other towns separately. Do not change a fare that has already been agreed.{booking?.sohoSuggestedFarePounds ? ` Soho Farmhouse suggestion £${Number(booking.sohoSuggestedFarePounds).toFixed(0)}. It does not replace an agreed fare.` : ""}{booking?.estelleSuggestedFarePounds ? ` Estelle Manor suggestion £${Number(booking.estelleSuggestedFarePounds).toFixed(0)}. It does not replace an agreed fare.` : ""}</p>
      </details>
      {isBankTransferMethod(form.paymentMethod) && summary.label !== "Paid" ? (
        <p className="text-xs text-gray-600 mt-2">{SPIRES_BANK_DETAILS.accountName}. Sort code {SPIRES_BANK_DETAILS.sortCode}. Account {SPIRES_BANK_DETAILS.accountNumber}. The booking number is the reference.</p>
      ) : null}

      <label className="text-sm mt-3 block">Message for the customer (optional)
        <input className="form-input" value={customerMessage} onChange={(e) => setCustomerMessage(e.target.value)} />
      </label>
      {latestQuote ? <p className="text-sm mt-2">{latestQuote}</p> : null}
      {quoteState.reason ? <p className="text-sm mt-2">{quoteState.reason}</p> : null}
      {quoteState.reissue ? (
        <label className="text-sm mt-2" style={{ display: "flex", gap: "0.4rem" }}>
          <input type="checkbox" checked={reissue} onChange={(e) => setReissue(e.target.checked)} />
          Send an updated quote. The previous quote link will stop working.
        </label>
      ) : null}
      {error ? <p role="alert" className="text-sm mt-2" style={{ color: "#b91c1c" }}>{error}</p> : null}
      {message ? <p role="status" className="text-sm mt-2" style={{ color: "#166534" }}>{message}</p> : null}

      <div className="quote-actions">
        <p className="fare-mail-note">Saving the booking does not email the customer. Send quote emails {booking?.email || booking?.hirerEmail || "the address on this booking, once one is saved"}.</p>
        <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => run("draft", async () => {
          const fare = fareValue();
          if (!fare) return;
          const res = await saveQuoteDraftFn(quotePayload(fare));
          const data = res.data as { formatted?: { final: string } };
          if (data.formatted?.final) onChange({ actualFare: data.formatted.final.replace(/£/g, "").replace(/,/g, "") });
          setMessage("Draft saved. The customer was not emailed.");
        })}>{busy === "draft" ? "Saving…" : "Save draft"}</button>
        {(quoteState.send || (quoteState.reissue && reissue)) ? (
          <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => run("send", async () => {
            const fare = fareValue();
            if (!fare) return;
            const res = await issueQuoteFn(quotePayload(fare));
            const data = res.data as { formatted?: { final: string }; emailState?: string; version?: number };
            if (data.formatted?.final) onChange({ actualFare: data.formatted.final.replace(/£/g, "").replace(/,/g, "") });
            onWorkflowStatus?.("awaiting_customer_confirmation");
            if (data.emailState === "failed" || data.emailState === "skipped") {
              setError(data.emailState === "skipped"
                ? "The quote was saved. This booking has no email address, so call the customer."
                : "The quote was saved, but the email could not be queued. Use Email history to retry.");
            } else {
              setMessage(`Quote version ${data.version} sent.`);
              setReissue(false);
            }
          })}>{busy === "send" ? "Sending…" : quoteState.reissue ? "Send updated quote" : "Send quote"}</button>
        ) : null}
      </div>

      <details className="quote-section">
        <summary>Payment history</summary>
        {Array.isArray(booking?.paymentEntries) && booking.paymentEntries.length > 0 ? (
          <ul className="quote-history">
            {booking.paymentEntries.map((entry: { clientRequestId?: string; amountPence?: number; method?: string; kind?: string; recordedAt?: unknown; createdAt?: unknown; at?: unknown; collectedBy?: string; holder?: string; paymentRecipient?: string; note?: string }, index: number) => (
              <li key={entry.clientRequestId || index}>
                <span>£{money(Number(entry.amountPence) || 0)}</span>
                <span>{entry.method || entry.kind || "Payment"}</span>
                <span>{sentLabel(entry.recordedAt || entry.createdAt || entry.at)}</span>
                <span>{entry.collectedBy || entry.holder || entry.paymentRecipient || ""}</span>
                {entry.note ? <span>{entry.note}</span> : null}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm">No payment records on this booking yet.</p>}
      </details>

      <details className="quote-section">
        <summary>Email history</summary>
        {emails.length === 0 ? <p className="text-sm">No quote or payment emails yet.</p> : (
          <ul className="text-sm">
            {emails.map((row) => (
              <li key={row.id} className="flex flex-wrap gap-2 items-center py-1">
                <span>{EMAIL_LABELS[row.kind] || "Email"}</span>
                <span>{row.status}</span>
                <span>{row.at ? sentLabel(row.at) : ""}</span>
                {row.status === "failed" ? (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy)} onClick={() => run("retry", async () => {
                    const res = await retryEmailJobFn({ jobId: row.id });
                    const data = res.data as { retried?: number };
                    setMessage(data.retried ? "That email was queued again." : "That email could not be retried.");
                  })}>Retry</button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </details>

      <details className="quote-section">
        <summary>More actions</summary>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy) || !booking?.quoteIssuedVersion} onClick={() => run("resend", async () => {
            await resendQuoteEmailFn({ bookingId });
            setMessage("The current quote was resent. The price was not changed.");
          })}>Resend quote</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanel(panel === "correct" ? "" : "correct")}>Correct a payment</button>
        </div>
        {panel === "correct" ? (
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            <p className="text-sm md:col-span-2">This replaces the recorded total and keeps the previous figure in the audit. Use it for a reversal or a mistake. It does not delete the history.</p>
            <label className="text-sm">Corrected total received (£)
              <input className="form-input" value={correctTotal} onChange={(e) => setCorrectTotal(e.target.value)} />
            </label>
            <label className="text-sm">Reason
              <input className="form-input" value={correctReason} onChange={(e) => setCorrectReason(e.target.value)} />
            </label>
            <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => run("correct", async () => {
              const res = await recordManualPaymentFn({
                bookingId,
                mode: "correct",
                amountPounds: correctTotal,
                reason: correctReason,
                method: receivedMethod,
                clientRequestId: requestId(),
              });
              const data = res.data as { label?: string };
              setMessage(`Payment total corrected. Status: ${data.label || "updated"}.`);
              setPanel("");
            })}>Save correction</button>
          </div>
        ) : null}
      </details>
    </div>
  );
}
