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
  ["custom", "Custom dates"],
];

const COST_CATEGORIES = ["fuel", "charging", "parking", "tolls", "subcontracted driver", "vehicle", "advertising", "other"];

function delta(current: number, previous: number): string {
  const diff = current - previous;
  const sign = diff > 0 ? "+" : "";
  return `${sign}${formatGbp(diff)} versus the previous period`;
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
  const [drill, setDrill] = useState<ReportDrill | null>("revenue");
  const [expenses, setExpenses] = useState<OperatingExpense[]>([]);
  const [invoices, setInvoices] = useState<GeneratedGeneralInvoice[]>([]);
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState("fuel");
  const [amount, setAmount] = useState("");
  const [costDate, setCostDate] = useState("");
  const [note, setNote] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [sourceExpenseId, setSourceExpenseId] = useState("");
  const [estimate, setEstimate] = useState(false);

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
    }, () => setMessage("Recorded costs could not be loaded."));
    return unsub;
  }, []);

  useEffect(() => {
    let active = true;
    loadGeneralInvoiceVault()
      .then((vault) => { if (active) setInvoices(vault.invoices || []); })
      .catch(() => { if (active) setMessage("Account invoices could not be loaded. Booking totals are still shown."); });
    return () => { active = false; };
  }, []);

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
  const saveCost = async (event: React.FormEvent) => {
    event.preventDefault();
    const pounds = Number(amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(costDate) || !Number.isFinite(pounds) || pounds < 0) {
      setMessage("Enter a date and an amount.");
      return;
    }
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
    }
  };

  return (
    <section className="advertising-results business-reports">
      <header>
        <h1>Business reports</h1>
        <p>Completed-job revenue uses the service date. Payments use the payment date. Account invoices are not added on top of the bookings they contain.</p>
      </header>
      <div className="advertising-results__presets" role="group" aria-label="Report dates">
        {PRESETS.map(([id, label]) => (
          <button key={id} type="button" className={preset === id ? "is-active" : ""} aria-pressed={preset === id} onClick={() => setPreset(id)}>{label}</button>
        ))}
      </div>
      {preset === "custom" ? (
        <form className="advertising-results__filters">
          <label>From <input className="form-input" type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} /></label>
          <label>To <input className="form-input" type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} /></label>
        </form>
      ) : null}
      <p>{report.from} to {report.to}. Previous period {report.previousFrom} to {report.previousTo}. Dates are United Kingdom dates. Amounts are GBP.</p>
      {message ? <p role="status">{message}</p> : null}
      <div className="ads-simple-figures">
        <Metric title="Completed-job revenue" value={report.revenuePence} compare={delta(report.revenuePence, report.previousRevenuePence)} basis={report.dateBases.revenue} active={drill === "revenue"} onClick={() => setDrill("revenue")} />
        <Metric title="Payments received" value={report.paymentsReceivedPence} compare={`${delta(report.paymentsReceivedPence, report.previousPaymentsReceivedPence)}. Refunds ${formatGbp(report.refundsPence)}.`} basis={report.dateBases.payments} active={drill === "payments"} onClick={() => setDrill("payments")} />
        <Metric title="Refunds" value={report.refundsPence} compare={delta(report.refundsPence, report.previousRefundsPence)} basis="Refund date on the payment entry." active={drill === "refunds"} onClick={() => setDrill("refunds")} />
        <Metric title="Outstanding on completed work" value={report.outstandingPence} compare={`Individual ${formatGbp(report.outstandingIndividualPence)}. Account ${formatGbp(report.outstandingAccountPence)}.`} basis={report.dateBases.outstanding} active={drill === "outstanding"} onClick={() => setDrill("outstanding")} />
        <Metric title="Upcoming balances" value={report.upcomingBalancePence} compare="Not included in completed-job revenue." basis={report.dateBases.upcoming} active={drill === "upcoming"} onClick={() => setDrill("upcoming")} />
        <Metric title="Recorded costs" value={report.recordedCostPence} compare={`Estimates ${formatGbp(report.estimateCostPence)}. Unallocated remainder ${formatGbp(report.unallocatedCostPence)}.`} basis={report.dateBases.expenses} active={drill === "expenses"} onClick={() => setDrill("expenses")} />
        <Metric title="Revenue less recorded costs" value={report.contributionPence} compare={report.costsIncompleteJobs ? `${report.costsIncompleteJobs} completed jobs have incomplete cost data.` : "Recorded costs are present on the completed jobs in this range."} basis={report.dateBases.contribution} active={drill === "contribution"} onClick={() => setDrill("contribution")} />
      </div>

      <LineTable title="Records" lines={lines} bookings={bookings} onOpenBooking={onOpenBooking} />

      <h2>Needs a payment date</h2>
      <LineTable title="Review" lines={report.review} bookings={bookings} onOpenBooking={onOpenBooking} />

      <Breakdown title="Service" rows={report.services} />
      <Breakdown title="Route and airport" rows={report.routes} />
      <Breakdown title="Vehicle" rows={report.vehicles} />
      <Breakdown title="Driver" rows={report.drivers} />

      <h2>Account customers</h2>
      <p>Uninvoiced is completed account work with no invoice link. Invoice totals are not added to revenue.</p>
      <div className="table-scroll">
        <table className="plain-table">
          <thead><tr><th>Customer</th><th>Uninvoiced</th><th>Invoices raised</th><th>Payments on the jobs</th><th>Overdue</th></tr></thead>
          <tbody>
            {report.accounts.length ? report.accounts.map((row) => (
              <tr key={row.name}><td>{row.name}</td><td>{formatGbp(row.uninvoicedPence)}</td><td>{formatGbp(row.invoicedPence)}</td><td>{formatGbp(row.paymentsPence)}</td><td>{formatGbp(row.overduePence)}</td></tr>
            )) : <tr><td colSpan={5}>No account customers in the loaded records.</td></tr>}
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
        <label>Booking
          <select className="form-input" value={bookingId} onChange={(event) => setBookingId(event.target.value)}>
            <option value="">Not tied to a booking</option>
            {bookings.slice(0, 300).map((row) => <option key={row.id} value={row.id}>{row.bookingNumber || row.id}</option>)}
          </select>
        </label>
        <label>Vehicle
          <select className="form-input" value={vehicleId} onChange={(event) => setVehicleId(event.target.value)}>
            <option value="">Not tied to a vehicle</option>
            {vehicles.map((row) => <option key={row.id} value={row.id}>{row.registration}</option>)}
          </select>
        </label>
        <label>Allocated from cost id
          <input className="form-input" value={sourceExpenseId} onChange={(event) => setSourceExpenseId(event.target.value)} placeholder="Leave blank unless this is part of a general cost" />
        </label>
        <label>Note <input className="form-input" value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <label><input type="checkbox" checked={estimate} onChange={(event) => setEstimate(event.target.checked)} /> Estimate, kept separate from recorded costs</label>
        <button className="btn btn-primary" type="submit">Save cost</button>
      </form>
    </section>
  );
}

