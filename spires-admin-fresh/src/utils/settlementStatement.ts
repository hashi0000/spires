import { formatPence } from "./companyFinance";

type StatementLine = {
  date?: string;
  bookingNumber?: string;
  leg?: string;
  description?: string;
  earningsPence?: number | null;
};

export type SettlementStatement = {
  reference?: string;
  month?: string;
  legalName?: string;
  status?: string;
  selfBilled?: boolean;
  farePence?: number | null;
  earningsPence?: number | null;
  collectedPence?: number | null;
  cashCollectedPence?: number | null;
  adjustmentPence?: number | null;
  previousBalancePence?: number | null;
  payablePence?: number | null;
  duePence?: number | null;
  paidPence?: number | null;
  lines?: StatementLine[];
  payments?: { amountPence?: number; paidOn?: string }[];
};

const money = (value: unknown) => value == null || value === "" ? "Not recorded" : formatPence(Number(value) || 0);

/** Printable settlement statement using the office colours. It is not a payslip unless self-billing was agreed. */
export function settlementStatementHtml(row: SettlementStatement, staffName: string): string {
  const title = row.selfBilled ? "Self-billed settlement statement" : "Staff earnings settlement";
  const lines = (row.lines || []).map((line) => `<tr><td>${line.date || ""}</td><td>${line.bookingNumber || ""} ${line.leg || ""}</td><td>${line.description || ""}</td><td style="text-align:right">${money(line.earningsPence)}</td></tr>`).join("");
  const paidOn = (row.payments || []).map((payment) => payment.paidOn).filter(Boolean).join(", ");
  return `<!doctype html><html><body style="font-family:Georgia,serif;color:#0b1f3a;margin:32px">
    <p style="letter-spacing:.12em;color:#8a6a2f;margin:0">SPIRES TAXIS LTD</p>
    <h1 style="margin:8px 0">${title}</h1>
    <p>Oxford City Council licensed private hire operator. Operator number 55.</p>
    <p>${row.legalName || staffName}<br>Period ${row.month || ""}<br>Reference ${row.reference || ""}</p>
    <table style="width:100%;border-collapse:collapse" cellpadding="6"><thead><tr><th align="left">Date</th><th align="left">Job</th><th align="left">Journey</th><th align="right">Earnings</th></tr></thead><tbody>${lines}</tbody></table>
    <p>Gross earnings ${money(row.earningsPence)}<br>Collected directly ${money(row.collectedPence ?? row.cashCollectedPence)}<br>Adjustments ${money(row.adjustmentPence)}<br>Previous balance ${money(row.previousBalancePence)}<br>Amount payable ${money(row.payablePence ?? row.duePence)}</p>
    <p>Status ${row.status || "Not recorded"}${paidOn ? `. Payment date ${paidOn}` : ""}. Paid ${money(row.paidPence)}.</p>
    <p>${row.selfBilled ? "Issued under the agreed self-billing arrangement." : "This is a settlement statement. It is not a tax invoice, a self-billed invoice or a payslip."}</p>
  </body></html>`;
}
