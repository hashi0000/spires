import { collectionMode } from "./bookings/collectionMode";
import { agreedFarePence, depositAmountPence, effectiveReceivedPence } from "./paymentAmount";
import { proposeTimedHireCharge } from "./timedHire";
import { proposeWaitingCharge } from "./airportWaitingPolicy";
import { jobPosition, type StaffEarningInput } from "./staffEarnings";

const HUB_TIMING_SUFFIX: Record<string, string> = {
  driver_ready: "DriverReadyAt",
  passenger_ready: "PassengerReadyAt",
  onboard: "PassengerOnboardAt",
  departed: "DepartedAt",
};

/** Field written by Driver Hub for a collection mark. Empty when the action is not a timing mark. */
export function driverHubTimingField(action: string, leg: "outbound" | "return"): string {
  const suffix = HUB_TIMING_SUFFIX[action];
  return suffix ? leg + suffix : "";
}

function londonDay(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/** Collection marks are for the journey day, or from six hours before a timed pickup. */
export function hubTimingWindowBlock(booking: Record<string, any>, leg: "outbound" | "return", now = Date.now()): string {
  const raw = leg === "return"
    ? (booking.returnPickupTime || booking.returnDateTime || booking.returnArrivalDate || booking.returnDate)
    : (booking.pickupTime || booking.dateTime || booking.arrivalDate);
  const text = String(raw || "").trim();
  if (!text) return "A journey date is required before recording collection times.";
  const today = londonDay(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return text <= today ? "" : "Collection times can be recorded on the journey day, or within six hours of pickup.";
  }
  const instant = new Date(text);
  if (Number.isNaN(instant.getTime())) return "A journey date is required before recording collection times.";
  if (londonDay(instant.getTime()) <= today) return "";
  if (instant.getTime() - now <= 6 * 60 * 60 * 1000) return "";
  return "Collection times can be recorded on the journey day, or within six hours of pickup.";
}

export function assignedLegs(booking: Record<string, any>, driverId: string): string[] {
  return [booking.driverId === driverId ? "outbound" : "", booking.returnDriverId === driverId ? "return" : ""].filter(Boolean);
}

export function hasReturnLeg(booking: Record<string, any>): boolean {
  if (booking.bookingType === "return" || booking.returnTrip === true || booking.openReturn === true) return true;
  if (booking.returnPickupLocation && booking.returnDestination) return true;
  return Boolean(booking.returnPickupTime || booking.returnDateTime);
}

export type DriverPaymentLine = { label: string; value: string; prominent?: boolean };

export type DriverPaymentSummary = {
  kind: "collect" | "paid" | "account" | "office";
  amountToCollectPence: number | null;
  outstandingPence: number;
  paymentMethod: string;
  title: string;
  detail: string;
  scheduleKnown: boolean;
  lines: DriverPaymentLine[];
};

function schedulePounds(booking: Record<string, any>, leg: string): number | null {
  const key = leg === "return" ? "dueOnReturn" : "dueOnOutbound";
  const raw = booking[key];
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function moneyLabel(pence: number): string {
  return "£" + (pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function depositReceivedPence(booking: Record<string, any>): number {
  const required = depositAmountPence(booking);
  if (!(required > 0)) return 0;
  const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
  const tagged = entries.reduce((sum: number, entry: any) => {
    if (!entry || entry.mode === "remove") return sum;
    const taggedDeposit = entry.kind === "deposit" || String(entry.clientRequestId || "").startsWith("deposit-");
    return taggedDeposit ? sum + Math.max(0, Math.round(Number(entry.amountPence) || 0)) : sum;
  }, 0);
  if (tagged > 0) return Math.min(required, tagged);
  if (String(booking.depositStatus || "") === "paid") return required;
  return Math.min(required, Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0)));
}

function paymentLines(booking: Record<string, any>, summary: Omit<DriverPaymentSummary, "lines">): DriverPaymentLine[] {
  const lines: DriverPaymentLine[] = [];
  const fare = agreedFarePence(booking);
  if (fare > 0) lines.push({ label: "Total agreed fare", value: moneyLabel(fare) });
  else lines.push({ label: "Total agreed fare", value: String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set" });
  if (summary.kind === "account") {
    lines.push({ label: "Account booking", value: "No payment to collect", prominent: true });
    return lines;
  }
  if (summary.kind === "paid") {
    const requiredPaid = depositAmountPence(booking);
    const receivedPaid = depositReceivedPence(booking);
    lines.push({ label: "Deposit required", value: requiredPaid > 0 ? moneyLabel(requiredPaid) : "No deposit required" });
    lines.push({ label: "Deposit received", value: moneyLabel(receivedPaid) });
    lines.push({ label: "Amount paid", value: moneyLabel(effectiveReceivedPence(booking)) });
    lines.push({ label: "Amount currently due", value: moneyLabel(0) });
    lines.push({ label: "Total outstanding balance", value: moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking))) });
    lines.push({ label: "Balance after required deposit", value: moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking))) });
    lines.push(summary.outstandingPence > 0
      ? { label: "Balance to collect", value: "No payment to collect on this leg", prominent: true }
      : { label: "Fully paid", value: "No payment to collect", prominent: true });
    return lines;
  }
  const required = depositAmountPence(booking);
  const received = depositReceivedPence(booking);
  if (required <= 0) lines.push({ label: "Deposit required", value: "No deposit required" });
  else {
    lines.push({ label: "Deposit required", value: moneyLabel(required) });
    lines.push({ label: "Deposit received", value: moneyLabel(received) });
  }
  lines.push({ label: "Amount paid", value: moneyLabel(effectiveReceivedPence(booking)) });
  const fareMissingLabel = String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set";
  lines.push({ label: "Total outstanding balance", value: fare > 0 ? moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking))) : fareMissingLabel });
  const depositStillDue = Math.max(0, required - received);
  lines.push({ label: "Balance after required deposit", value: fare > 0 ? moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking) - depositStillDue)) : fareMissingLabel });
  if (summary.kind === "office" || summary.amountToCollectPence == null) {
    lines.push({ label: "Amount currently due", value: fare > 0 ? "Check with the office" : (String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set") });
    return lines;
  }
  lines.push({ label: "Amount currently due", value: moneyLabel(summary.amountToCollectPence), prominent: true });
  return lines;
}

/** Leg payment summary shared by Driver Hub and Family Jobs. */
export function driverPaymentSummary(booking: Record<string, any>, leg: "outbound" | "return"): DriverPaymentSummary {
  booking = { ...booking, ...(booking.acceptedServiceTerms || {}) };
  const method = String(booking.paymentMethod || "").trim();
  const methodKey = method.toLowerCase();
  const farePence = agreedFarePence(booking);
  const outstandingPence = Math.max(0, farePence - effectiveReceivedPence(booking));
  const receivedKnown = booking.amountReceivedPence !== undefined && booking.amountReceivedPence !== null && String(booking.amountReceivedPence).trim() !== "";
  const statusPaid = String(booking.paymentStatus || "").toLowerCase() === "paid";
  const paid = farePence > 0 && (outstandingPence <= 0 || (statusPaid && !receivedKnown));

  const finish = (summary: Omit<DriverPaymentSummary, "lines">): DriverPaymentSummary => ({ ...summary, lines: paymentLines(booking, summary) });

  if (methodKey === "account" || methodKey === "on account" || methodKey === "invoice") {
    return finish({
      kind: "account",
      amountToCollectPence: 0,
      outstandingPence,
      paymentMethod: method || "account",
      title: "On account — no payment to collect",
      detail: "This is an invoiced job. Complete the journey without collecting payment.",
      scheduleKnown: true,
    });
  }

  if (!(farePence > 0)) {
    return finish({
      kind: "office",
      amountToCollectPence: null,
      outstandingPence: 0,
      paymentMethod: method,
      title: String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set",
      detail: "No fare has been recorded. Check with the office before collecting payment.",
      scheduleKnown: false,
    });
  }

  if (paid) {
    return finish({
      kind: "paid",
      amountToCollectPence: 0,
      outstandingPence: 0,
      paymentMethod: method,
      title: "Already paid",
      detail: "Nothing remains due on this booking.",
      scheduleKnown: true,
    });
  }

  const schedule = schedulePounds(booking, leg);
  const legExtras = (Array.isArray(booking.additionalCharges) ? booking.additionalCharges : [])
    .filter((row: any) => row && (row.leg === leg || row.id === "trip-time-" + leg))
    .reduce((sum: number, row: any) => sum + Math.max(0, Math.round(Number(row.amountPence) || 0)), 0);
  const legReceived = (Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [])
    .filter((row: any) => row && row.leg === leg && row.mode === "add")
    .reduce((sum: number, row: any) => sum + Math.max(0, Math.round(Number(row.amountPence) || 0)), 0);

  if (schedule != null) {
    const amount = Math.min(outstandingPence, Math.max(0, Math.round(schedule * 100) + legExtras - legReceived));
    return finish({
      kind: amount > 0 ? "collect" : "paid",
      amountToCollectPence: amount,
      outstandingPence,
      paymentMethod: method,
      title: amount > 0 ? ("Amount to collect on this leg: " + moneyLabel(amount)) : "Already paid",
      detail: [
        method ? ("Agreed payment method: " + method) : "Payment method not recorded.",
        outstandingPence > amount ? ("Booking balance due overall: " + moneyLabel(outstandingPence) + ".") : "",
      ].filter(Boolean).join(" "),
      scheduleKnown: true,
    });
  }

  // One-way with no schedule: the full outstanding is the collect amount.
  if (!hasReturnLeg(booking)) {
    return finish({
      kind: "collect",
      amountToCollectPence: outstandingPence,
      outstandingPence,
      paymentMethod: method,
      title: "Amount to collect on this leg: " + moneyLabel(outstandingPence),
      detail: method ? ("Agreed payment method: " + method) : "Payment method not recorded.",
      scheduleKnown: true,
    });
  }

  // Return booking without an explicit leg schedule — do not invent a split.
  return finish({
    kind: "office",
    amountToCollectPence: null,
    outstandingPence,
    paymentMethod: method,
    title: "Check with the office",
    detail: "This return booking has no agreed amount for this leg. Booking balance due overall: " +
      moneyLabel(outstandingPence) + ". You can still complete the journey.",
    scheduleKnown: false,
  });
}

/** An explicit allowlist: never send quote tokens, audit, ledger or other customer records. */
export function driverBooking(booking: Record<string, any>, driverId: string, bookingId: string): Record<string, any> {
  booking = { ...booking, ...(booking.acceptedServiceTerms || {}) };
  const legs = assignedLegs(booking, driverId);
  if (!legs.length) throw new Error("This trip is not assigned to this driver.");
  const output: Record<string, any> = { id: bookingId, assignedLegs: legs };
  const common = [
    "bookingNumber", "bookingType", "returnTrip", "openReturn", "status", "adminStatus", "revision",
    "hirerName", "passengerName", "hirerPhone", "vehicleType", "rav4UpgradeStatus", "passengers", "luggage", "luggagePieces",
    "specialRequirements",
    "executiveAvailability", "waitingPolicyVersion", "paymentStatus", "paymentMethod",
    "amountReceivedPence", "outstandingPence", "actualFare", "additionalCharges", "timedHire",
    "dueOnOutbound", "dueOnReturn",
  ];
  const outbound = [
    "dateTime", "pickupTime", "arrivalDate", "pickupLocation", "pickup", "destination", "stops", "driverId", "vehicleId",
    "flightNumber", "terminal", "landingTime", "airportCollection", "flightDetailsToFollow", "pickupTimeToBeConfirmed",
    "collectionArrangement", "collectionLocationKind",
    "collectionLocation", "assistanceNote", "landingStatus", "verifiedLandingAt", "verifiedLandingSource",
    "outboundStatus", "outboundCompletedAt", "outboundDriverReadyAt", "outboundPassengerReadyAt",
    "outboundPassengerOnboardAt", "outboundDepartedAt", "outboundJobStartedAt", "outboundPaymentOutcome",
  ];
  const returning = [
    "returnDateTime", "returnPickupTime", "returnDate", "returnArrivalDate", "returnPickupLocation", "returnDestination", "returnStops",
    "returnDriverId", "returnVehicleId", "returnFlightNumber", "returnTerminal", "returnLandingTime", "returnAirportCollection",
    "returnFlightDetailsToFollow", "returnTimeToBeConfirmed",
    "returnCollectionArrangement", "returnCollectionLocationKind", "returnCollectionLocation",
    "returnAssistanceNote", "returnLandingStatus", "returnVerifiedLandingAt", "returnVerifiedLandingSource",
    "returnStatus", "returnCompletedAt", "returnDriverReadyAt", "returnPassengerReadyAt",
    "returnPassengerOnboardAt", "returnDepartedAt", "returnJobStartedAt", "returnPaymentOutcome",
  ];
  for (const key of common.concat(legs.includes("outbound") ? outbound : [], legs.includes("return") ? returning : [])) {
    if (booking[key] !== undefined) output[key] = booking[key];
  }
  if (!output.rav4UpgradeStatus && booking.rav4Upgrade && booking.rav4Upgrade.status) {
    output.rav4UpgradeStatus = booking.rav4Upgrade.status;
  }
  if (legs.includes("return") && !output.returnAssistanceNote && booking.assistanceNote) {
    output.returnAssistanceNote = booking.assistanceNote;
  }
  output.finalFarePence = agreedFarePence(booking);
  output.receivedPence = effectiveReceivedPence(booking);
  output.outstandingPence = Math.max(0, output.finalFarePence - output.receivedPence);
  for (const leg of legs) {
    output[leg + "ChargesFinalisedAt"] = booking[leg + "ChargesFinalisedAt"] || null;
    output[leg + "ExcludedMinutes"] = booking[leg + "ExcludedMinutes"] || 0;
    output[leg === "return" ? "returnCollectionMode" : "collectionMode"] = collectionMode(booking, leg as "outbound" | "return");
    const summary = driverPaymentSummary(booking, leg as "outbound" | "return");
    output[leg + "PaymentSummary"] = summary;
    output[leg + "AmountToCollectPence"] = summary.amountToCollectPence;
    output[leg + "CollectUnknown"] = summary.kind === "office";
  }
  const ownRows = (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : [])
    .filter((row: StaffEarningInput) => row && row.staffId === driverId);
  const own = ownRows.length ? jobPosition({ farePence: output.finalFarePence, staff: ownRows }) : null;
  output.ownEarnings = {
    pending: !own || own.pending,
    earningsPence: own && !own.pending ? own.staffEarningsPence : null,
    collectedPence: own ? own.lines.reduce((sum, row) => sum + Math.round(row.collectedPence || 0), 0) : 0,
    owedToStaffPence: own && !own.pending ? own.outstandingStaffPence : null,
    owedToCompanyPence: own && !own.pending ? own.owedBackPence : null,
  };
  return output;
}

export function tripCharge(booking: Record<string, any>, leg: string): number {
  booking = { ...booking, ...(booking.acceptedServiceTerms || {}) };
  if (booking.timedHire) {
    return proposeTimedHireCharge({
      ...booking.timedHire,
      driverArrivedAt: booking[leg + "DriverReadyAt"],
      completedAt: booking[leg + "CompletedAt"],
      excludedMinutes: booking[leg + "ExcludedMinutes"],
    }).proposedPounds;
  }
  if (!(leg === "return" ? booking.returnAirportCollection : booking.airportCollection)) return 0;
  const prefix = leg === "return" ? "return" : "";
  const prop = (name: string) => booking[prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name];
  return proposeWaitingCharge({
    waitingPolicyVersion: booking.waitingPolicyVersion,
    collectionArrangement: prop("collectionArrangement"),
    collectionLocationKind: prop("collectionLocationKind"),
    landingStatus: prop("landingStatus"),
    verifiedLandingAt: prop("verifiedLandingAt"),
    bookedCollectionAt: leg === "return" ? booking.returnPickupTime || booking.returnDateTime : booking.pickupTime || booking.dateTime,
    driverReadyAt: booking[leg + "DriverReadyAt"],
    passengerReadyAt: booking[leg + "PassengerReadyAt"],
  }).proposedPounds;
}
