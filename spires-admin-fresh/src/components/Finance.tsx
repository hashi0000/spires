import React, { useEffect, useMemo, useState } from "react";
import { addDoc, collection, doc, getDoc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../utils/firebase";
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
  settlementLocked,
  settlementStatusAfterPayment,
  sumExpenses,
} from "../utils/companyFinance";

type Section = "overview" | "transactions" | "expenses" | "drivers" | "commission" | "settlements" | "reports";

const SECTIONS: [Section, string][] = [
  ["overview", "Overview"],
  ["transactions", "Transactions"],
  ["expenses", "Expenses"],
  ["drivers", "Driver accounts"],
  ["commission", "Commission planner"],
  ["settlements", "Monthly settlements"],
  ["reports", "Accountant reports"],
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

  const fare = lines.reduce((sum, line) => sum + (line.farePence || 0), 0);
  const unallocated = lines.filter((line) => line.farePence === null).length;
  const cashByDriver = lines.reduce((sum, line) => sum + line.cashCollectedPence, 0);
  const cashBySpires = lines.reduce((sum, line) => sum + line.spiresCollectedPence, 0);
  const customerReceived = bookings.filter((booking) => inRange(String(booking.pickupTime || booking.dateTime || "").slice(0, 10) || "", range.from, range.to)).reduce((sum, booking) => sum + Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0)), 0);
  const operating = sumExpenses(expenses, range.from, range.to);
  const advertising = sumExpenses(expenses, range.from, range.to, "advertising");
  const agreedCommission = lines.reduce((sum, line) => {
    if (line.farePence == null) return sum;
    const profile = profiles[line.driverId] || {};
    const amount = commissionOnFare(line.farePence, profile.commissionMode || "unset", Number(profile.commissionPercent) || 0, Number(profile.commissionFixedPence) || 0);
    return sum + (amount || 0);
  }, 0);
  const driverEarnings = fare - agreedCommission;
  const profit = agreedCommission - operating;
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
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setSection(id)} className={`px-3 py-1.5 rounded text-sm ${section === id ? "bg-slate-900 text-white" : "bg-white border"}`}>{label}</button>
        ))}
      </div>
      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">Provisional management figures. Principal or agent presentation is awaiting the accountant. These are not tax calculations and this is not an HMRC or Making Tax Digital submission.</p>
      {message && <p className="text-sm text-slate-700">{message}</p>}

      {section === "overview" && (
        <div className="space-y-4">
          <PeriodControls period={period} setPeriod={setPeriod} customFrom={customFrom} setCustomFrom={setCustomFrom} customTo={customTo} setCustomTo={setCustomTo} yearStart={yearStart} setYearStart={setYearStart} />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Metric label="Completed booking value" value={formatPence(fare)} note={unallocated ? `${unallocated} multi-driver lines have no fare until a split is entered` : "Earned on completed jobs"} />
            <Metric label="Customer payments received" value={formatPence(customerReceived)} note="Cash received. This is not company profit." />
            <Metric label="Cash collected by drivers" value={formatPence(cashByDriver)} note="Payment method cash" />
            <Metric label="Collected by Spires" value={formatPence(cashBySpires)} note="Customer receipts held by the company" />
            <Metric label="Commission retained" value={formatPence(agreedCommission)} note="Only drivers with an agreed arrangement" />
            <Metric label="Driver earnings" value={formatPence(driverEarnings)} note="Fare minus agreed commission" />
            <Metric label="Operating expenses" value={formatPence(operating)} note="Confirmed amounts only" />
            <Metric label="Advertising" value={formatPence(advertising)} note="Included in operating expenses" />
            <Metric label="Estimated profit" value={formatPence(profit)} note="Commission minus operating expenses" />
            <Metric label="Driver payments made" value={formatPence(driverPaid)} note="Not deducted again from profit" />
          </div>
          <DriverTable lines={lines} driverName={driverName} profiles={profiles} />
        </div>
      )}

      {section === "transactions" && <Transactions bookings={bookings} lines={allLines} driverName={driverName} />}
      {section === "expenses" && <Expenses rows={expenses} drivers={drivers} email={email} onKnown={addKnown} audit={audit} />}
      {section === "drivers" && <DriverAccounts drivers={drivers} profiles={profiles} reveal={reveal} setReveal={setReveal} email={email} audit={audit} />}
      {section === "commission" && <Planner lines={allLines} expenses={expenses} profiles={profiles} plans={plans} driverName={driverName} email={email} />}
      {section === "settlements" && <Settlements lines={allLines} settlements={settlements} drivers={drivers} profiles={profiles} expenses={expenses} driverName={driverName} email={email} audit={audit} />}
      {section === "reports" && <Reports lines={allLines} expenses={expenses} settlements={settlements} driverName={driverName} />}
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="bg-white border rounded p-3"><div className="text-xs text-slate-500">{label}</div><div className="text-lg font-semibold">{value}</div><div className="text-xs text-slate-500 mt-1">{note}</div></div>;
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

