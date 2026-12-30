import React, { useEffect, useMemo, useState } from "react";
import { addDoc, collection, onSnapshot, serverTimestamp } from "firebase/firestore";
import { db } from "../utils/firebase";
import type { Booking, Driver, Vehicle } from "../types/types";
import { loadGeneralInvoiceVault } from "../utils/generalInvoiceStorage";
import type { GeneratedGeneralInvoice } from "../utils/generalInvoiceTypes";
import {
  BusinessReport,
  OperatingExpense,
  ReportDrill,
  ReportLine,
  ReportPreset,
  buildBusinessReport,
  formatGbp,
  reportRange,
} from "../utils/businessReports";

const PRESETS: Array<[ReportPreset, string]> = [
  ["this_week", "This week"],
  ["last_week", "Last week"],
  ["this_month", "This month"],
  ["last_month", "Last month"],
  ["ytd", "Year to date"],
  ["all_time", "All time"],
  ["custom", "Custom dates"],
];

const COST_CATEGORIES = ["fuel", "charging", "parking", "tolls", "subcontracted driver", "vehicle", "advertising", "other"];
const PAGE_SIZE = 25;

function ukDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || "No date";
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function delta(current: number, previous: number): string {
  const diff = current - previous;
  const sign = diff > 0 ? "+" : "";
  return `${sign}${formatGbp(diff)} versus the previous period`;
}

