const ALLOWED_AFTER_FINALISE = new Set(["payment", "complete_closeout"]);

/** Shared Family and driver guard. Timing that underpins a finalised charge cannot be rewritten here. */
export function finalisedChargesBlock(booking: Record<string, unknown>, leg: string, action: string): string {
  if (booking[leg + "ChargesFinalisedAt"] && !ALLOWED_AFTER_FINALISE.has(action)) {
    return "Charges are finalised. Ask the office to correct the timing record.";
  }
  return "";
}

export function timingPatchTouchesMoney(patch: Record<string, unknown>): boolean {
  return ["actualFare", "amountReceivedPence", "paymentStatus", "additionalCharges", "outstandingPence", "paymentEntries"]
    .some((key) => Object.prototype.hasOwnProperty.call(patch, key));
}

const COMPLETED_JOURNEY_KEYS = [
  "pickupTime", "dateTime", "pickupLocation", "destination", "hirerName", "hirerPhone",
  "vehicleType", "driverId", "returnDriverId", "vehicleId", "returnVehicleId", "flightNumber", "notes",
];

const OUTBOUND_TIMING_KEYS = [
  "outboundDriverReadyAt", "outboundPassengerReadyAt", "outboundPassengerOnboardAt", "outboundDepartedAt", "outboundDelayCause",
];
const RETURN_TIMING_KEYS = [
  "returnDriverReadyAt", "returnPassengerReadyAt", "returnPassengerOnboardAt", "returnDepartedAt", "returnDelayCause",
];

function fieldChanged(before: Record<string, unknown>, after: Record<string, unknown>, key: string): boolean {
  return String(before[key] ?? "") !== String(after[key] ?? "");
}

/** Restore completed journey details or finalised timing after an unauthorised client write. */
export function unauthorisedCompletedOrFinalisedPatch(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!before) return null;
  const patch: Record<string, unknown> = {};
  if (String(before.status || "") === "completed") {
    for (const key of COMPLETED_JOURNEY_KEYS) {
      if (fieldChanged(before, after, key)) patch[key] = before[key] === undefined ? null : before[key];
    }
  }
  if (before.outboundChargesFinalisedAt) {
    for (const key of OUTBOUND_TIMING_KEYS) {
      if (fieldChanged(before, after, key)) patch[key] = before[key] === undefined ? null : before[key];
    }
  }
  if (before.returnChargesFinalisedAt) {
    for (const key of RETURN_TIMING_KEYS) {
      if (fieldChanged(before, after, key)) patch[key] = before[key] === undefined ? null : before[key];
    }
  }
  return Object.keys(patch).length ? patch : null;
}

export function completedJourneyBlock(booking: Record<string, unknown>, leg: string, action: string, allowed: string[]): string {
  const done = String(booking[leg + "Status"] || "") === "completed" || String(booking.status || "") === "completed";
  if (done && !allowed.includes(action)) {
    return "This journey is completed. Ask the office to correct it.";
  }
  return "";
}
