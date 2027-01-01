import React, { useEffect, useMemo, useState } from "react";
import { addDoc, collection, doc, getDoc, onSnapshot, runTransaction, serverTimestamp, setDoc } from "firebase/firestore";
import type { Register } from "../utils/schoolRegister";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "../utils/firebase";
import { jobPosition, rowsForLeg, type StaffEarningInput } from "../utils/staffEarnings";
import { bookingMoney } from "../utils/bookingMoney";
import { advertisingJobs, summariseAdvertising } from "../utils/advertisingProfit";
import { settlementStatementHtml } from "../utils/settlementStatement";
import {
  EXPENSE_CATEGORIES,
  KNOWN_COMPANY_RECORDS,
  JourneyLine,
  breakEvenPercent,
  commissionOnFare,
  expenseAffectsTotals,
  formatPence,
  inRange,
  journeyLines,
  maskNationalInsurance,
  periodRange,
  poundsToPence,
  receiptForBooking,
  settlementLocked,
  summariseReceipts,
  sumExpenses,
} from "../utils/companyFinance";

type Section = "overview" | "transactions" | "expenses" | "drivers" | "commission" | "settlements" | "reports";

const SECTIONS: [Section, string][] = [
  ["overview", "Financial overview"],
  ["transactions", "Customer payments"],
  ["drivers", "Staff earnings"],
  ["commission", "Month-end review"],
  ["settlements", "Monthly settlements"],
  ["expenses", "Business expenses"],
  ["reports", "Accountant exports"],
];

