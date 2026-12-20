const STAFF_EMAILS = ["spirestaxis24@gmail.com", "hashim@spires.com"];

export function fareValue(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

export function fareChanged(before: Record<string, unknown> | null | undefined, after: Record<string, unknown>): boolean {
  return fareValue(before?.actualFare) !== fareValue(after.actualFare);
}

export function isStaffEmail(email: unknown): boolean {
  return STAFF_EMAILS.includes(String(email || "").trim().toLowerCase());
}

export function unauthorisedClientFareChange(
  authType: string | undefined,
  token: Record<string, unknown> | undefined,
): boolean {
  if (authType !== "USER" && authType !== "user") return false;
  if (token?.familyJobs === true || token?.driverJobs === true) return true;
  return !isStaffEmail(token?.email);
}

export function unauthorisedClientCorrection(
  authType: string | undefined,
  token: Record<string, unknown> | undefined,
): boolean {
  return unauthorisedClientFareChange(authType, token);
}
