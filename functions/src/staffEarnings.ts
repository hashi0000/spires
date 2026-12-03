/** Job earnings. A missing decision stays pending and is never stored as zero. */

export type EarnMode = "pending" | "fixed" | "percent" | "spires_retains" | "hourly" | "daily" | "full_fare" | "manual" | "month_end";

export type StaffEarningInput = {
  staffId: string;
  role: "driver" | "pa";
  leg?: string;
  mode: EarnMode;
  amountPence?: number | null;
  percent?: number | null;
  hours?: number | null;
  ratePence?: number | null;
  collectedPence?: number;
  paidPence?: number;
};

export function earningPence(farePence: number, row: StaffEarningInput): number | null {
  const fare = Math.round(farePence);
  switch (row.mode) {
    case "pending":
    case "month_end":
      return null;
    case "fixed":
    case "manual":
      return row.amountPence == null ? null : Math.round(row.amountPence);
    case "percent":
      return row.percent == null ? null : Math.round(fare * Number(row.percent) / 100);
    case "spires_retains":
      return row.amountPence == null ? null : fare - Math.round(row.amountPence);
    case "hourly":
    case "daily":
      if (row.hours == null || row.ratePence == null) return null;
      return Math.round(Number(row.hours) * Number(row.ratePence));
    case "full_fare":
      return fare;
    default:
      return null;
  }
}

export function jobPosition(input: { farePence: number; spiresReceivedPence?: number; staff: StaffEarningInput[] }) {
  const lines = input.staff.map((row) => {
    const earningsPence = earningPence(input.farePence, row);
    const collected = Math.max(0, Math.round(row.collectedPence || 0));
    const paid = Math.max(0, Math.round(row.paidPence || 0));
    const net = earningsPence == null ? null : earningsPence - collected - paid;
    return {
      ...row,
      earningsPence,
      pending: earningsPence == null,
      owedToStaffPence: net == null ? null : Math.max(0, net),
      owedToCompanyPence: net == null ? null : Math.max(0, -net),
    };
  });
  const pending = lines.length === 0 || lines.some((line) => line.pending);
  const staffEarningsPence = pending ? null : lines.reduce((sum, line) => sum + (line.earningsPence || 0), 0);
  return {
    farePence: Math.round(input.farePence),
    spiresReceivedPence: Math.max(0, Math.round(input.spiresReceivedPence || 0)),
    lines,
    pending,
    staffEarningsPence,
    retainedPence: staffEarningsPence == null ? null : Math.round(input.farePence) - staffEarningsPence,
    outstandingStaffPence: pending ? null : lines.reduce((sum, line) => sum + (line.owedToStaffPence || 0), 0),
    owedBackPence: pending ? null : lines.reduce((sum, line) => sum + (line.owedToCompanyPence || 0), 0),
  };
}

/** Period balance plus an earlier unpaid balance. A negative figure means the staff member owes Spires. */
export function payablePence(periodDuePence: number, previousBalancePence: number): number {
  return Math.round(periodDuePence) + Math.round(previousBalancePence);
}

export function lineKey(bookingId: string, staffId: string, leg: string): string {
  return `${bookingId}:${staffId}:${leg}`;
}

/** Whole-booking earnings attach to the first selected leg so a return is not paid twice. */
export function rowsForLeg(rows: StaffEarningInput[], staffId: string, leg: string, selectedLegs: string[]): StaffEarningInput[] {
  const mine = rows.filter((row) => row.staffId === staffId);
  const specific = mine.filter((row) => (row.leg || "booking") === leg);
  if (specific.length) return specific;
  const whole = mine.filter((row) => !row.leg || row.leg === "booking");
  const first = selectedLegs.slice().sort()[0];
  return leg === first ? whole : [];
}