function downloadCsv(filename: string, lines: ReportLine[]) {
  const rows = [["Date", "Record", "Detail", "Amount pence"], ...lines.map((line) => [line.date, line.bookingNumber, `${line.label}. ${line.detail}`, String(line.pence)])];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function BusinessReports({
  bookings,
  drivers,
  vehicles,
  onOpenBooking,
}: {
  bookings: Booking[];
  drivers: Driver[];
  vehicles: Vehicle[];
  onOpenBooking: (booking: Booking) => void;
}) {
  const [preset, setPreset] = useState<ReportPreset>("this_month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [section, setSection] = useState<"overview" | "performance" | "fleet" | "finances" | "reconciliation">("overview");
  const [drill, setDrill] = useState<ReportDrill | null>("revenue");
  const [attempt, setAttempt] = useState(0);
  const [expenses, setExpenses] = useState<OperatingExpense[]>([]);
  const [expensesState, setExpensesState] = useState<"loading" | "ready" | "error">("loading");
  const [invoices, setInvoices] = useState<GeneratedGeneralInvoice[]>([]);
  const [invoicesState, setInvoicesState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState("fuel");
  const [amount, setAmount] = useState("");
  const [costDate, setCostDate] = useState("");
  const [note, setNote] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [bookingQuery, setBookingQuery] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [vehicleQuery, setVehicleQuery] = useState("");
  const [sourceExpenseId, setSourceExpenseId] = useState("");
  const [estimate, setEstimate] = useState(false);
  const [savingCost, setSavingCost] = useState(false);
  const [tableQuery, setTableQuery] = useState("");
  const [sortKey, setSortKey] = useState<"date" | "amount">("date");
  const [page, setPage] = useState(0);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "operatingExpenses"), (snapshot) => {
      setExpenses(snapshot.docs.map((row) => {
        const data = row.data();
        return {
          id: row.id,
          date: String(data.date || ""),
          category: String(data.category || "other"),
          amountPence: Math.round(Number(data.amountPence) || 0),
          note: String(data.note || ""),
          bookingId: String(data.bookingId || ""),
          vehicleId: String(data.vehicleId || ""),
          sourceExpenseId: String(data.sourceExpenseId || ""),
          estimate: data.estimate === true,
        };
      }));
      setExpensesState("ready");
    }, () => {
      setExpensesState("error");

    });
    return unsub;
  }, [attempt]);

  useEffect(() => {
    let active = true;
    loadGeneralInvoiceVault()
      .then((vault) => { if (active) { setInvoices(vault.invoices || []); setInvoicesState("ready"); } })
      .catch(() => { if (active) { setInvoicesState("error"); } });
    return () => { active = false; };
  }, [attempt]);

  const range = reportRange(preset, new Date(), { from: customFrom, to: customTo });
  const driverLabels = useMemo(() => Object.fromEntries(drivers.map((driver) => [driver.id || "", driver.name])), [drivers]);
  const vehicleLabels = useMemo(() => Object.fromEntries(vehicles.map((vehicle) => [vehicle.id || "", vehicle.registration])), [vehicles]);
  const report = useMemo(() => buildBusinessReport({
    bookings,
    invoices,
    expenses,
    from: range.from,
    to: range.to,
    vehicleLabels,
    driverLabels,
  }), [bookings, invoices, expenses, range.from, range.to, vehicleLabels, driverLabels]);

  const lines = drillLines(report, drill);
  const filteredLines = useMemo(() => {
    const query = tableQuery.trim().toLowerCase();
    const rows = query
      ? lines.filter((line) => `${line.bookingNumber} ${line.label} ${line.detail} ${line.date}`.toLowerCase().includes(query))
      : lines.slice();
    rows.sort((a, b) => sortKey === "amount" ? b.pence - a.pence : String(b.date).localeCompare(String(a.date)));
    return rows;
  }, [lines, tableQuery, sortKey]);
  const pageCount = Math.max(1, Math.ceil(filteredLines.length / PAGE_SIZE));
  const pageLines = filteredLines.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  const bookingOptions = bookings.filter((row) => {
    const hay = `${row.bookingNumber || ""} ${row.hirerName || ""} ${row.id || ""}`.toLowerCase();
    return !bookingQuery.trim() || hay.includes(bookingQuery.trim().toLowerCase());
  }).slice(0, 80);
  const vehicleOptions = vehicles.filter((row) => !vehicleQuery.trim() || String(row.registration || "").toLowerCase().includes(vehicleQuery.trim().toLowerCase()));

  const saveCost = async (event: React.FormEvent) => {
    event.preventDefault();
    if (savingCost) return;
    const pounds = Number(amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(costDate) || !Number.isFinite(pounds) || pounds < 0) {
      setMessage("Enter a date and an amount.");
      return;
    }
    setSavingCost(true);
    try {
      await addDoc(collection(db, "operatingExpenses"), {
        date: costDate,
        category,
        amountPence: Math.round(pounds * 100),
        note: note.slice(0, 160),
        bookingId,
        vehicleId,
        sourceExpenseId,
        estimate,
        createdAt: serverTimestamp(),
      });
      setAmount("");
      setNote("");
      setMessage(estimate ? "Estimate saved. It is not in recorded costs." : "Cost saved.");
    } catch {
      setMessage("The cost was not saved.");
    } finally {
      setSavingCost(false);
    }
  };

  const comparison = preset === "all_time"
    ? "All time has no previous period."
    : `Previous period ${ukDate(report.previousFrom)} to ${ukDate(report.previousTo)}.`;

  return (
    <section className="advertising-results business-reports">
      <header>
        <h1>Business reports</h1>
        <p>Completed-job revenue uses the service date. Payments use the payment date. Account invoices are not added on top of the bookings they contain. Revenue less recorded costs is not a full profit figure when costs are missing.</p>
      </header>
      <div className="advertising-results__presets" role="group" aria-label="Report dates">
        {PRESETS.map(([id, label]) => (
          <button key={id} type="button" className={preset === id ? "is-active" : ""} aria-pressed={preset === id} onClick={() => { setPreset(id); setPage(0); }}>{label}</button>
        ))}
      </div>
      {preset === "custom" ? (
        <form className="advertising-results__filters">
          <label>From <input className="form-input" type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} /></label>
          <label>To <input className="form-input" type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} /></label>
        </form>
      ) : null}
      <p>{ukDate(report.from)} to {ukDate(report.to)}. {comparison} Dates are United Kingdom dates. Amounts are GBP.</p>
      {message ? <p role="status">{message}</p> : null}
      {expensesState === "error" || invoicesState === "error" ? (
        <button type="button" className="btn btn-secondary" onClick={() => {
          setExpensesState("loading");
          setInvoicesState("loading");
          setAttempt(value => value + 1);
        }}>Retry report data</button>
      ) : null}
      {expensesState === "error" ? <p role="alert">Recorded costs are unavailable. Cost totals may be incomplete.</p> : null}
      {invoicesState === "error" ? <p role="alert">Invoice history is unavailable. Booking totals are still shown.</p> : null}

      <div className="advertising-results__presets" role="tablist" aria-label="Report sections">
        {([
          ["overview", "Overview"],
          ["performance", "Performance"],
          ["fleet", "Fleet and drivers"],
          ["finances", "Finances"],
          ["reconciliation", "Reconciliation"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={section === id} className={section === id ? "is-active" : ""} onClick={() => setSection(id)}>{label}</button>
        ))}
      </div>

      {section === "overview" ? (
        <>
          <div className="ads-simple-figures business-reports__figures">
            <Metric title="Completed journey revenue" value={formatGbp(report.revenuePence)} compare={delta(report.revenuePence, report.previousRevenuePence)} basis={report.dateBases.revenue} active={drill === "revenue"} onClick={() => setDrill("revenue")} />
            <Metric title="Payments received" value={formatGbp(report.paymentsReceivedPence)} compare={delta(report.paymentsReceivedPence, report.previousPaymentsReceivedPence)} basis={report.dateBases.payments} active={drill === "payments"} onClick={() => setDrill("payments")} />
            <Metric title="Refunds" value={formatGbp(report.refundsPence)} compare={delta(report.refundsPence, report.previousRefundsPence)} basis="Refund date on the payment entry." active={drill === "refunds"} onClick={() => setDrill("refunds")} />
            <Metric title="Outstanding completed work" value={formatGbp(report.outstandingPence)} compare={`Individual ${formatGbp(report.outstandingIndividualPence)}. Account ${formatGbp(report.outstandingAccountPence)}.`} basis={report.dateBases.outstanding} active={drill === "outstanding"} onClick={() => setDrill("outstanding")} />
            <Metric title="Upcoming confirmed balances" value={formatGbp(report.upcomingBalancePence)} compare="Not included in completed-job revenue." basis={report.dateBases.upcoming} active={drill === "upcoming"} onClick={() => setDrill("upcoming")} />
            <Metric title="Completed booking count" value={String(report.completedBookingCount)} compare="Count of bookings with completed revenue in this range." basis={report.dateBases.revenue} active={drill === "revenue"} onClick={() => setDrill("revenue")} />
            <Metric title="Average booking value" value={report.averageBookingValuePence == null ? "No completed bookings" : formatGbp(report.averageBookingValuePence)} compare="Completed-job revenue divided by completed booking count." basis={report.dateBases.revenue} active={drill === "revenue"} onClick={() => setDrill("revenue")} />
            <Metric title="Recorded costs" value={expensesState === "ready" ? formatGbp(report.recordedCostPence) : expensesState === "loading" ? "Loading" : "Unavailable"} compare={`Estimates ${formatGbp(report.estimateCostPence)}. Unallocated remainder ${formatGbp(report.unallocatedCostPence)}.`} basis={report.dateBases.expenses} active={drill === "expenses"} onClick={() => setDrill("expenses")} />
            <Metric title="Revenue less recorded costs" value={expensesState === "ready" ? formatGbp(report.contributionPence) : "Unavailable"} compare={report.costsIncompleteJobs ? `${report.costsIncompleteJobs} completed jobs have incomplete cost data. This is not a full profit figure.` : "Recorded costs are present on the completed jobs in this range. This is still not a full profit figure."} basis={report.dateBases.contribution} active={drill === "contribution"} onClick={() => setDrill("contribution")} />
          </div>
          <Trend title="Daily completed revenue" lines={report.revenueLines} mode="day" />
        </>
      ) : null}

      {section === "performance" ? (
        <>
          <Trend title="Daily completed revenue" lines={report.revenueLines} mode="day" />
          <Trend title="Weekly completed revenue" lines={report.revenueLines} mode="week" />
          <Trend title="Monthly completed revenue" lines={report.revenueLines} mode="month" />
          <p>Previous period revenue {formatGbp(report.previousRevenuePence)}. Current period {formatGbp(report.revenuePence)}. Completed bookings {report.completedBookingCount}.</p>
          <Breakdown title="Service" rows={report.services} />
          <Breakdown title="Airport and route" rows={report.routes} />
        </>
      ) : null}

      {section === "fleet" ? (
        <>
          <p>Requested vehicle class and the recorded registration are shown together where a vehicle was assigned. Missing mileage is marked, not treated as zero.</p>
          <Breakdown title="Vehicle" rows={report.vehicles} />
          <Breakdown title="Driver" rows={report.drivers} />
        </>
      ) : null}

      {section === "finances" ? (
        <>
          <h2>Account customers</h2>
          <p>Uninvoiced is completed account work with no invoice link. Invoice totals are not added to revenue.</p>
          <div className="table-scroll">
            <table className="plain-table">
              <thead><tr><th>Customer</th><th>Uninvoiced</th><th>Invoices raised</th><th>Payments on the jobs</th><th>Overdue</th></tr></thead>
              <tbody>
                {report.accounts.length ? report.accounts.map((row) => (
                  <tr key={row.name}><td>{row.name}</td><td>{formatGbp(row.uninvoicedPence)}</td><td>{formatGbp(row.invoicedPence)}</td><td>{formatGbp(row.paymentsPence)}</td><td>{formatGbp(row.overduePence)}</td></tr>
                )) : <tr><td colSpan={5}>{invoicesState === "ready" ? "No account customers in the loaded records." : "Account invoices are not loaded."}</td></tr>}
              </tbody>
            </table>
          </div>
          <h2>Record a cost</h2>
          <form className="advertising-results__panel" onSubmit={saveCost}>
            <label>Date <input className="form-input" type="date" value={costDate} onChange={(event) => setCostDate(event.target.value)} required /></label>
            <label>Category
              <select className="form-input" value={category} onChange={(event) => setCategory(event.target.value)}>
                {COST_CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label>Amount (£) <input className="form-input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
            <label>Find a booking <input className="form-input" value={bookingQuery} onChange={(event) => setBookingQuery(event.target.value)} /></label>
            <label>Booking
              <select className="form-input" value={bookingId} onChange={(event) => setBookingId(event.target.value)}>
                <option value="">Not tied to a booking</option>
                {bookingOptions.map((row) => <option key={row.id} value={row.id}>{row.bookingNumber || row.id} · {row.hirerName}</option>)}
              </select>
            </label>
            <label>Find a vehicle <input className="form-input" value={vehicleQuery} onChange={(event) => setVehicleQuery(event.target.value)} /></label>
            <label>Vehicle
              <select className="form-input" value={vehicleId} onChange={(event) => setVehicleId(event.target.value)}>
                <option value="">Not tied to a vehicle</option>
                {vehicleOptions.map((row) => <option key={row.id} value={row.id}>{row.registration}</option>)}
              </select>
            </label>
            <label>Allocated from cost id
              <input className="form-input" value={sourceExpenseId} onChange={(event) => setSourceExpenseId(event.target.value)} placeholder="Leave blank unless this is part of a general cost" />
            </label>
            <label>Note <input className="form-input" value={note} onChange={(event) => setNote(event.target.value)} /></label>
            <label><input type="checkbox" checked={estimate} onChange={(event) => setEstimate(event.target.checked)} /> Estimate, kept separate from recorded costs</label>
            <button className="btn btn-primary" type="submit" disabled={savingCost}>{savingCost ? "Saving…" : "Save cost"}</button>
          </form>
        </>
      ) : null}

      {section === "reconciliation" ? (
        <>
          <h2>Needs office review</h2>
          <p>These records are listed for manual review. Nothing is corrected automatically.</p>
          <LineTable title="Review" lines={report.review} bookings={bookings} onOpenBooking={onOpenBooking} />
        </>
      ) : null}

      {section !== "reconciliation" ? (
        <>
          <div className="advertising-results__filters">
            <label>Search records <input className="form-input" value={tableQuery} onChange={(event) => { setTableQuery(event.target.value); setPage(0); }} /></label>
            <label>Sort
              <select className="form-input" value={sortKey} onChange={(event) => setSortKey(event.target.value as "date" | "amount")}>
                <option value="date">Date</option>
                <option value="amount">Amount</option>
              </select>
            </label>
            <button type="button" className="btn" onClick={() => downloadCsv(`spires-report-${drill || "revenue"}.csv`, filteredLines)}>Export CSV</button>
          </div>
          <LineTable title="Records" lines={pageLines} bookings={bookings} onOpenBooking={onOpenBooking} />
          <p>
            <button type="button" className="btn" disabled={page <= 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Previous</button>
            {" "}Page {page + 1} of {pageCount}{" "}
            <button type="button" className="btn" disabled={page + 1 >= pageCount} onClick={() => setPage((value) => value + 1)}>Next</button>
          </p>
        </>
      ) : null}
    </section>
  );
}

function drillLines(report: BusinessReport, drill: ReportDrill | null): ReportLine[] {
  if (drill === "payments") return report.paymentLines;
  if (drill === "refunds") return report.refundLines;
  if (drill === "outstanding") return report.outstandingLines;
  if (drill === "upcoming") return report.upcomingLines;
  if (drill === "expenses") return report.expenseLines;
  if (drill === "contribution") return [...report.revenueLines, ...report.expenseLines];
  return report.revenueLines;
}

function Metric({ title, value, compare, basis, active, onClick }: { title: string; value: string; compare: string; basis: string; active: boolean; onClick: () => void }) {
  return (
    <article>
      <button type="button" onClick={onClick} aria-pressed={active}>
        <span>{title}</span>
        <strong>{value}</strong>
      </button>
      <p>{compare}</p>
      <p>{basis}</p>
    </article>
  );
}

function weekKey(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, date));
  const weekday = utc.getUTCDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  utc.setUTCDate(utc.getUTCDate() - back);
  return utc.toISOString().slice(0, 10);
}