function todayLondon(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function printStatement(html: string) {
  const frame = window.open("", "_blank", "noopener,noreferrer");
  if (!frame) return;
  frame.document.write(html);
  frame.document.close();
  frame.focus();
  frame.print();
}

export default function Finance({ bookings, drivers, email }: { bookings: any[]; drivers: any[]; email?: string | null }) {
  const [section, setSection] = useState<Section>("overview");
  const [period, setPeriod] = useState("this_month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [yearStart, setYearStart] = useState(4);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [settlements, setSettlements] = useState<any[]>([]);
  const [profiles, setProfiles] = useState<Record<string, any>>({});
  const [reveal, setReveal] = useState<Record<string, boolean>>({});
  const [staffRole, setStaffRole] = useState("all");
  const [message, setMessage] = useState("");
  const today = todayLondon();
  const range = periodRange(period, today, yearStart, customFrom, customTo);

  useEffect(() => {
    const unsubs = [
      onSnapshot(collection(db, "companyExpenses"), (snap) => setExpenses(snap.docs.map((row) => ({ id: row.id, ...row.data() })))),
      onSnapshot(collection(db, "commissionPlans"), (snap) => setPlans(snap.docs.map((row) => ({ id: row.id, ...row.data() })))),
      onSnapshot(collection(db, "financeSettlements"), (snap) => setSettlements(snap.docs.map((row) => ({ id: row.id, ...row.data() })))),
      onSnapshot(collection(db, "driverPrivate"), (snap) => {
        const next: Record<string, any> = {};
        snap.docs.forEach((row) => { next[row.id] = row.data(); });
        setProfiles(next);
      }),
    ];
    return () => unsubs.forEach((stop) => stop());
  }, []);

  const lines = useMemo(() => journeyLines(bookings).filter((line) => !range.from || inRange(line.date, range.from, range.to)), [bookings, range.from, range.to]);
  const allLines = useMemo(() => journeyLines(bookings), [bookings]);
  const driverName = (id: string) => drivers.find((driver) => driver.id === id)?.name || id || "Unassigned";

  const receipts = useMemo(() => bookings.map((booking) => receiptForBooking(booking)).filter((row) => period === "all" || inRange(row.journeyDate, range.from, range.to)), [bookings, period, range.from, range.to]);
  const money = summariseReceipts(receipts);
  const fare = lines.reduce((sum, line) => sum + (line.farePence || 0), 0);
  const unallocated = lines.filter((line) => line.farePence === null).length;
  const agreedFareLines = lines.filter((line) => line.farePence != null);
  const operating = sumExpenses(expenses, range.from, range.to);
  const advertising = sumExpenses(expenses, range.from, range.to, "advertising");
  const agreedCommission = agreedFareLines.reduce((sum, line) => {
    const profile = profiles[line.driverId] || {};
    const amount = commissionOnFare(line.farePence || 0, profile.commissionMode || "unset", Number(profile.commissionPercent) || 0, Number(profile.commissionFixedPence) || 0);
    return sum + (amount || 0);
  }, 0);
  const commissionKnown = agreedFareLines.length > 0 && agreedFareLines.every((line) => {
    const mode = profiles[line.driverId]?.commissionMode;
    return mode && mode !== "unset";
  });
  const driverEarnings = commissionKnown ? fare - agreedCommission : null;
  const profit = commissionKnown ? agreedCommission - operating : null;
  const driverPaid = expenses.filter((row) => row.kind === "driver_payment" && row.amountConfirmed !== false && inRange(String(row.date || ""), range.from, range.to)).reduce((sum, row) => sum + Math.round(Number(row.amountPence) || 0), 0);

  async function audit(action: string, detail: string) {
    await addDoc(collection(db, "financeAudit"), { action, detail, by: email || "", at: serverTimestamp() });
  }

  async function addKnown() {
    let added = 0;
    for (const row of KNOWN_COMPANY_RECORDS) {
      const ref = doc(db, "companyExpenses", row.id);
      if ((await getDoc(ref)).exists()) continue;
      await setDoc(ref, { ...row, source: "known_opening_record", createdAt: serverTimestamp() });
      added += 1;
    }
    setMessage(added ? `${added} opening record${added === 1 ? "" : "s"} added.` : "Those records are already present.");
    await audit("known_records", "Opening company records checked");
  }

  return (
    <div className="finance">
      <div className="finance-tabs" role="tablist">
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={section === id} onClick={() => setSection(id)}>{label}</button>
        ))}
      </div>
      <p className="finance-note">Provisional management figures. Principal or agent presentation, employment status and what counts as company turnover are awaiting the accountant. These are not tax calculations and this is not an HMRC or Making Tax Digital submission.</p>
      {message && <p className="finance-message">{message}</p>}

      {section === "overview" && (
        <div className="finance-stack">
          <PeriodControls period={period} setPeriod={setPeriod} customFrom={customFrom} setCustomFrom={setCustomFrom} customTo={customTo} setCustomTo={setCustomTo} yearStart={yearStart} setYearStart={setYearStart} />
          <section className="finance-group">
            <h2>Business activity</h2>
            <div className="finance-grid">
              <Metric label="Completed journey value" value={formatPence(fare)} note={unallocated ? `${unallocated} journeys need a fare split before they count` : "Agreed fare on completed jobs"} />
              <Metric label="Outstanding customer balance" value={formatPence(money.outstandingPence)} note="Still owed by customers. Not a bank receipt." />
              <Metric label="Recorded refunds" value={formatPence(money.refundPence)} note={money.refundPence === 0 ? "None recorded in this period" : "Shown separately from payments received"} />
            </div>
          </section>
          <section className="finance-group">
            <h2>Money received and reconciliation</h2>
            <div className="finance-grid">
              <Metric label="Customer payments" value={formatPence(money.receivedPence)} note="Recorded payments. This is not company turnover." tone={money.unclassifiedPence > 0 ? "warn" : "plain"} />
              <Metric label="Held by Spires" value={formatPence(money.spiresPence)} note="Only where the record names Spires as the holder" />
              <Metric label="Held by drivers" value={formatPence(money.driverPence)} note="Only where the record names the driver as the holder" />
              <Metric label="Needs reconciliation" value={formatPence(money.unclassifiedPence)} note={money.unclassifiedPence > 0 ? "Holder is not recorded. Payment method is not used." : "Every recorded payment names a holder"} tone={money.unclassifiedPence > 0 ? "warn" : "plain"} />
              <Metric label="Unmatched bank settlements" value={formatPence(money.unmatchedSettlementPence)} note="Not added to customer payments" tone={money.unmatchedSettlementPence > 0 ? "warn" : "plain"} />
              <Metric label="Processing fees recorded" value={formatPence(money.feePence)} note="Not deducted from customer payments" />
            </div>
          </section>
          <section className="finance-group">
            <h2>Company financial performance</h2>
            <div className="finance-grid">
              <Metric label="Agreed commission" value={commissionKnown ? formatPence(agreedCommission) : "Not agreed"} note="Approved driver arrangements only. Not statutory turnover." />
              <Metric label="Operating expenses" value={formatPence(operating)} note="Confirmed amounts. Advertising is included." />
              <Metric label="Advertising" value={formatPence(advertising)} note="Already inside operating expenses" />
              <Metric label="Management result" value={profit == null ? "Not agreed" : formatPence(profit)} note="Agreed commission minus operating expenses. Provisional." />
              <Metric label="Driver payments made" value={formatPence(driverPaid)} note="Not deducted again from the management result" />
            </div>
          </section>
          <section className="finance-group">
            <h2>Driver settlements</h2>
            {period !== "all" && allLines.length > lines.length ? <p className="finance-message">{allLines.length - lines.length} completed {allLines.length - lines.length === 1 ? "journey is" : "journeys are"} outside this period. Choose All time to include the older jobs. A journey appears under the driver saved on that leg.</p> : null}
            <p className="finance-message">Driver earnings are shown only where commission is already agreed. Draft commission plans are not included. Period earnings {driverEarnings == null ? "are not agreed" : formatPence(driverEarnings)}.</p>
            <DriverTable lines={lines} receipts={receipts} driverName={driverName} profiles={profiles} expenses={expenses} range={range} drivers={drivers} bookings={bookings} staffRole="all" />
          </section>
          <section className="finance-group">
            <h2>Agreed job earnings</h2>
            <StoredEarnings bookings={bookings} />
          </section>
        </div>
      )}

      {section === "transactions" && <Transactions receipts={receipts} driverName={driverName} />}
      {section === "expenses" && <Expenses rows={expenses} drivers={drivers} email={email} onKnown={addKnown} audit={audit} />}
      {section === "drivers" && (
        <div className="finance-stack">
          <PeriodControls period={period} setPeriod={setPeriod} customFrom={customFrom} setCustomFrom={setCustomFrom} customTo={customTo} setCustomTo={setCustomTo} yearStart={yearStart} setYearStart={setYearStart} />
          <select className="border rounded px-2 py-1" value={staffRole} onChange={(event) => setStaffRole(event.target.value)}>
            <option value="all">Drivers and passenger assistants</option>
            <option value="driver">Drivers</option>
            <option value="pa">Passenger assistants</option>
          </select>
          <DriverTable lines={lines} receipts={receipts} driverName={driverName} profiles={profiles} expenses={expenses} range={range} drivers={drivers} bookings={bookings} staffRole={staffRole} />
          <button type="button" className="border rounded px-3 py-1" onClick={() => exportStaffCsv(lines, drivers, driverName, staffRole)}>Export staff earnings CSV</button>
          <details>
            <summary>Restricted accounting records</summary>
            <DriverAccounts drivers={drivers} profiles={profiles} reveal={reveal} setReveal={setReveal} email={email} audit={audit} />
          </details>
        </div>
      )}
      {section === "commission" && <Planner lines={allLines} expenses={expenses} profiles={profiles} plans={plans} driverName={driverName} email={email} />}
      {section === "settlements" && <Settlements lines={allLines} settlements={settlements} drivers={drivers} profiles={profiles} expenses={expenses} bookings={bookings} driverName={driverName} email={email} audit={audit} />}
      {section === "reports" && <Reports lines={allLines} expenses={expenses} settlements={settlements} bookings={bookings} driverName={driverName} />}
    </div>
  );
}

