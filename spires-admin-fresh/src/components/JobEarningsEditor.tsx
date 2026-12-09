import React from "react";
import { jobPosition, type EarnMode, type StaffEarningInput } from "../utils/staffEarnings";
import { formatPence, poundsToPence } from "../utils/companyFinance";

type Staff = { id?: string; name?: string; staffRole?: string };

const MODES: [EarnMode, string][] = [
  ["pending", "Pending review"],
  ["month_end", "Decide at month-end"],
  ["fixed", "Fixed amount"],
  ["percent", "Percentage of the fare"],
  ["spires_retains", "Fixed amount kept by Spires"],
  ["hourly", "Hourly"],
  ["daily", "Daily"],
  ["full_fare", "Full fare kept by the driver"],
  ["manual", "Manual amount"],
];

export default function JobEarningsEditor({
  farePounds,
  staff,
  rows,
  onChange,
}: {
  farePounds: number;
  staff: Staff[];
  rows: StaffEarningInput[];
  onChange: (rows: StaffEarningInput[]) => void;
}) {
  const farePence = Math.round((Number(farePounds) || 0) * 100);
  const position = jobPosition({ farePence, staff: rows });
  const update = (index: number, patch: Partial<StaffEarningInput>) => {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  return (
    <div className="finance-stack">
      <p className="finance-message">Earnings stay pending until an amount is agreed. A deposit is a customer payment and is not treated as profit.</p>
      {rows.map((row, index) => (
        <div key={`${row.staffId}-${index}`} className="grid md:grid-cols-4 gap-2">
          <select className="border rounded px-2 py-1" value={row.staffId} onChange={(event) => {
            const person = staff.find((item) => item.id === event.target.value);
            update(index, { staffId: event.target.value, role: person?.staffRole === "pa" ? "pa" : "driver" });
          }}>
            <option value="">Choose a person</option>
            {staff.filter((person) => person.id).map((person) => (
              <option key={person.id} value={person.id}>{person.name}{person.staffRole === "pa" ? " · PA" : ""}</option>
            ))}
          </select>
          <select className="border rounded px-2 py-1" value={row.leg || "booking"} onChange={(event) => update(index, { leg: event.target.value })}>
            <option value="booking">Whole booking</option>
            <option value="outbound">Outbound</option>
            <option value="return">Return</option>
          </select>
          <select className="border rounded px-2 py-1" value={row.mode} onChange={(event) => update(index, { mode: event.target.value as EarnMode })}>
            {MODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <input className="border rounded px-2 py-1" placeholder={row.mode === "percent" ? "Percent" : row.mode === "hourly" || row.mode === "daily" ? "Hours or days" : "£"} value={row.mode === "percent" ? row.percent ?? "" : row.mode === "hourly" || row.mode === "daily" ? row.hours ?? "" : row.amountPence == null ? "" : (row.amountPence / 100).toFixed(2)} onChange={(event) => {
            if (row.mode === "percent") update(index, { percent: Number(event.target.value) });
            else if (row.mode === "hourly" || row.mode === "daily") update(index, { hours: Number(event.target.value) });
            else update(index, { amountPence: poundsToPence(event.target.value) });
          }} />
          {(row.mode === "hourly" || row.mode === "daily") && (
            <input className="border rounded px-2 py-1" placeholder="Rate £" value={row.ratePence == null ? "" : (row.ratePence / 100).toFixed(2)} onChange={(event) => update(index, { ratePence: poundsToPence(event.target.value) })} />
          )}
          <input className="border rounded px-2 py-1" placeholder="Collected by this person £" value={row.collectedPence ? (row.collectedPence / 100).toFixed(2) : ""} onChange={(event) => update(index, { collectedPence: poundsToPence(event.target.value) || 0 })} />
          <button type="button" className="border rounded px-2 py-1" onClick={() => onChange(rows.filter((_, i) => i !== index))}>Remove</button>
        </div>
      ))}
      <button type="button" className="border rounded px-3 py-1" onClick={() => onChange([...rows, { staffId: "", role: "driver", leg: "booking", mode: "pending", collectedPence: 0 }])}>Add earnings</button>
      <p className="finance-message">
        {position.pending ? "Earnings pending review. Company retained income is not calculated yet." : `Staff earnings ${formatPence(position.staffEarningsPence || 0)}. Company retained ${formatPence(position.retainedPence || 0)}. Outstanding staff payment ${formatPence(position.outstandingStaffPence || 0)}. Owed back ${formatPence(position.owedBackPence || 0)}.`}
      </p>
    </div>
  );
}
