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