function drillLines(report: BusinessReport, drill: ReportDrill | null): ReportLine[] {
  if (drill === "payments") return report.paymentLines;
  if (drill === "refunds") return report.refundLines;
  if (drill === "outstanding") return report.outstandingLines;
  if (drill === "upcoming") return report.upcomingLines;
  if (drill === "expenses" || drill === "contribution") return report.expenseLines;
  return report.revenueLines;
}

function Metric({ title, value, compare, basis, active, onClick }: { title: string; value: number; compare: string; basis: string; active: boolean; onClick: () => void }) {
  return (
    <article>
      <button type="button" onClick={onClick} aria-pressed={active}>
        <span>{title}</span>
        <strong>{formatGbp(value)}</strong>
      </button>
      <p>{compare}</p>
      <p>{basis}</p>
    </article>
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
                  <td>{line.date || "No date"}</td>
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
          <thead><tr><th>Name</th><th>Jobs</th><th>Revenue</th><th>Recorded direct costs</th><th>Contribution</th><th>Incomplete costs</th><th>Miles</th><th>Contribution per mile</th></tr></thead>
          <tbody>
            {rows.length ? rows.map((row) => (
              <tr key={row.name}>
                <td>{row.name}</td>
                <td>{row.jobs}</td>
                <td>{formatGbp(row.revenuePence)}</td>
                <td>{formatGbp(row.directCostPence)}</td>
                <td>{formatGbp(row.contributionPence)}</td>
                <td>{row.costsIncomplete}</td>
                <td>{row.miles == null ? "Not recorded" : row.miles}</td>
                <td>{row.contributionPerMilePence == null ? "Not enough mileage or cost data" : formatGbp(row.contributionPerMilePence)}</td>
              </tr>
            )) : <tr><td colSpan={8}>No completed jobs in this range.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