function DriverTable({ lines, driverName, profiles }: { lines: JourneyLine[]; driverName: (id: string) => string; profiles: Record<string, any> }) {
  const ids = Array.from(new Set(lines.map((line) => line.driverId)));
  return (
    <table className="w-full text-sm bg-white border">
      <thead className="bg-slate-50"><tr><th className="text-left p-2">Driver</th><th className="p-2">Journeys</th><th className="p-2">Fares</th><th className="p-2">Commission</th><th className="p-2">Earnings</th></tr></thead>
      <tbody>
        {ids.map((id) => {
          const rows = lines.filter((line) => line.driverId === id);
          const fares = rows.reduce((sum, line) => sum + (line.farePence || 0), 0);
          const profile = profiles[id] || {};
          const commission = rows.reduce((sum, line) => sum + (line.farePence == null ? 0 : commissionOnFare(line.farePence, profile.commissionMode || "unset", Number(profile.commissionPercent) || 0, Number(profile.commissionFixedPence) || 0) || 0), 0);
          return <tr key={id} className="border-t"><td className="p-2">{driverName(id)}</td><td className="p-2 text-right">{rows.length}</td><td className="p-2 text-right">{formatPence(fares)}</td><td className="p-2 text-right">{profile.commissionMode && profile.commissionMode !== "unset" ? formatPence(commission) : "Not agreed"}</td><td className="p-2 text-right">{formatPence(fares - commission)}</td></tr>;
        })}
      </tbody>
    </table>
  );
}

