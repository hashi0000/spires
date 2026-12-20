import { agreedFarePence, depositAmountPence, effectiveReceivedPence } from "../paymentAmount";

export type PaymentDisplay = {
  fareRecorded: boolean;
  fareLabel: string;
  farePence: number;
  depositRequiredPence: number;
  depositReceivedPence: number;
  amountPaidPence: number;
  amountCurrentlyDuePence: number;
  totalOutstandingPence: number;
  balanceAfterDepositPence: number;
  fullyPaid: boolean;
  paymentLabel: string;
};

function money(pence: number): string {
  return "£" + (Math.max(0, Math.round(pence)) / 100).toFixed(2);
}

function depositReceivedPence(booking: Record<string, unknown>, required: number): number {
  if (!(required > 0)) return 0;
  const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries as Array<Record<string, unknown>> : [];
  const tagged = entries.reduce((sum, entry) => {
    if (!entry || entry.mode === "remove") return sum;
    const deposit = entry.kind === "deposit" || String(entry.clientRequestId || "").startsWith("deposit-");
    return deposit ? sum + Math.max(0, Math.round(Number(entry.amountPence) || 0)) : sum;
  }, 0);
  if (tagged > 0) return Math.min(required, tagged);
  if (String(booking.depositStatus || "") === "paid") return required;
  return Math.min(required, Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0)));
}

function awaitingQuotation(booking: Record<string, unknown>): boolean {
  const status = String(booking.status || booking.adminStatus || booking.customerStatus || "");
  return ["pending", "awaiting_customer_confirmation", "customer_accepted", "quote_rejected"].includes(status)
    || Number(booking.quoteIssuedVersion || 0) === 0 && (booking.guestRequest === true || booking.source === "website" || booking.source === "customer_app");
}

/** Shared payment meanings. An unpaid deposit is never deducted from the outstanding balance. */
export function paymentDisplay(booking: Record<string, unknown>): PaymentDisplay {
  const farePence = agreedFarePence(booking);
  const fareRecorded = farePence > 0;
  const amountPaidPence = effectiveReceivedPence(booking);
  const waived = booking.depositWaived === true || String(booking.depositStatus || "") === "waived";
  const depositRequiredPence = waived ? 0 : depositAmountPence(booking);
  const depositReceived = depositReceivedPence(booking, depositRequiredPence);
  const totalOutstandingPence = fareRecorded ? Math.max(0, farePence - amountPaidPence) : 0;
  const depositStillDue = Math.max(0, depositRequiredPence - depositReceived);
  const amountCurrentlyDuePence = !fareRecorded
    ? 0
    : depositStillDue > 0
      ? Math.min(totalOutstandingPence, depositStillDue)
      : totalOutstandingPence;
  const balanceAfterDepositPence = fareRecorded ? Math.max(0, totalOutstandingPence - depositStillDue) : 0;
  const fullyPaid = fareRecorded && totalOutstandingPence <= 0;
  const fareLabel = fareRecorded ? money(farePence) : awaitingQuotation(booking) ? "Awaiting Quotation" : "Fare Not Set";
  let paymentLabel = "Unpaid";
  if (!fareRecorded) paymentLabel = fareLabel;
  else if (fullyPaid) paymentLabel = "Fully paid";
  else if (amountPaidPence > 0) paymentLabel = "Part paid";
  return {
    fareRecorded,
    fareLabel,
    farePence,
    depositRequiredPence,
    depositReceivedPence: depositReceived,
    amountPaidPence,
    amountCurrentlyDuePence,
    totalOutstandingPence,
    balanceAfterDepositPence,
    fullyPaid,
    paymentLabel,
  };
}

export function paymentDisplayRows(booking: Record<string, unknown>): Array<{ label: string; value: string }> {
  const view = paymentDisplay(booking);
  const rows = [
    { label: "Total agreed fare", value: view.fareLabel },
    { label: "Deposit required", value: view.depositRequiredPence > 0 ? money(view.depositRequiredPence) : "No deposit required" },
    { label: "Deposit received", value: money(view.depositReceivedPence) },
    { label: "Amount paid", value: money(view.amountPaidPence) },
    { label: "Amount currently due", value: view.fareRecorded ? money(view.amountCurrentlyDuePence) : view.fareLabel },
    { label: "Total outstanding balance", value: view.fareRecorded ? money(view.totalOutstandingPence) : view.fareLabel },
    { label: "Balance after required deposit", value: view.fareRecorded ? money(view.balanceAfterDepositPence) : view.fareLabel },
  ];
  return rows;
}