function Trend({ title, lines, mode }: { title: string; lines: ReportLine[]; mode: "day" | "week" | "month" }) {
  const groups = new Map<string, number>();
  for (const line of lines) {
    if (!line.date) continue;
    const key = mode === "month" ? line.date.slice(0, 7) : mode === "week" ? weekKey(line.date) : line.date;
    groups.set(key, (groups.get(key) || 0) + line.pence);
  }
  const rows = Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-14);
  const max = Math.max(1, ...rows.map((row) => row[1]));
  return (
    <div>
      <h2>{title}</h2>
      {rows.length ? (
        <ul className="advertising-results__bars">
          {rows.map(([key, pence]) => (
            <li key={key}>
              <span>{mode === "month" ? key : ukDate(key)}</span>
              <span className="business-reports__bar" style={{ width: `${Math.max(8, Math.round((pence / max) * 100))}%` }} />
              <strong>{formatGbp(pence)}</strong>
            </li>
          ))}
        </ul>
      ) : <p>No completed revenue in this range.</p>}
    </div>
  );
}

function LineTable({ title, lines, bookings, onOpenBooking }: { title: string; lines: ReportLine[]; bookings: Booking[]; onOpenBooking: (booking: Booking) => void }) {
  return (
    <div>
      <h2>{title}</h2>
      <div className="table-scroll">
        <table className="plain-table">
          <thead><tr><th>Date</th><th>Record</th><th>Detail</th><th>Amount</th></tr></thead>
          <tbody>
            {lines.length ? lines.map((line) => {
              const booking = bookings.find((row) => row.id === line.bookingId);
              return (
                <tr key={line.id}>
                  <td>{ukDate(line.date)}</td>
                  <td>{booking ? <button type="button" className="btn btn-secondary" onClick={() => onOpenBooking(booking)}>{line.bookingNumber}</button> : line.bookingNumber}</td>
                  <td>{line.label}. {line.detail}</td>
                  <td>{formatGbp(line.pence)}</td>
                </tr>
              );
            }) : <tr><td colSpan={4}>Nothing in this range.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: BusinessReport["services"] }) {
  return (
    <div>
      <h2>{title}</h2>
      <div className="table-scroll">
        <table className="plain-table">
          <thead><tr><th>Name</th><th>Jobs</th><th>Revenue</th><th>Average fare</th><th>Recorded direct costs</th><th>Contribution</th><th>Incomplete costs</th><th>Miles</th><th>Contribution per mile</th></tr></thead>
          <tbody>
            {rows.length ? rows.map((row) => (
              <tr key={row.name}>
                <td>{row.name}</td>
                <td>{row.jobs}</td>
                <td>{formatGbp(row.revenuePence)}</td>
                <td>{row.jobs ? formatGbp(Math.round(row.revenuePence / row.jobs)) : "Not recorded"}</td>
                <td>{row.costsIncomplete && row.directCostPence === 0 ? "Missing" : formatGbp(row.directCostPence)}</td>
                <td>{row.costsIncomplete ? "Incomplete" : formatGbp(row.contributionPence)}</td>
                <td>{row.costsIncomplete}</td>
                <td>{row.miles == null ? "Not recorded" : row.miles}</td>
                <td>{row.contributionPerMilePence == null ? "Not enough mileage or cost data" : formatGbp(row.contributionPerMilePence)}</td>
              </tr>
            )) : <tr><td colSpan={9}>No completed jobs in this range.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
