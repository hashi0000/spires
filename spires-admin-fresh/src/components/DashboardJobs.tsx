import React, { useEffect, useMemo, useState } from "react";
import type { Booking, Driver, Vehicle } from "../types/types";
import { db } from "../utils/firebase";
import { suggestVehicleForDriver, vehicleOptionLabel } from "../utils/allocation";
import { whatsappHref } from "../utils/familyJobs";
import {
  attentionJobs,
  checkAllocation,
  countdown,
  dayHeading,
  journeyKind,
  jobsInWindow,
  pickupClock,
  shortPlace,
  statusTone,
  type AttentionJob,
  type DashboardJob,
  type DashboardWindow,
} from "../utils/dashboardJobs";
import { londonDayKey } from "../utils/journeyLegs";
import { commitPairedAllocation, commitQuickAllocation, commitQuickLegComplete, commitQuickLegStatus } from "../utils/quickBookingWrite";

const WINDOWS: { id: DashboardWindow; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "week", label: "Next 7 days" },
  { id: "month", label: "Next 30 days" },
];

function driverName(drivers: Driver[], id: string): string {
  return drivers.find((driver) => driver.id === id)?.name || "Unassigned";
}

function vehicleName(vehicles: Vehicle[], id: string): string {
  const vehicle = vehicles.find((item) => item.id === id);
  return vehicle ? vehicleOptionLabel(vehicle) : "";
}

