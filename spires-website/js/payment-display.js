(function (root) {
  function money(pence) {
    return "£" + (Math.max(0, Math.round(Number(pence) || 0)) / 100).toFixed(2);
  }

  function agreedFarePence(booking) {
    const extras = Array.isArray(booking.additionalCharges)
      ? booking.additionalCharges.reduce(function (sum, row) {
        return sum + Math.max(0, Math.round(Number(row && row.amountPence) || 0));
      }, 0)
      : 0;
    const quote = booking.issuedQuote && typeof booking.issuedQuote === "object" ? booking.issuedQuote : null;
    const base = quote && Number.isFinite(Number(quote.finalFarePence))
      ? Math.max(0, Math.round(Number(quote.finalFarePence)))
      : (Number.isFinite(Number(booking.actualFare)) ? Math.max(0, Math.round(Number(booking.actualFare) * 100)) : 0);
    return base + extras;
  }

  function paymentDisplay(booking) {
    booking = booking || {};
    const farePence = agreedFarePence(booking);
    const fareRecorded = farePence > 0;
    const amountPaidPence = Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0));
    const waived = booking.depositWaived === true || String(booking.depositStatus || "") === "waived";
    const depositRequiredPence = !waived && booking.depositRequired === true
      ? Math.max(0, Math.round((Number(booking.depositAmount) || 0) * 100))
      : 0;
    const depositReceivedPence = depositRequiredPence > 0
      ? (String(booking.depositStatus || "") === "paid" ? depositRequiredPence : Math.min(depositRequiredPence, amountPaidPence))
      : 0;
    const totalOutstandingPence = fareRecorded ? Math.max(0, farePence - amountPaidPence) : 0;
    const depositStillDue = Math.max(0, depositRequiredPence - depositReceivedPence);
    const amountCurrentlyDuePence = !fareRecorded ? 0 : (depositStillDue > 0 ? Math.min(totalOutstandingPence, depositStillDue) : totalOutstandingPence);
    const status = String(booking.status || booking.adminStatus || booking.customerStatus || "");
    const awaiting = ["pending", "awaiting_customer_confirmation", "customer_accepted", "quote_rejected"].indexOf(status) !== -1
      || (Number(booking.quoteIssuedVersion || 0) === 0 && (booking.guestRequest === true || booking.source === "website" || booking.source === "customer_app"));
    const fareLabel = fareRecorded ? money(farePence) : (awaiting ? "Awaiting Quotation" : "Fare Not Set");
    return {
      fareRecorded: fareRecorded,
      fareLabel: fareLabel,
      farePence: farePence,
      depositRequiredPence: depositRequiredPence,
      depositReceivedPence: depositReceivedPence,
      amountPaidPence: amountPaidPence,
      amountCurrentlyDuePence: amountCurrentlyDuePence,
      totalOutstandingPence: totalOutstandingPence,
      balanceAfterDepositPence: fareRecorded ? Math.max(0, totalOutstandingPence - depositStillDue) : 0,
      fullyPaid: fareRecorded && totalOutstandingPence <= 0,
      money: money,
    };
  }

  root.SpiresPaymentDisplay = { paymentDisplay: paymentDisplay, money: money };
})(window);
