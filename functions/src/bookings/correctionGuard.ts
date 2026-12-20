/** A stored correction reason cannot authorise a later, unrelated status change. */
export function freshCorrectionReason(before: Record<string, unknown> | null | undefined, after: Record<string, unknown>): boolean {
  const next = String(after.completionCorrectionReason || "").trim();
  const previous = String(before?.completionCorrectionReason || "").trim();
  return next.length >= 3 && next !== previous;
}
