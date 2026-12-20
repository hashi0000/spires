function money(pence: number): string {
  return "£" + (Math.max(0, Math.round(pence)) / 100).toFixed(2);
}

function farePenceOf(booking: Record<string, unknown>): number {
  const extras = Array.isArray(booking.additionalCharges)
    ? (booking.additionalCharges as Array<{ amountPence?: number }>).reduce((sum, row) => sum + Math.max(0, Math.round(Number(row && row.amountPence) || 0)), 0)
    : 0;
  const quote = booking.issuedQuote && typeof booking.issuedQuote === "object" ? booking.issuedQuote as Record<string, unknown> : null;
  const base = quote && Number.isFinite(Number(quote.finalFarePence))
    ? Math.max(0, Math.round(Number(quote.finalFarePence)))
    : (Number.isFinite(Number(booking.actualFare)) ? Math.max(0, Math.round(Number(booking.actualFare) * 100)) : 0);
  return base + extras;
}

function depositRequiredPreview(booking: Record<string, unknown>): number {
  if (booking.depositWaived === true || String(booking.depositStatus || "") === "waived" || booking.depositRequired !== true) return 0;
  return Math.max(0, Math.round((Number(booking.depositAmount) || 0) * 100));
}

export function paymentDisplay(booking: Record<string, unknown>) {
  const farePence = farePenceOf(booking);
  const fareRecorded = farePence > 0;
  const recordedPaidPence = Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0));
  const amountPaidPence = String(booking.depositStatus || "") === "paid" && depositRequiredPreview(booking) > recordedPaidPence
    ? depositRequiredPreview(booking)
    : recordedPaidPence;
  const waived = booking.depositWaived === true || String(booking.depositStatus || "") === "waived";
  const depositRequiredPence = !waived && booking.depositRequired === true
    ? Math.max(0, Math.round((Number(booking.depositAmount) || 0) * 100))
    : 0;
  const depositReceivedPence = depositRequiredPence > 0
    ? (String(booking.depositStatus || "") === "paid" ? depositRequiredPence : Math.min(depositRequiredPence, amountPaidPence))
    : 0;
  const totalOutstandingPence = fareRecorded ? Math.max(0, farePence - amountPaidPence) : 0;
  const depositStillDue = Math.max(0, depositRequiredPence - depositReceivedPence);
  const status = String(booking.status || booking.adminStatus || booking.customerStatus || "");
  const awaiting = ["pending", "awaiting_customer_confirmation", "customer_accepted", "quote_rejected"].includes(status)
    || (Number(booking.quoteIssuedVersion || 0) === 0 && (booking.guestRequest === true || booking.source === "website" || booking.source === "customer_app"));
  const fareLabel = fareRecorded ? money(farePence) : awaiting ? "Awaiting Quotation" : "Fare Not Set";
  return {
    fareRecorded,
    fareLabel,
    farePence,
    depositRequiredPence,
    depositReceivedPence,
    amountPaidPence,
    amountCurrentlyDuePence: !fareRecorded ? 0 : depositStillDue > 0 ? Math.min(totalOutstandingPence, depositStillDue) : totalOutstandingPence,
    totalOutstandingPence,
    balanceAfterDepositPence: fareRecorded ? Math.max(0, totalOutstandingPence - depositStillDue) : 0,
    fullyPaid: fareRecorded && totalOutstandingPence <= 0,
    paymentLabel: !fareRecorded ? fareLabel : fareRecorded && totalOutstandingPence <= 0 ? "Fully paid" : amountPaidPence > 0 ? "Part paid" : "Unpaid",
    money,
  };
}