function JobRow({
  job,
  drivers,
  vehicles,
  bookings,
  selected,
  onToggle,
  onOpen,
  actorUid,
  now,
}: {
  job: DashboardJob;
  drivers: Driver[];
  vehicles: Vehicle[];
  bookings: Booking[];
  selected: boolean;
  onToggle: (key: string) => void;
  onOpen: (booking: Booking) => void;
  actorUid: string;
  now: Date;
}) {
  const storedDriver = job.driverId;
  const storedVehicle = job.leg === "return" ? job.booking.returnVehicleId || "" : job.booking.vehicleId || "";
  const [editing, setEditing] = useState(!storedDriver);
  const [driverId, setDriverId] = useState(storedDriver);
  const [vehicleId, setVehicleId] = useState(storedVehicle);
  const [notice, setNotice] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [openRoute, setOpenRoute] = useState(false);

  useEffect(() => {
    setDriverId(storedDriver);
    setVehicleId(storedVehicle);
    setEditing(!storedDriver);
  }, [storedDriver, storedVehicle]);
  const key = `${job.booking.id || job.booking.bookingNumber}-${job.leg}`;
  const driver = drivers.find((item) => item.id === driverId);
  const vehicle = vehicles.find((item) => item.id === vehicleId);
  const check = checkAllocation({ booking: job.booking, leg: job.leg, driver, vehicle, bookings });
  const tone = statusTone(job);
  const soon = !job.overdue && job.pickupAt.getTime() - now.getTime() <= 24 * 60 * 60 * 1000;
  const customerWa = whatsappHref(job.booking.hirerPhone, `Hello ${job.booking.hirerName}, this is Spires Taxis about booking ${job.booking.bookingNumber}.`);
  const driverWa = driver?.phoneNumber
    ? whatsappHref(driver.phoneNumber, `Spires Taxis job ${job.booking.bookingNumber} (${journeyKind(job.booking, job.leg)}). Pickup ${pickupClock(job.pickupAt)}. ${job.pickupLocation} to ${job.destination}.`)
    : "";

  const chooseDriver = (next: string) => {
    const person = drivers.find((item) => item.id === next);
    const suggestion = suggestVehicleForDriver({
      previousDriverId: driverId,
      nextDriverId: next,
      currentVehicleId: vehicleId,
      defaultVehicleId: person?.defaultVehicleId || "",
      secondaryVehicleId: person?.secondaryVehicleId || "",
      bookedType: job.booking.vehicleType,
      vehicles,
    });
    setDriverId(next);
    setVehicleId(suggestion.vehicleId);
    setNotice(suggestion.notice);
    setMessage("");
  };

  const save = async () => {
    if (check.block) {
      setMessage(check.block);
      return;
    }
    if (check.warnings.length && !window.confirm(`${check.warnings.join("\n")}\n\nAllocate this journey anyway?`)) return;
    setBusy(true);
    setMessage("");
    try {
      await commitQuickAllocation(db, job.booking, job.leg, driverId, vehicleId, bookings, { acknowledgeOverlap: true });
      setEditing(!driverId);
      setMessage(driverId ? "Driver allocated. This is the office allocation. Driver acceptance is not recorded on the booking." : "Driver removed from this journey.");
      if (driverWa && driverId) setNotice("Journey details can be sent to the driver on WhatsApp.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The allocation was not saved.");
    } finally {
      setBusy(false);
    }
  };

  const assignBoth = async () => {
    const outboundDriver = job.booking.driverId || "";
    if (!outboundDriver) return;
    const existing = job.booking.returnDriverId || "";
    const overwrite = Boolean(existing && existing !== outboundDriver);
    if (overwrite && !window.confirm("The return already has a different driver. Replace that allocation with the outbound driver?")) return;
    const person = drivers.find((item) => item.id === outboundDriver);
    const suggestion = suggestVehicleForDriver({
      previousDriverId: "",
      nextDriverId: outboundDriver,
      currentVehicleId: job.booking.vehicleId || "",
      defaultVehicleId: person?.defaultVehicleId || "",
      secondaryVehicleId: person?.secondaryVehicleId || "",
      bookedType: job.booking.vehicleType,
      vehicles,
    });
    const vehicleForBoth = job.booking.vehicleId || suggestion.vehicleId;
    if (!vehicleForBoth) {
      setMessage(suggestion.notice || "Choose a vehicle before assigning both journeys.");
      return;
    }
    setBusy(true);
    try {
      const outboundClash = checkAllocation({ booking: job.booking, leg: "outbound", driver: person, vehicle: vehicles.find((item) => item.id === vehicleForBoth), bookings });
      const returnClash = checkAllocation({ booking: job.booking, leg: "return", driver: person, vehicle: vehicles.find((item) => item.id === vehicleForBoth), bookings });
      const clashes = [outboundClash.block, returnClash.block].filter(Boolean);
      if (clashes.length) {
        setMessage(clashes.join(" "));
        setBusy(false);
        return;
      }
      const notes = [...outboundClash.warnings, ...returnClash.warnings];
      if (notes.length && !window.confirm(`${notes.slice(0, 4).join("\n")}\n\nAllocate both journeys anyway?`)) {
        setBusy(false);
        return;
      }
      await commitPairedAllocation(db, job.booking, outboundDriver, vehicleForBoth, overwrite, bookings, { acknowledgeOverlap: true });
      setMessage("The same driver is allocated to both journeys.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Both journeys were not allocated.");
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (next: "confirmed" | "completed" | "cancelled") => {
    const label = next === "completed" ? "Mark this journey completed" : next === "cancelled" ? "Cancel this return" : "Confirm this journey";
    if (!window.confirm(`${label}? The fare and payment are left unchanged.`)) return;
    setBusy(true);
    try {
      if (next === "completed") await commitQuickLegComplete(db, job.booking, job.leg, actorUid);
      else await commitQuickLegStatus(db, job.booking, job.leg, next, actorUid);
      setMessage(next === "completed" ? "This journey is marked completed." : next === "cancelled" ? "This return is cancelled." : "This journey is confirmed.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The journey was not updated.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className={`ops-row${soon ? " ops-row--soon" : ""}`}>
      <td className="ops-check">
        <input type="checkbox" aria-label={`Select ${job.booking.hirerName} ${job.leg}`} checked={selected} onChange={() => onToggle(key)} />
      </td>
      <td>
        <div className="ops-time">{pickupClock(job.pickupAt)}</div>
        <div className="ops-muted">{countdown(job, now)}</div>
      </td>
      <td>
        <div className="ops-name">{job.booking.hirerName}</div>
        <div className="ops-muted">{job.booking.bookingNumber}</div>
      </td>
      <td>
        <button type="button" className="ops-route" onClick={() => setOpenRoute((value) => !value)} aria-expanded={openRoute}>
          {shortPlace(job.pickupLocation)} → {shortPlace(job.destination)}
        </button>
        {openRoute ? <div className="ops-muted">{job.pickupLocation} → {job.destination}</div> : null}
      </td>
      <td>{journeyKind(job.booking, job.leg)}</td>
      <td>
        {editing ? (
          <div className="ops-allocate">
            <select aria-label={`Driver for ${job.booking.bookingNumber} ${job.leg}`} value={driverId} onChange={(event) => chooseDriver(event.target.value)}>
              <option value="">Unassigned</option>
              {drivers.filter((item) => item.active && item.id && item.staffRole !== "pa").map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <select aria-label={`Vehicle for ${job.booking.bookingNumber} ${job.leg}`} value={vehicleId} onChange={(event) => { setVehicleId(event.target.value); setNotice(""); }}>
              <option value="">Vehicle</option>
              {vehicles.filter((item) => item.id).map((item) => (
                <option key={item.id} value={item.id}>{vehicleOptionLabel(item)}</option>
              ))}
            </select>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || Boolean(check.block)} onClick={() => void save()}>
              {storedDriver ? "Save change" : "Allocate driver"}
            </button>
          </div>
        ) : (
          <div>
            <div>{driverName(drivers, storedDriver)}</div>
            <div className="ops-muted">{vehicleName(vehicles, storedVehicle) || "Vehicle not recorded"} · Office allocated</div>
            <button type="button" className="ops-link" onClick={() => setEditing(true)}>Change</button>
          </div>
        )}
        {notice ? <p className="ops-muted">{notice}</p> : null}
        {check.block ? <p className="ops-urgent">{check.block}</p> : null}
        {check.warnings.slice(0, 2).map((warning) => <p key={warning} className={warning.includes("90 minutes") ? "ops-urgent" : "ops-muted"}>{warning}</p>)}
        {job.leg === "return" && !storedDriver ? <p className="ops-urgent">Driver not confirmed</p> : null}
        {job.leg === "return" && job.booking.driverId ? (
          <button type="button" className="ops-link" onClick={() => void assignBoth()}>Assign same driver to both journeys</button>
        ) : null}
      </td>
      <td><span className={`ops-pill ops-pill--${tone}`}>{job.statusLabel}</span></td>
      <td>
        <div className="ops-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(job.booking)}>Open</button>
          {customerWa ? <a className="btn btn-secondary btn-sm" href={customerWa} target="_blank" rel="noreferrer">WhatsApp customer</a> : null}
          {driverWa && storedDriver ? <a className="btn btn-secondary btn-sm" href={driverWa} target="_blank" rel="noreferrer">WhatsApp driver</a> : null}
          {job.booking.status === "pending" || job.booking.status === "awaiting_customer_confirmation" ? (
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void setStatus("confirmed")}>Confirm</button>
          ) : null}
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void setStatus("completed")}>Complete</button>
        </div>
        {message ? <p className="ops-muted" role="status">{message}</p> : null}
      </td>
    </tr>
  );
}

export default function DashboardJobs({
  bookings,
  drivers,
  vehicles,
  now,
  onOpenBooking,
  actorUid,
}: {
  bookings: Booking[];
  drivers: Driver[];
  vehicles: Vehicle[];
  now: Date;
  onOpenBooking: (booking: Booking) => void;
  actorUid: string;
}) {
  const [windowId, setWindowId] = useState<DashboardWindow>("week");
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkDriver, setBulkDriver] = useState("");
  const [bulkVehicle, setBulkVehicle] = useState("");
  const [bulkMessage, setBulkMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const jobs = useMemo(() => jobsInWindow(bookings, now, windowId), [bookings, now, windowId]);
  const attention = useMemo(() => attentionJobs(bookings, now), [bookings, now]);
  const today = londonDayKey(now);
  const groups = jobs.reduce<Array<{ day: string; jobs: DashboardJob[] }>>((list, job) => {
    const last = list[list.length - 1];
    if (!last || last.day !== job.day) list.push({ day: job.day, jobs: [job] });
    else last.jobs.push(job);
    return list;
  }, []);
  const selectedJobs = jobs.filter((job) => selected.includes(`${job.booking.id || job.booking.bookingNumber}-${job.leg}`));

  const toggle = (key: string) => {
    setSelected((current) => current.includes(key) ? current.filter((item) => item !== key) : current.concat(key));
  };

  const chooseBulkDriver = (next: string) => {
    const person = drivers.find((item) => item.id === next);
    const suggestion = suggestVehicleForDriver({
      previousDriverId: bulkDriver,
      nextDriverId: next,
      currentVehicleId: bulkVehicle,
      defaultVehicleId: person?.defaultVehicleId || "",
      secondaryVehicleId: person?.secondaryVehicleId || "",
      bookedType: "",
      vehicles,
    });
    setBulkDriver(next);
    setBulkVehicle(suggestion.vehicleId);
  };

  const runBulk = async (mode: "allocate" | "vehicle" | "clear") => {
    if (!selectedJobs.length) return;
    if (mode === "allocate" && !bulkDriver) {
      setBulkMessage("Choose a driver first.");
      return;
    }
    if (mode === "allocate" && !bulkVehicle) {
      setBulkMessage("Choose which vehicle for this driver, then allocate.");
      return;
    }
    if (mode === "vehicle" && !bulkVehicle) {
      setBulkMessage("Choose a vehicle first.");
      return;
    }
    const blocked: string[] = [];
    const warnings: string[] = [];
    if (mode !== "clear") {
      selectedJobs.forEach((job) => {
        const driverId = mode === "vehicle" ? job.driverId : bulkDriver;
        const person = drivers.find((item) => item.id === driverId);
        const vehicle = vehicles.find((item) => item.id === bulkVehicle);
        const check = checkAllocation({ booking: job.booking, leg: job.leg, driver: person, vehicle, bookings });
        if (check.block) blocked.push(`${job.booking.bookingNumber}: ${check.block}`);
        else warnings.push(...check.warnings.map((warning) => `${job.booking.bookingNumber}: ${warning}`));
      });
    }
    if (blocked.length) {
      setBulkMessage(blocked.join(" "));
      return;
    }
    const countLabel = `${selectedJobs.length} journey${selectedJobs.length === 1 ? "" : "s"}`;
    const prompt = mode === "clear"
      ? `Remove the driver from ${countLabel}? Fares and payments stay as they are.`
      : mode === "vehicle"
        ? `${warnings.slice(0, 6).join("\n")}\n\nChange the vehicle on ${countLabel}? The driver, fare and payment stay as they are.`
        : `${warnings.slice(0, 6).join("\n")}\n\nAllocate ${countLabel}?`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setBulkMessage("");
    let saved = 0;
    for (const job of selectedJobs) {
      const driverId = mode === "clear" ? "" : mode === "vehicle" ? job.driverId : bulkDriver;
      const vehicleId = mode === "clear" ? "" : bulkVehicle;
      try {
        await commitQuickAllocation(db, job.booking, job.leg, driverId, vehicleId, bookings, { acknowledgeOverlap: true });
        saved += 1;
      } catch (error) {
        setBulkMessage(error instanceof Error ? error.message : "One journey was not saved.");
        break;
      }
    }
    setBusy(false);
    setSelected([]);
    if (saved) setBulkMessage(`${saved} journey${saved === 1 ? "" : "s"} updated. Customer fares and payments were not changed.`);
  };

  const completeAttention = async (rows: AttentionJob[]) => {
    const names = rows.map((job) => `${job.booking.hirerName} (${job.booking.bookingNumber})`).join(", ");
    if (!window.confirm(`Mark ${rows.length} return${rows.length === 1 ? "" : "s"} completed?\n${names}\n\nThis does not happen from the date alone.`)) return;
    setBusy(true);
    for (const job of rows) {
      try {
        await commitQuickLegComplete(db, job.booking, job.leg, actorUid);
      } catch (error) {
        setBulkMessage(error instanceof Error ? error.message : "A return was not completed.");
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    setBulkMessage(`${rows.length} return${rows.length === 1 ? "" : "s"} marked completed.`);
  };

  return (
    <section className="ops-jobs">
      <div className="ops-jobs__head">
        <div>
          <h3>Upcoming jobs</h3>
          <p>Each journey is listed on its own pickup. A return stays separate from the outbound.</p>
        </div>
        <div className="ops-filters" role="group" aria-label="Upcoming jobs">
          {WINDOWS.map((item) => (
            <button key={item.id} type="button" className={windowId === item.id ? "is-active" : ""} aria-pressed={windowId === item.id} onClick={() => { setWindowId(item.id); setSelected([]); }}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {selectedJobs.length > 0 ? (
        <div className="ops-toolbar">
          <strong>{selectedJobs.length} selected</strong>
          <select aria-label="Driver for selected journeys" value={bulkDriver} onChange={(event) => chooseBulkDriver(event.target.value)}>
            <option value="">Choose a driver</option>
            {drivers.filter((item) => item.active && item.id && item.staffRole !== "pa").map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
          <select aria-label="Vehicle for selected journeys" value={bulkVehicle} onChange={(event) => setBulkVehicle(event.target.value)}>
            <option value="">Vehicle</option>
            {vehicles.filter((item) => item.id).map((item) => (
              <option key={item.id} value={item.id}>{vehicleOptionLabel(item)}</option>
            ))}
          </select>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void runBulk("allocate")}>Allocate driver</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void runBulk("vehicle")}>Change vehicle</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void runBulk("clear")}>Remove driver allocation</button>
          <button type="button" className="ops-link" onClick={() => setSelected([])}>Clear selection</button>
          {bulkMessage ? <span role="status">{bulkMessage}</span> : null}
        </div>
      ) : null}
      {jobs.length === 0 ? <p className="ops-empty">No upcoming jobs in this period.</p> : (
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th></th>
                <th>Pickup</th>
                <th>Customer</th>
                <th>Route</th>
                <th>Journey</th>
                <th>Driver and vehicle</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <React.Fragment key={group.day}>
                  <tr className="ops-day"><td colSpan={8}>{dayHeading(group.day, today)} · {group.jobs.length}</td></tr>
                  {group.jobs.map((job) => (
                    <JobRow
                      key={`${job.booking.id || job.booking.bookingNumber}-${job.leg}`}
                      job={job}
                      drivers={drivers}
                      vehicles={vehicles}
                      bookings={bookings}
                      selected={selected.includes(`${job.booking.id || job.booking.bookingNumber}-${job.leg}`)}
                      onToggle={toggle}
                      onOpen={onOpenBooking}
                      actorUid={actorUid}
                      now={now}
                    />
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details className="ops-attention" id="ops-attention">
        <summary>Requires attention · {attention.length} historical {attention.length === 1 ? "journey" : "journeys"}</summary>
        {attention.length === 0 ? <p>No historical journey is waiting for review.</p> : (
          <>
            <p>These are earlier journeys that are still open. They are not completed from the pickup date.</p>
            {attention.some((job) => job.leg === "return") ? (
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void completeAttention(attention.filter((job) => job.leg === "return"))}>
                Mark listed returns completed
              </button>
            ) : null}
            <ul>
              {attention.map((job) => (
                <li key={`${job.booking.id || job.booking.bookingNumber}-${job.leg}-attention`}>
                  <div>
                    <strong>{job.booking.hirerName}</strong>
                    <span className="ops-muted"> {job.booking.bookingNumber} · {pickupClock(job.pickupAt)}</span>
                    <div>{shortPlace(job.pickupLocation)} → {shortPlace(job.destination)}</div>
                    <div className="ops-urgent">{job.reason}</div>
                  </div>
                  <div className="ops-actions">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenBooking(job.booking)}>Review</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                      if (!window.confirm(`Mark this journey completed for ${job.booking.hirerName}? The fare and payment stay unchanged.`)) return;
                      void commitQuickLegComplete(db, job.booking, job.leg, actorUid).catch((error) => setBulkMessage(error instanceof Error ? error.message : "Not completed."));
                    }}>Mark completed</button>
                    {job.leg === "return" ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                      if (window.confirm(`Cancel the return for ${job.booking.hirerName}? The fare and payment stay unchanged.`)) {
                        void commitQuickLegStatus(db, job.booking, "return", "cancelled", actorUid);
                      }
                    }}>Cancel return</button> : null}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenBooking(job.booking)}>Correct details</button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </details>
    </section>
  );
}