function Transactions({ bookings, lines, driverName }: { bookings: any[]; lines: JourneyLine[]; driverName: (id: string) => string }) {
  const [query, setQuery] = useState("");
  const shown = lines.filter((line) => `${line.bookingNumber} ${driverName(line.driverId)} ${line.customerName}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="space-y-2">
      <input className="border rounded px-2 py-1 w-full" placeholder="Search booking, driver or customer" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="overflow-auto">
        <table className="w-full text-sm bg-white border">
          <thead className="bg-slate-50"><tr><th className="text-left p-2">Date</th><th className="text-left p-2">Booking</th><th className="text-left p-2">Driver</th><th className="p-2">Fare</th><th className="p-2">Cash with driver</th><th className="p-2">Held by Spires</th></tr></thead>
          <tbody>
            {shown.slice(0, 200).map((line) => (
              <tr key={line.bookingId + line.leg} className="border-t">
                <td className="p-2">{line.date || "—"}</td>
                <td className="p-2">{line.bookingNumber} {line.leg === "return" ? "return" : ""}</td>
                <td className="p-2">{driverName(line.driverId)}</td>
                <td className="p-2 text-right">{line.farePence == null ? "Split needed" : formatPence(line.farePence)}</td>
                <td className="p-2 text-right">{formatPence(line.cashCollectedPence)}</td>
                <td className="p-2 text-right">{formatPence(line.spiresCollectedPence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">{bookings.length} bookings loaded. Pending and cancelled jobs are excluded. Customer payment status is separate from these driver lines.</p>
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
        <option value="pending">Employment status pending</option>
        <option value="employee">Employee</option>
        <option value="contractor">Self-employed contractor</option>
      </select>
      <input className="border rounded px-2 py-1" type="date" value={form.startDate || ""} onChange={(event) => setForm({ ...form, startDate: event.target.value })} />
      <input className="border rounded px-2 py-1" placeholder="Account name" value={form.accountName || ""} onChange={(event) => setForm({ ...form, accountName: event.target.value })} />
      <input className="border rounded px-2 py-1" placeholder="Sort code" value={reveal[driverId] ? form.sortCode || "" : form.sortCode ? "••••••" : ""} onFocus={() => setReveal({ ...reveal, [driverId]: true })} onChange={(event) => setForm({ ...form, sortCode: event.target.value })} />
      <input className="border rounded px-2 py-1" placeholder="Account number" value={reveal[driverId] ? form.accountNumber || "" : form.accountNumber ? "••••" + String(form.accountNumber).slice(-2) : ""} onFocus={() => setReveal({ ...reveal, [driverId]: true })} onChange={(event) => setForm({ ...form, accountNumber: event.target.value })} />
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

function Settlements({ lines, settlements, drivers, profiles, expenses, driverName, email, audit }: any) {
  const [month, setMonth] = useState(todayLondon().slice(0, 7));
  const [driverId, setDriverId] = useState(drivers[0]?.id || "");
  const [selected, setSelected] = useState<string[]>([]);
  const monthLines: JourneyLine[] = lines.filter((line: JourneyLine) => line.driverId === driverId && (line.date || "").slice(0, 7) === month);
  const [note, setNote] = useState("");
  const existing = settlements.find((row: any) => row.driverId === driverId && row.month === month);
  const chosen = monthLines.filter((line) => selected.includes(line.bookingId + line.leg));
  const fare = chosen.reduce((sum, line) => sum + (line.farePence || 0), 0);
  const profile = profiles[driverId] || {};
  const commission = chosen.reduce((sum, line) => sum + (line.farePence == null ? 0 : commissionOnFare(line.farePence, profile.commissionMode || "unset", Number(profile.commissionPercent) || 0, Number(profile.commissionFixedPence) || 0) || 0), 0);
  const cash = chosen.reduce((sum, line) => sum + line.cashCollectedPence, 0);
  const prior = expenses.filter((row: any) => row.kind === "driver_payment" && row.driverId === driverId).reduce((sum: number, row: any) => sum + (Number(row.amountPence) || 0), 0);
  const due = fare - commission - cash;
  async function save(status: string) {
    if (existing && settlementLocked(existing.status)) return;
    if (status === "approved" && chosen.some((line) => line.farePence == null)) {
      setNote("A selected journey still needs a fare split. It was not approved.");
      return;
    }
    if (status === "approved" && (!profile.commissionMode || profile.commissionMode === "unset")) {
      setNote("Commission is not agreed for this driver. The settlement stays unapproved.");
      return;
    }
    const id = existing?.id || `set-${month}-${driverId}`;
    const payments = existing?.payments || [];
    await setDoc(doc(db, "financeSettlements", id), {
      driverId, month, status, farePence: fare, commissionPence: commission, cashCollectedPence: cash, duePence: due,
      lines: chosen.map((line) => ({ bookingId: line.bookingId, bookingNumber: line.bookingNumber, leg: line.leg, date: line.date, farePence: line.farePence })),
      reference: `STL-SET-${month.replace("-", "")}-${driverId.slice(0, 6)}`,
      statementOnly: true,
      invoiceIssued: false,
      payments,
      updatedBy: email || "",
      updatedAt: serverTimestamp(),
    }, { merge: true });
    await audit("settlement_" + status, id);
  }
  async function pay(amount: string) {
    if (!existing) return;
    const pence = poundsToPence(amount) || 0;
    const payments = [...(existing.payments || []), { amountPence: pence, at: new Date().toISOString(), by: email || "" }];
    const paid = payments.reduce((sum, row) => sum + row.amountPence, 0);
    const status = existing.status === "reconciled" ? "reconciled" : settlementStatusAfterPayment(existing.duePence || 0, paid);
    await setDoc(doc(db, "financeSettlements", existing.id), { payments, paidPence: paid, status }, { merge: true });
  }
  function statement() {
    const row = existing;
    if (!row) return;
    printStatement(`<!doctype html><html><body style="font-family:Georgia,serif;color:#0b1f3a"><h1 style="color:#0b1f3a">Spires Taxis Ltd</h1><p style="color:#8a6a2f">Settlement statement ${row.reference || ""}</p><p>This is a settlement statement. It is not a tax invoice, a self-billed invoice or a payslip.</p><p>${driverName(driverId)} · ${row.month}</p><p>Fares ${formatPence(row.farePence || 0)} · Commission ${formatPence(row.commissionPence || 0)} · Cash collected ${formatPence(row.cashCollectedPence || 0)} · Balance ${formatPence(row.duePence || 0)}</p><ul>${(row.lines || []).map((line: any) => `<li>${line.date} ${line.bookingNumber} ${line.leg} ${line.farePence == null ? "split pending" : formatPence(line.farePence)}</li>`).join("")}</ul></body></html>`);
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
              <td className="p-2 text-right">{line.farePence == null ? "Split needed" : formatPence(line.farePence)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm">Fare {formatPence(fare)} · Commission {profile.commissionMode && profile.commissionMode !== "unset" ? formatPence(commission) : "not agreed"} · Cash {formatPence(cash)} · Earlier unmatched driver payments for this driver {formatPence(prior)} · Balance {formatPence(due)}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="border rounded px-3 py-1" onClick={() => save("draft")}>Save draft</button>
        <button type="button" className="border rounded px-3 py-1" onClick={() => save("awaiting_review")}>Awaiting review</button>
        <button type="button" className="bg-slate-900 text-white rounded px-3 py-1" onClick={() => save("approved")}>Approve and freeze</button>
        <button type="button" className="border rounded px-3 py-1" onClick={statement}>Print statement</button>
      </div>
      {existing && <PaymentBox onPay={pay} onReconcile={() => setDoc(doc(db, "financeSettlements", existing.id), { status: "reconciled" }, { merge: true })} />}
    </div>
  );
}

function PaymentBox({ onPay, onReconcile }: { onPay: (amount: string) => void; onReconcile: () => void }) {
  const [amount, setAmount] = useState("");
  return <div className="flex gap-2"><input className="border rounded px-2 py-1" placeholder="Payment £" value={amount} onChange={(event) => setAmount(event.target.value)} /><button type="button" className="border rounded px-3 py-1" onClick={() => onPay(amount)}>Record payment</button><button type="button" className="border rounded px-3 py-1" onClick={onReconcile}>Mark reconciled</button></div>;
}

function Reports({ lines, expenses, settlements, driverName }: any) {
  function exportCsv() {
    const header = ["reference", "date", "driver", "booking", "leg", "fare_pence", "cash_pence", "spires_pence"];
    const body = lines.map((line: JourneyLine) => [line.bookingId, line.date, driverName(line.driverId), line.bookingNumber, line.leg, line.farePence ?? "", line.cashCollectedPence, line.spiresCollectedPence].map(csvEscape).join(","));
    download("spires-booking-revenue.csv", [header.join(","), ...body].join("\n"), "text/csv");
  }
  function exportExpenses() {
    const header = ["id", "date", "payee", "category", "kind", "amount_pence", "status", "classification"];
    const body = expenses.map((row: any) => [row.id, row.date, row.payee, row.category, row.kind, row.amountPence ?? "", row.status, row.classification].map(csvEscape).join(","));
    download("spires-expenses.csv", [header.join(","), ...body].join("\n"), "text/csv");
  }
  return (
    <div className="space-y-2 text-sm">
      <p>Exports use booking ids and expense ids so each row can be traced. They are structured records for the accountant. They are not an HMRC submission.</p>
      <button type="button" className="border rounded px-3 py-1 mr-2" onClick={exportCsv}>Booking revenue CSV</button>
      <button type="button" className="border rounded px-3 py-1 mr-2" onClick={exportExpenses}>Expense register CSV</button>
      <button type="button" className="border rounded px-3 py-1" onClick={() => download("spires-settlements.csv", ["id,driver,month,status,reference,fare_pence,commission_pence,due_pence", ...settlements.map((row: any) => [row.id, driverName(row.driverId), row.month, row.status, row.reference, row.farePence, row.commissionPence, row.duePence].join(","))].join("\n"), "text/csv")}>Settlements CSV</button>
      <p className="text-xs text-slate-500">{lines.length} driver journey lines · {expenses.length} expense records · {settlements.length} settlements</p>
    </div>
  );
}