function Metric({ label, value, note, tone = "plain" }: { label: string; value: string; note: string; tone?: "plain" | "warn" }) {
  return <article className={`finance-metric${tone === "warn" ? " finance-metric--warn" : ""}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

function PeriodControls(props: any) {
  return (
    <div className="flex flex-wrap gap-2 items-end">
      <label className="text-sm">Period
        <select className="block border rounded px-2 py-1" value={props.period} onChange={(event) => props.setPeriod(event.target.value)}>
          <option value="this_month">This month</option>
          <option value="last_month">Last month</option>
          <option value="custom">Custom range</option>
          <option value="financial_year">Company financial year</option>
          <option value="all">All time</option>
        </select>
      </label>
      <label className="text-sm">Year starts
        <select className="block border rounded px-2 py-1" value={props.yearStart} onChange={(event) => props.setYearStart(Number(event.target.value))}>
          {[4, 1, 5, 6].map((month) => <option key={month} value={month}>{month === 4 ? "1 April (assumed)" : `Month ${month}`}</option>)}
        </select>
      </label>
      {props.period === "custom" && (
        <>
          <input type="date" className="border rounded px-2 py-1" value={props.customFrom} onChange={(event) => props.setCustomFrom(event.target.value)} />
          <input type="date" className="border rounded px-2 py-1" value={props.customTo} onChange={(event) => props.setCustomTo(event.target.value)} />
        </>
      )}
    </div>
  );
}

function exportStaffCsv(lines: JourneyLine[], drivers: any[], driverName: (id: string) => string, staffRole: string) {
  const allowed = new Set(drivers.filter((driver) => staffRole === "all" || (driver.staffRole === "pa" ? "pa" : "driver") === staffRole).map((driver) => driver.id));
  const header = ["date", "staff", "role", "booking", "leg", "fare_pence", "driver_held_pence", "spires_held_pence", "outstanding_pence"];
  const body = lines.filter((line) => allowed.has(line.driverId)).map((line) => [line.date, driverName(line.driverId), drivers.find((driver) => driver.id === line.driverId)?.staffRole === "pa" ? "pa" : "driver", line.bookingNumber, line.leg, line.farePence ?? "", line.cashCollectedPence, line.spiresCollectedPence, line.outstandingPence].map(csvEscape).join(","));
  download("spires-staff-earnings.csv", [header.join(","), ...body].join("\n"), "text/csv");
}

function StoredEarnings({ bookings }: { bookings: any[] }) {
  const positions = bookings
    .filter((booking) => Array.isArray(booking.staffEarnings) && booking.staffEarnings.length)
    .map((booking) => jobPosition({ farePence: bookingMoney(booking).totalPence, staff: booking.staffEarnings }));
  const pending = positions.filter((row) => row.pending).length;
  const decided = positions.filter((row) => !row.pending);
  const sum = (pick: (row: ReturnType<typeof jobPosition>) => number | null) => decided.reduce((total, row) => total + (pick(row) || 0), 0);
  return (
    <div className="finance-grid">
      <Metric label="Jobs with agreed earnings" value={String(decided.length)} note="Only jobs where earnings have been saved" />
      <Metric label="Jobs pending review" value={String(pending)} note="Undecided earnings are not treated as zero" tone={pending ? "warn" : "plain"} />
      <Metric label="Staff earnings" value={formatPence(sum((row) => row.staffEarningsPence))} note="Driver and passenger assistant amounts on decided jobs" />
      <Metric label="Company retained income" value={formatPence(sum((row) => row.retainedPence))} note="Fare minus agreed staff earnings. Not final accounting profit." />
      <Metric label="Outstanding staff payments" value={formatPence(sum((row) => row.outstandingStaffPence))} note="Still to pay after money already collected" />
      <Metric label="Owed back to Spires" value={formatPence(sum((row) => row.owedBackPence))} note="Collected by staff above their agreed earnings" />
    </div>
  );
}

function DriverTable({ lines, receipts, driverName, profiles, expenses, range, drivers = [], bookings = [], staffRole = "all" }: { lines: JourneyLine[]; receipts: ReturnType<typeof receiptForBooking>[]; driverName: (id: string) => string; profiles: Record<string, any>; expenses: any[]; range: { from: string; to: string }; drivers?: any[]; bookings?: any[]; staffRole?: string }) {
  const allowed = (id: string) => staffRole === "all" || ((drivers.find((driver) => driver.id === id)?.staffRole === "pa") ? "pa" : "driver") === staffRole;
  const recordedIds = bookings.flatMap((booking) => (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : []).map((row: StaffEarningInput) => row.staffId));
  const ids = Array.from(new Set([...lines.map((line) => line.driverId), ...receipts.map((row) => row.driverId), ...recordedIds].filter((id) => id ? allowed(id) : true)));
  return (
    <div className="finance-table-wrap">
      <table>
        <thead><tr><th>Driver</th><th>Journeys</th><th>Gross fares</th><th>Held by driver</th><th>Held by Spires</th><th>Outstanding</th><th>Agreed commission</th><th>Earnings</th><th>Previous payments</th><th>Balance</th></tr></thead>
        <tbody>
          {ids.map((id) => {
            const rows = lines.filter((line) => line.driverId === id);
            const held = receipts.filter((row) => row.driverId === id);
            const fares = rows.reduce((sum, line) => sum + (line.farePence || 0), 0);
            const missingFare = rows.some((line) => line.farePence == null);
            const profile = profiles[id] || {};
            const agreed = profile.commissionMode && profile.commissionMode !== "unset";
            const commission = rows.reduce((sum, line) => sum + (line.farePence == null ? 0 : commissionOnFare(line.farePence, profile.commissionMode || "unset", Number(profile.commissionPercent) || 0, Number(profile.commissionFixedPence) || 0) || 0), 0);
            const driverHeld = held.reduce((sum, row) => sum + row.driverPence, 0);
            const spiresHeld = held.reduce((sum, row) => sum + row.spiresPence, 0);
            const outstanding = held.reduce((sum, row) => sum + row.outstandingPence, 0);
            const prior = expenses.filter((row) => row.kind === "driver_payment" && row.driverId === id && row.amountConfirmed !== false && inRange(String(row.date || ""), range.from, range.to)).reduce((sum, row) => sum + Math.round(Number(row.amountPence) || 0), 0);
            const jobRows = bookings.flatMap((booking) => {
              const saved = (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : []).filter((row: StaffEarningInput) => row.staffId === id);
              const when = String(booking.pickupTime || booking.dateTime || "").slice(0, 10);
              if (!saved.length || (range.from && !inRange(when, range.from, range.to))) return [];
              return [jobPosition({ farePence: bookingMoney(booking).totalPence, staff: saved })];
            });
            const jobPending = jobRows.some((row) => row.pending);
            const jobEarnings = jobRows.length ? (jobPending ? null : jobRows.reduce((sum, row) => sum + (row.staffEarningsPence || 0), 0)) : null;
            const earnings = jobRows.length ? jobEarnings : (agreed && !missingFare ? fares - commission : null);
            const balance = earnings == null ? null : earnings - driverHeld - prior;
            return (
              <tr key={id}>
                <td>{driverName(id)}</td>
                <td className="num">{rows.length}</td>
                <td className="num">{missingFare ? "Not recorded" : formatPence(fares)}</td>
                <td className="num">{formatPence(driverHeld)}</td>
                <td className="num">{formatPence(spiresHeld)}</td>
                <td className="num">{formatPence(outstanding)}</td>
                <td className="num">{agreed ? formatPence(commission) : "Not agreed"}</td>
                <td className="num">{earnings == null ? (jobPending ? "Pending review" : "Not agreed") : formatPence(earnings)}</td>
                <td className="num">{formatPence(prior)}</td>
                <td className="num">{balance == null ? "Not agreed" : formatPence(balance)}</td>
              </tr>
            );
          })}
          {ids.length === 0 && <tr><td colSpan={10}>No completed journeys in this period.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Transactions({ receipts, driverName }: { receipts: ReturnType<typeof receiptForBooking>[]; driverName: (id: string) => string }) {
  const [query, setQuery] = useState("");
  const shown = receipts.filter((row) => `${row.bookingNumber} ${driverName(row.driverId)} ${row.customerName} ${row.method}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="finance-stack">
      <input placeholder="Search booking, driver, customer or method" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="finance-table-wrap">
        <table>
          <thead><tr><th>Journey date</th><th>Booking</th><th>Driver</th><th>Method</th><th>Agreed fare</th><th>Received</th><th>Held by driver</th><th>Held by Spires</th><th>Reconciliation</th><th>Outstanding</th></tr></thead>
          <tbody>
            {shown.slice(0, 200).map((row) => (
              <tr key={row.bookingId}>
                <td>{row.journeyDate || "Not recorded"}</td>
                <td>{row.bookingNumber}{row.completed ? "" : " · not completed"}</td>
                <td>{row.driverId ? driverName(row.driverId) : "Unassigned"}</td>
                <td>{row.method || "Not recorded"}</td>
                <td className="num">{formatPence(row.agreedFarePence)}</td>
                <td className="num">{formatPence(row.receivedPence)}</td>
                <td className="num">{formatPence(row.driverPence)}</td>
                <td className="num">{formatPence(row.spiresPence)}</td>
                <td>{row.unclassifiedPence > 0 ? `${formatPence(row.unclassifiedPence)} needs reconciliation` : row.unmatchedSettlementPence > 0 ? `${formatPence(row.unmatchedSettlementPence)} bank settlement unmatched` : "Classified"}</td>
                <td className="num">{formatPence(row.outstandingPence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="finance-message">{shown.length} bookings in this period. A payment method is shown for reference and does not decide who holds the money.</p>
    </div>
  );
}

function Expenses({ rows, drivers, email, onKnown, audit }: { rows: any[]; drivers: any[]; email?: string | null; onKnown: () => void; audit: (action: string, detail: string) => Promise<void> }) {
  const [form, setForm] = useState<any>({ kind: "operating", category: "other", status: "paid", amountConfirmed: true, frequency: "none" });
  async function save(event: React.FormEvent) {
    event.preventDefault();
    const amount = poundsToPence(form.amount);
    await addDoc(collection(db, "companyExpenses"), {
      ...form,
      amount: undefined,
      amountPence: amount,
      amountConfirmed: form.amountConfirmed !== false && amount !== null,
      createdBy: email || "",
      createdAt: serverTimestamp(),
    });
    await audit("expense_created", String(form.description || form.payee || ""));
    setForm({ kind: "operating", category: "other", status: "paid", amountConfirmed: true, frequency: "none" });
  }
  return (
    <div className="space-y-3">
      <button type="button" className="text-sm underline" onClick={onKnown}>Add the four known company records if their ids are absent</button>
      <form onSubmit={save} className="grid md:grid-cols-3 gap-2 bg-white border rounded p-3">
        <input className="border rounded px-2 py-1" type="date" value={form.date || ""} onChange={(event) => setForm({ ...form, date: event.target.value })} />
        <input className="border rounded px-2 py-1" placeholder="Supplier or recipient" value={form.payee || ""} onChange={(event) => setForm({ ...form, payee: event.target.value })} required />
        <input className="border rounded px-2 py-1" placeholder="Amount £, leave blank if unknown" value={form.amount || ""} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
        <select className="border rounded px-2 py-1" value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
          {EXPENSE_CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select className="border rounded px-2 py-1" value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
          <option value="operating">Operating expense</option>
          <option value="capital">Capital expenditure</option>
          <option value="driver_payment">Driver payment</option>
        </select>
        <select className="border rounded px-2 py-1" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
          <option value="paid">Paid</option>
          <option value="unpaid">Unpaid</option>
          <option value="scheduled">Scheduled</option>
          <option value="incomplete">Incomplete</option>
        </select>
        <input className="border rounded px-2 py-1" placeholder="Description" value={form.description || ""} onChange={(event) => setForm({ ...form, description: event.target.value })} />
        <input className="border rounded px-2 py-1" placeholder="Payment reference" value={form.reference || ""} onChange={(event) => setForm({ ...form, reference: event.target.value })} />
        <select className="border rounded px-2 py-1" value={form.frequency} onChange={(event) => setForm({ ...form, frequency: event.target.value })}>
          <option value="none">Not recurring</option>
          <option value="monthly">Monthly, confirm each time</option>
          <option value="annual">Annual, confirm each time</option>
        </select>
        <button className="bg-slate-900 text-white rounded px-3 py-1" type="submit">Save expense</button>
      </form>
      <table className="w-full text-sm bg-white border">
        <thead className="bg-slate-50"><tr><th className="text-left p-2">Date</th><th className="text-left p-2">Payee</th><th className="text-left p-2">Category</th><th className="p-2">Amount</th><th className="text-left p-2">In totals</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t">
              <td className="p-2">{row.date || "Date pending"}</td>
              <td className="p-2">{row.payee}<div className="text-xs text-slate-500">{row.description}</div></td>
              <td className="p-2">{row.category} · {row.kind}</td>
              <td className="p-2 text-right">{row.amountPence == null ? "Amount pending" : formatPence(row.amountPence)}</td>
              <td className="p-2">{expenseAffectsTotals(row) ? "Yes" : "No"} · {row.classification || row.status}
                {row.kind === "driver_payment" && (
                  <select className="block border rounded mt-1" value={row.driverId || ""} onChange={(event) => setDoc(doc(db, "companyExpenses", row.id), { driverId: event.target.value, linkedBy: email || "" }, { merge: true })}>
                    <option value="">Link to a driver</option>
                    {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                  </select>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DriverAccounts({ drivers, profiles, reveal, setReveal, email, audit }: any) {
  const [driverId, setDriverId] = useState(drivers[0]?.id || "");
  const profile = profiles[driverId] || {};
  const [form, setForm] = useState<any>({});
  const stamp = driverId + ":" + (profile.updatedAt || "") + ":" + (profile.legalName || "");
  useEffect(() => { setForm(profiles[driverId] || {}); }, [stamp, driverId, profiles]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!driverId) return;
    await setDoc(doc(db, "driverPrivate", driverId), { ...form, niNumber: String(form.niNumber || "").toUpperCase(), updatedAt: new Date().toISOString(), updatedBy: email || "" }, { merge: true });
    await audit("driver_private_updated", driverId);
  }
  return (
    <form onSubmit={save} className="grid md:grid-cols-2 gap-2 bg-white border rounded p-3">
      <label className="text-sm md:col-span-2">Driver
        <select className="block border rounded px-2 py-1 w-full" value={driverId} onChange={(event) => setDriverId(event.target.value)}>
          {drivers.map((driver: any) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
        </select>
      </label>
      <input className="border rounded px-2 py-1" placeholder="Full legal name" value={form.legalName || ""} onChange={(event) => setForm({ ...form, legalName: event.target.value })} />
      <input className="border rounded px-2 py-1" placeholder="Driver reference" value={form.reference || ""} onChange={(event) => setForm({ ...form, reference: event.target.value })} />
      <input className="border rounded px-2 py-1 md:col-span-2" placeholder="Residential address" value={form.address || ""} onChange={(event) => setForm({ ...form, address: event.target.value })} />
      <label className="text-sm">National Insurance
        <input className="block border rounded px-2 py-1 w-full" value={reveal[driverId] ? form.niNumber || "" : maskNationalInsurance(form.niNumber || "")} onFocus={() => setReveal({ ...reveal, [driverId]: true })} onChange={(event) => setForm({ ...form, niNumber: event.target.value })} />
      </label>
      <select className="border rounded px-2 py-1" value={form.employmentStatus || "pending"} onChange={(event) => setForm({ ...form, employmentStatus: event.target.value })}>
        <option value="pending">Not confirmed with the accountant</option>
        <option value="employee">Employee</option>
        <option value="contractor">Self-employed contractor</option>
        <option value="director">Director</option>
      </select>
      <label className="text-sm"><input type="checkbox" checked={form.selfBillingAuthorised === true} onChange={(event) => setForm({ ...form, selfBillingAuthorised: event.target.checked })} /> Self-billing agreed</label>
      <input className="border rounded px-2 py-1" type="date" value={form.startDate || ""} onChange={(event) => setForm({ ...form, startDate: event.target.value })} />
      <input className="border rounded px-2 py-1" placeholder="Account name" value={form.accountName || ""} onChange={(event) => setForm({ ...form, accountName: event.target.value })} />
      <input className="border rounded px-2 py-1" placeholder="Sort code" value={reveal[driverId] ? form.sortCode || "" : form.sortCode ? "••••••" : ""} onFocus={() => setReveal({ ...reveal, [driverId]: true })} onChange={(event) => setForm({ ...form, sortCode: event.target.value })} />
      <input className="border rounded px-2 py-1" placeholder="Account number" value={reveal[driverId] ? form.accountNumber || "" : form.accountNumber ? "••••" + String(form.accountNumber).slice(-2) : ""} onFocus={() => setReveal({ ...reveal, [driverId]: true })} onChange={(event) => setForm({ ...form, accountNumber: event.target.value })} />
      <p className="text-xs text-slate-600 md:col-span-2">An optional default does not change earnings already saved on a job.</p>
      <select className="border rounded px-2 py-1" value={form.commissionMode || "unset"} onChange={(event) => setForm({ ...form, commissionMode: event.target.value })}>
        <option value="unset">Agreed commission not set</option>
        <option value="percent">Agreed percentage</option>
        <option value="fixed">Agreed fixed amount</option>
      </select>
      <input className="border rounded px-2 py-1" placeholder="Percent or fixed £" value={form.commissionMode === "fixed" ? form.commissionFixedPounds || "" : form.commissionPercent || ""} onChange={(event) => setForm(form.commissionMode === "fixed" ? { ...form, commissionFixedPounds: event.target.value, commissionFixedPence: poundsToPence(event.target.value) || 0 } : { ...form, commissionPercent: Number(event.target.value) || 0 })} />
      <textarea className="border rounded px-2 py-1 md:col-span-2" placeholder="Agreement notes" value={form.notes || ""} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
      <button className="bg-slate-900 text-white rounded px-3 py-1" type="submit">Save restricted driver record</button>
    </form>
  );
}

function Planner({ lines, expenses, profiles, plans, driverName, email }: any) {
  const [month, setMonth] = useState(todayLondon().slice(0, 7));
  const [mode, setMode] = useState<"percent" | "fixed">("percent");
  const [percent, setPercent] = useState(0);
  const [fixed, setFixed] = useState("");
  const [target, setTarget] = useState("");
  const from = month + "-01";
  const to = month + "-31";
  const monthLines: JourneyLine[] = lines.filter((line: JourneyLine) => inRange(line.date, from, to));
  const revenue = monthLines.reduce((sum, line) => sum + (line.farePence || 0), 0);
  const costs = sumExpenses(expenses, from, to);
  const ads = sumExpenses(expenses, from, to, "advertising");
  const fixedPence = poundsToPence(fixed) || 0;
  const targetPence = poundsToPence(target) || 0;
  const simulated = monthLines.reduce((sum, line) => {
    if (line.farePence == null) return sum;
    const profile = profiles[line.driverId] || {};
    const agreed = profile.commissionMode && profile.commissionMode !== "unset";
    const amount = agreed
      ? commissionOnFare(line.farePence, profile.commissionMode, Number(profile.commissionPercent) || 0, Number(profile.commissionFixedPence) || 0)
      : commissionOnFare(line.farePence, mode, percent, fixedPence);
    return sum + (amount || 0);
  }, 0);
  async function saveDraft() {
    await addDoc(collection(db, "commissionPlans"), {
      month, mode, percent, fixedPence, targetPence, revenuePence: revenue, costPence: costs, simulatedCommissionPence: simulated, status: "draft", createdBy: email || "", createdAt: serverTimestamp(),
    });
  }
  return (
    <div className="space-y-3 bg-white border rounded p-3">
      <p className="text-sm">Draft only. Saving here does not change driver earnings or past settlements.</p>
      <input type="month" className="border rounded px-2 py-1" value={month} onChange={(event) => setMonth(event.target.value)} />
      <div className="grid md:grid-cols-3 gap-2 text-sm">
        <div>Completed fares {formatPence(revenue)}</div>
        <div>Operating costs {formatPence(costs)}</div>
        <div>Advertising included {formatPence(ads)}</div>
        <div>Break-even commission {breakEvenPercent(costs, revenue) ?? "—"}%</div>
        <div>Break-even plus target {breakEvenPercent(costs + targetPence, revenue) ?? "—"}%</div>
      </div>
      <div className="flex flex-wrap gap-2">
        <select className="border rounded px-2 py-1" value={mode} onChange={(event) => setMode(event.target.value as "percent" | "fixed")}>
          <option value="percent">Simulate a percentage</option>
          <option value="fixed">Simulate a fixed amount per journey</option>
        </select>
        {mode === "percent" ? <input className="border rounded px-2 py-1 w-24" type="number" value={percent} onChange={(event) => setPercent(Number(event.target.value))} /> : <input className="border rounded px-2 py-1 w-28" placeholder="£" value={fixed} onChange={(event) => setFixed(event.target.value)} />}
        <input className="border rounded px-2 py-1 w-32" placeholder="Profit target £" value={target} onChange={(event) => setTarget(event.target.value)} />
      </div>
      <p className="text-sm">Simulated commission {formatPence(simulated)}. Estimated profit {formatPence(simulated - costs)}. Drivers with an agreed arrangement keep that arrangement in this preview.</p>
      <ul className="text-sm">{Array.from(new Set(monthLines.map((line) => line.driverId))).map((id) => <li key={id}>{driverName(id)}: {monthLines.filter((line) => line.driverId === id).length} journeys</li>)}</ul>
      <button type="button" className="bg-slate-900 text-white rounded px-3 py-1" onClick={saveDraft}>Save draft</button>
      <ul className="text-xs text-slate-600">{plans.filter((plan: any) => plan.status === "draft").slice(0, 8).map((plan: any) => <li key={plan.id}>{plan.month}: draft {formatPence(plan.simulatedCommissionPence || 0)}</li>)}</ul>
    </div>
  );
}

function previewChoice(chosen: JourneyLine[], bookings: any[], driverId: string) {
  const seenFare = new Set<string>();
  let fare = 0;
  let earnings = 0;
  let collected = 0;
  let owedBack = 0;
  let outstanding = 0;
  let pending = false;
  for (const line of chosen) {
    const booking = bookings.find((row) => row.id === line.bookingId) || {};
    const selectedLegs = chosen.filter((item) => item.bookingId === line.bookingId).map((item) => item.leg);
    const saved = Array.isArray(booking.staffEarnings) ? booking.staffEarnings as StaffEarningInput[] : [];
    const rows = rowsForLeg(saved, driverId, line.leg, selectedLegs);
    const farePence = line.farePence == null ? bookingMoney(booking).totalPence : line.farePence;
    if (!seenFare.has(line.bookingId)) {
      seenFare.add(line.bookingId);
      fare += farePence;
    }
    if (!rows.length) {
      if (!saved.some((row) => row.staffId === driverId)) pending = true;
      continue;
    }
    const position = jobPosition({ farePence, staff: rows });
    if (position.pending) pending = true;
    else {
      earnings += position.staffEarningsPence || 0;
      collected += position.lines.reduce((sum, row) => sum + Math.round(row.collectedPence || 0), 0);
      owedBack += position.owedBackPence || 0;
      outstanding += position.outstandingStaffPence || 0;
    }
  }
  return { fare, earnings: pending ? null : earnings, collected, owedBack: pending ? null : owedBack, outstanding: pending ? null : outstanding, pending };
}

function Settlements({ lines, settlements, drivers, bookings, driverName }: any) {
  const [month, setMonth] = useState(todayLondon().slice(0, 7));
  const [driverId, setDriverId] = useState(drivers[0]?.id || "");
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkAmount, setBulkAmount] = useState("");
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const paOnly: JourneyLine[] = (bookings || []).flatMap((booking: any) => (
    (Array.isArray(booking.staffEarnings) ? booking.staffEarnings : [])
      .filter((row: StaffEarningInput) => row.staffId === driverId && row.role === "pa" && !lines.some((line: JourneyLine) => line.bookingId === booking.id && line.driverId === driverId))
      .map((row: StaffEarningInput): JourneyLine => ({
        bookingId: booking.id,
        bookingNumber: booking.bookingNumber || booking.id,
        driverId,
        leg: row.leg === "return" ? "return" : "outbound",
        date: String((row.leg === "return" ? booking.returnPickupTime : booking.pickupTime) || booking.dateTime || "").slice(0, 10),
        farePence: bookingMoney(booking).totalPence,
        cashCollectedPence: Math.round(row.collectedPence || 0),
        spiresCollectedPence: 0,
        unclassifiedPence: 0,
        outstandingPence: 0,
        customerName: booking.hirerName || "",
        category: "pa",
      }))
  ));
  const monthLines: JourneyLine[] = lines.filter((line: JourneyLine) => line.driverId === driverId && (line.date || "").slice(0, 7) === month).concat(paOnly.filter((line) => (line.date || "").slice(0, 7) === month));
  const [note, setNote] = useState("");
  const existing = settlements.find((row: any) => (row.staffId || row.driverId) === driverId && row.month === month);
  const chosen = monthLines.filter((line) => selected.includes(line.bookingId + line.leg));
  const [register,setRegister] = useState<Register>();
  const [registerError,setRegisterError] = useState(false);
  useEffect(() => {
    let active = true;
    setRegister(undefined);
    setRegisterError(false);
    httpsCallable<unknown, Register>(functions,"schoolRegister")({action:"read",month})
      .then(result=>{if(active)setRegister(result.data)})
      .catch(()=>{if(active)setRegisterError(true)});
    return ()=>{active=false};
  },[month]);
  const school = register?.month===month ? register.lines.filter(l=>l.staffId===driverId) : [];
  const schoolPence = school.reduce((n,l)=>n+l.earningsPence,0);
  const preview = previewChoice(chosen, bookings, driverId);
  if (!preview.pending && schoolPence) {
    preview.earnings = (preview.earnings || 0) + schoolPence;
    preview.outstanding = (preview.outstanding || 0) + schoolPence;
  }
  const locked = Boolean(existing && settlementLocked(existing.status));
  async function applyBulk() {
    const amountPence = poundsToPence(bulkAmount);
    if (amountPence == null || !chosen.length) {
      setNote("Enter an amount and select the jobs.");
      return;
    }
    const person = drivers.find((driver: any) => driver.id === driverId);
    for (const line of chosen) {
      const ref = doc(db, "bookings", line.bookingId);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const data = snap.data() || {};
        if (data.earningsLocks && Object.keys(data.earningsLocks).length) throw new Error("locked");
        const rows = (Array.isArray(data.staffEarnings) ? data.staffEarnings : []).filter((row: StaffEarningInput) => !(row.staffId === driverId && (row.leg || line.leg) === line.leg));
        rows.push({ staffId: driverId, role: person?.staffRole === "pa" ? "pa" : "driver", leg: line.leg, mode: "fixed", amountPence, collectedPence: line.cashCollectedPence || 0 });
        tx.update(ref, { staffEarnings: rows, staffIds: Array.from(new Set(rows.map((row: StaffEarningInput) => row.staffId).filter(Boolean))), revision: Number(data.revision || 0) + 1 });
      });
    }
    setNote("Agreed earnings saved on the selected jobs.");
  }
  async function approve() {
    if ((!chosen.length && !school.length) || preview.pending || register?.month!==month) {
      setNote("Every selected job needs agreed earnings before it can be finalised.");
      return;
    }
    try {
      await httpsCallable(functions, "finaliseStaffSettlement")({
        staffId: driverId,
        month,
        schoolRevision: register.revision,
        jobs: chosen.map((line) => ({ bookingId: line.bookingId, leg: line.leg === "return" ? "return" : "outbound" })),
        adjustments: existing?.adjustments || [],
      });
      setNote("Settlement finalised. No payment has been sent.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The settlement was not finalised.");
    }
  }
  async function addAdjustment() {
    if (!existing || locked) return;
    const amountPence = poundsToPence(adjustAmount);
    if (amountPence == null) return;
    const adjustments = [...(existing.adjustments || []), { amountPence, note: adjustNote.slice(0, 240) }];
    await setDoc(doc(db, "financeSettlements", existing.id), { adjustments, adjustmentPence: adjustments.reduce((sum, row) => sum + row.amountPence, 0) }, { merge: true });
  }
  async function pay(amount: string, paidOn: string) {
    if (!existing) return;
    const amountPence = poundsToPence(amount) || 0;
    await httpsCallable(functions, "recordSettlementPayment")({ settlementId: existing.id, amountPence, paidOn, clientRequestId: crypto.randomUUID() });
  }
  async function reopen() {
    if (!existing) return;
    await httpsCallable(functions, "reopenStaffSettlement")({ settlementId: existing.id, reason: reopenReason });
    setNote("Settlement reopened. The original statement remains in the audit trail.");
  }
  async function uploadInvoice(file: File) {
    if (!existing) return;
    const dataBase64 = await file.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
      return btoa(binary);
    });
    await httpsCallable(functions, "attachStaffInvoice")({ settlementId: existing.id, fileName: file.name, contentType: file.type, dataBase64 });
  }
  function statement() {
    if (!existing) return;
    printStatement(settlementStatementHtml(existing, driverName(driverId)));
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input type="month" className="border rounded px-2 py-1" value={month} onChange={(event) => setMonth(event.target.value)} />
        <select className="border rounded px-2 py-1" value={driverId} onChange={(event) => setDriverId(event.target.value)}>{drivers.map((driver: any) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}</select>
      </div>
      {existing && <p className="text-sm">Status {existing.status}. Reference {existing.reference}. Paid {formatPence(existing.paidPence || 0)}.</p>}
      {note && <p className="text-sm text-amber-800">{note}</p>}
      <table className="w-full text-sm bg-white border">
        <tbody>
          {monthLines.map((line) => (
            <tr key={line.bookingId + line.leg} className="border-t">
              <td className="p-2"><input type="checkbox" checked={selected.includes(line.bookingId + line.leg)} onChange={(event) => setSelected(event.target.checked ? [...selected, line.bookingId + line.leg] : selected.filter((id) => id !== line.bookingId + line.leg))} /></td>
              <td className="p-2">{line.date} {line.bookingNumber} {line.leg}</td>
              <td className="p-2 text-right">{line.farePence == null ? "Fare split needed" : formatPence(line.farePence)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {registerError && <p role="alert">School earnings unavailable. Refresh before finalising.</p>}
      {!!school.length && <p>School runs included automatically · {school.length} · {formatPence(schoolPence)}</p>}
      <p className="finance-message">Customer fares {formatPence(preview.fare)} · Agreed earnings {preview.pending ? "Pending review" : formatPence(preview.earnings || 0)} · Collected by staff {formatPence(preview.collected)} · Still to pay {preview.outstanding == null ? "Pending review" : formatPence(preview.outstanding)} · Owed back {preview.owedBack == null ? "Pending review" : formatPence(preview.owedBack)}</p>
      <div className="flex flex-wrap gap-2">
        <input className="border rounded px-2 py-1 w-28" placeholder="Agreed £" value={bulkAmount} onChange={(event) => setBulkAmount(event.target.value)} />
        <button type="button" className="border rounded px-3 py-1" onClick={applyBulk} disabled={locked}>Save agreed earnings</button>
        <button type="button" className="bg-slate-900 text-white rounded px-3 py-1" onClick={approve} disabled={locked || register?.month!==month}>Finalise settlement</button>
        <button type="button" className="border rounded px-3 py-1" onClick={statement}>Settlement statement</button>
      </div>
      {existing && !locked && (
        <div className="flex flex-wrap gap-2">
          <input className="border rounded px-2 py-1 w-28" placeholder="Adjustment £" value={adjustAmount} onChange={(event) => setAdjustAmount(event.target.value)} />
          <input className="border rounded px-2 py-1" placeholder="Adjustment note" value={adjustNote} onChange={(event) => setAdjustNote(event.target.value)} />
          <button type="button" className="border rounded px-3 py-1" onClick={addAdjustment}>Add adjustment</button>
        </div>
      )}
      {existing && locked && <PaymentBox onPay={pay} />}
      {existing && locked && (
        <div className="flex flex-wrap gap-2">
          <input className="border rounded px-2 py-1" placeholder="Reason for reopening" value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} />
          <button type="button" className="border rounded px-3 py-1" onClick={reopen}>Reopen settlement</button>
          <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(event) => { const file = event.target.files?.[0]; if (file) uploadInvoice(file); }} />
        </div>
      )}
    </div>
  );
}

function PaymentBox({ onPay }: { onPay: (amount: string, paidOn: string) => void }) {
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(todayLondon());
  return <div className="flex gap-2"><input className="border rounded px-2 py-1" placeholder="Payment £" value={amount} onChange={(event) => setAmount(event.target.value)} /><input type="date" className="border rounded px-2 py-1" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} /><button type="button" className="border rounded px-3 py-1" onClick={() => onPay(amount, paidOn)}>Record payment</button></div>;
}

function Reports({ lines, expenses, settlements, bookings, driverName }: any) {
  function exportCsv() {
    const header = ["reference", "date", "driver", "booking", "leg", "fare_pence", "driver_held_pence", "spires_held_pence", "unclassified_pence", "outstanding_pence"];
    const body = lines.map((line: JourneyLine) => [line.bookingId, line.date, driverName(line.driverId), line.bookingNumber, line.leg, line.farePence ?? "", line.cashCollectedPence, line.spiresCollectedPence, line.unclassifiedPence, line.outstandingPence].map(csvEscape).join(","));
    download("spires-booking-revenue.csv", [header.join(","), ...body].join("\n"), "text/csv");
  }
  function exportExpenses() {
    const header = ["id", "date", "payee", "category", "kind", "amount_pence", "status", "classification"];
    const body = expenses.map((row: any) => [row.id, row.date, row.payee, row.category, row.kind, row.amountPence ?? "", row.status, row.classification].map(csvEscape).join(","));
    download("spires-expenses.csv", [header.join(","), ...body].join("\n"), "text/csv");
  }
  const advertising = summariseAdvertising(advertisingJobs(bookings || []), expenses.filter((row: any) => row.category === "advertising" && row.amountConfirmed !== false).reduce((sum: number, row: any) => sum + (Number(row.amountPence) || 0), 0));
  const figure = (value: number | null) => value == null ? "Not complete" : formatPence(value);
  return (
    <div className="space-y-3 text-sm">
      <p>Exports use booking ids and expense ids so each row can be traced. They are structured records for the accountant. They are not an HMRC submission. An incomplete contribution is not final accounting profit.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="border rounded px-3 py-1" onClick={exportCsv}>Booking revenue CSV</button>
        <button type="button" className="border rounded px-3 py-1" onClick={exportExpenses}>Expense register CSV</button>
        <button type="button" className="border rounded px-3 py-1" onClick={() => download("spires-settlements.csv", ["id,staff,month,status,reference,fare_pence,earnings_pence,payable_pence,paid_pence,director", ...settlements.map((row: any) => [row.id, driverName(row.staffId || row.driverId), row.month, row.status, row.reference, row.farePence ?? "", row.earningsPence ?? "", row.payablePence ?? row.duePence ?? "", row.paidPence ?? "", row.directorRelated ? "yes" : ""].join(","))].join("\n"), "text/csv")}>Settlements CSV</button>
        <button type="button" className="border rounded px-3 py-1" onClick={() => printStatement(settlementStatementHtml({ reference: "Period summary", month: "Selected records", earningsPence: settlements.reduce((sum: number, row: any) => sum + (Number(row.earningsPence) || 0), 0), payablePence: settlements.reduce((sum: number, row: any) => sum + (Number(row.payablePence ?? row.duePence) || 0), 0), lines: [] }, "All staff"))}>PDF summary</button>
      </div>
      <div className="finance-grid">
        <Metric label="Verified ad bookings" value={String(advertising.verified.bookings)} note={`Gross ${formatPence(advertising.verified.farePence)}. Retained ${figure(advertising.verified.retainedPence)}.`} />
        <Metric label="Likely ad bookings" value={String(advertising.likely.bookings)} note={`Gross ${formatPence(advertising.likely.farePence)}. Retained ${figure(advertising.likely.retainedPence)}.`} />
        <Metric label="Unknown attribution" value={String(advertising.unknown.bookings)} note="Kept separate from advertising results" />
        <Metric label="Contribution after advertising" value={figure(advertising.verified.contributionAfterAdvertisingPence)} note="Verified bookings only. Retained income minus advertising spend." />
        <Metric label="Repeat customers from ads" value={String(advertising.repeatCustomers)} note="Verified and likely bookings sharing a customer" />
      </div>
      <ul className="text-xs text-slate-600">{advertising.routes.map((row) => <li key={row.route}>{row.route}: {row.bookings} bookings, retained {figure(row.retainedPence)}</li>)}</ul>
      <p className="text-xs text-slate-500">{lines.length} journey lines · {expenses.length} expense records · {settlements.length} settlements</p>
    </div>
  );
}
