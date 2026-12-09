import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Download, Mail, Send, Trash2, ArrowLeftRight } from "lucide-react";
import type { Booking, Driver, Vehicle } from "../types/types";
import { db, functions } from "../utils/firebase";
import { bookingMoney } from "../utils/bookingMoney";
import { allocationConflict, suggestVehicleForDriver, vehicleOptionLabel, vehicleSuitability } from "../utils/allocation";
import { commitQuickAllocation, commitQuickPayment } from "../utils/quickBookingWrite";
import { getCallableErrorMessage } from "../utils/callableErrorMessage";
import { poundsFromPence } from "../utils/jobCardActions";
import { paymentMethods } from "../utils/constants";

type LegName = "outbound" | "return" | "booking";

export function BookingRowMenu({
  booking,
  leg,
  drivers,
  vehicles,
  bookings,
  onOpen,
  onDelete,
  onDuplicate,
  onReturn,
  onPdf,
  onEmail,
  onRemind,
  emailLabel,
  busyEmail,
  busyRemind,
}: {
  booking: Booking;
  leg: LegName;
  drivers: Driver[];
  vehicles: Vehicle[];
  bookings: Booking[];
  onOpen: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onReturn: () => void;
  onPdf: () => void;
  onEmail: () => void;
  onRemind: () => void;
  emailLabel: string;
  busyEmail: boolean;
  busyRemind: boolean;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [panel, setPanel] = useState<"" | "pay">("");
  const storedDriver = leg === "return" ? booking.returnDriverId || "" : booking.driverId || "";
  const storedVehicle = leg === "return" ? booking.returnVehicleId || "" : booking.vehicleId || "";
  const [driverId, setDriverId] = useState(storedDriver);
  const [vehicleId, setVehicleId] = useState(storedVehicle);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>(booking.paymentMethod || "cash");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const money = bookingMoney(booking);
  const selectedDriver = drivers.find((driver) => driver.id === driverId);
  const vehicleChoices = [selectedDriver?.defaultVehicleId, selectedDriver?.secondaryVehicleId]
    .filter((id, index, all): id is string => Boolean(id) && all.indexOf(id) === index)
    .map((id) => vehicles.find((vehicle) => vehicle.id === id))
    .filter((vehicle): vehicle is Vehicle => Boolean(vehicle?.id));

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const openPay = () => {
    setAmount(money.outstandingPence > 0 ? poundsFromPence(money.outstandingPence) : "");
    setMethod(booking.paymentMethod || "cash");
    setMessage("");
    setMenu(null);
    setPanel("pay");
  };

  const persist = async (nextDriver: string, nextVehicle: string) => {
    const person = drivers.find((driver) => driver.id === nextDriver);
    const hasTwo = Boolean(person?.defaultVehicleId && person?.secondaryVehicleId && person.secondaryVehicleId !== person.defaultVehicleId);
    if (nextDriver && !nextVehicle && hasTwo) {
      setMessage("Choose which vehicle for this journey.");
      return;
    }
    const chosen = vehicles.find((vehicle) => vehicle.id === nextVehicle);
    const rav4Required = Boolean((booking as { rav4Upgrade?: { status?: string } }).rav4Upgrade?.status === "confirmed");
    const fit = vehicleSuitability(chosen, booking.vehicleType, (booking as { passengers?: number }).passengers, rav4Required);
    if (fit.block) {
      setMessage(fit.warning);
      return;
    }
    const target = leg === "booking" ? "outbound" : leg;
    const overlap = allocationConflict(booking, target, nextDriver, nextVehicle, bookings);
    if (overlap && !window.confirm(`${overlap}\n\nAllocate anyway if the driver can make this pickup?`)) return;
    setBusy(true);
    setMessage("");
    try {
      await commitQuickAllocation(db, booking, leg, nextDriver, nextVehicle, bookings, { acknowledgeOverlap: Boolean(overlap) });
      setMessage(leg === "return" ? "Return driver and vehicle saved." : "Allocation saved.");
    } catch (error) {
      setMessage(getCallableErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const chooseDriver = (next: string) => {
    const person = drivers.find((driver) => driver.id === next);
    const suggestion = suggestVehicleForDriver({
      previousDriverId: driverId,
      nextDriverId: next,
      currentVehicleId: vehicleId,
      defaultVehicleId: person?.defaultVehicleId || "",
      secondaryVehicleId: person?.secondaryVehicleId || "",
      bookedType: booking.vehicleType,
      vehicles,
    });
    setDriverId(next);
    setVehicleId(suggestion.vehicleId);
    setMessage(suggestion.notice);
    if (suggestion.requireManual && suggestion.notice.includes("two vehicles")) return;
    void persist(next, suggestion.vehicleId);
  };

  const savePayment = async () => {
    setBusy(true);
    setMessage("");
    try {
      await commitQuickPayment(functions, booking, amount, method, {
        clientRequestId: `row_pay_${booking.id}_${amount}_${Date.now()}`,
        leg,
        note: "Recorded from the bookings list",
      });
      setMessage("Payment recorded.");
    } catch (error) {
      setMessage(getCallableErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const items: { label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }[] = [
    { label: busyRemind ? "Sending reminder…" : "Driver reminder", icon: <Mail size={15} />, onClick: () => { setMenu(null); onRemind(); }, disabled: busyRemind },
    { label: "Add return", icon: <ArrowLeftRight size={15} />, onClick: () => { setMenu(null); onReturn(); } },
    { label: "Duplicate booking", icon: <Copy size={15} />, onClick: () => { setMenu(null); onDuplicate(); } },
    { label: "Download PDF", icon: <Download size={15} />, onClick: () => { setMenu(null); onPdf(); } },
    { label: busyEmail ? "Sending…" : emailLabel, icon: <Send size={15} />, onClick: () => { setMenu(null); onEmail(); }, disabled: busyEmail },
    { label: "Delete", icon: <Trash2 size={15} />, danger: true, onClick: () => { setMenu(null); onDelete(); } },
  ];

  return (
    <>
      <div className="row-ops">
        <select className="row-select" aria-label={leg === "return" ? `Return driver for ${booking.bookingNumber}` : `Driver for ${booking.bookingNumber}`} value={driverId} onChange={(event) => chooseDriver(event.target.value)} disabled={busy}>
          <option value="">Unassigned</option>
          {drivers.filter((driver) => driver.active && driver.id).map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
        </select>
        <select className="row-select" aria-label={leg === "return" ? `Return vehicle for ${booking.bookingNumber}` : `Vehicle for ${booking.bookingNumber}`} value={vehicleId} onChange={(event) => { setVehicleId(event.target.value); void persist(driverId, event.target.value); }} disabled={busy}>
          <option value="">Vehicle</option>
          {vehicles.filter((vehicle) => vehicle.id).map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicleOptionLabel(vehicle)}</option>)}
        </select>
        {vehicleChoices.length === 2 && !vehicleId ? (
          <div className="ops-choice">
            {vehicleChoices.map((vehicle) => (
              <button key={vehicle.id} type="button" onClick={() => { const id = vehicle.id || ""; setVehicleId(id); void persist(driverId, id); }}>{vehicleOptionLabel(vehicle)}</button>
            ))}
          </div>
        ) : null}
        <button type="button" className="ops-icon-btn" title="Record payment" aria-label={`Record payment for ${booking.bookingNumber}`} onClick={openPay}>£</button>
        <button
          type="button"
          className="ops-icon-btn"
          title="More actions"
          aria-label={`Actions for ${booking.bookingNumber}`}
          aria-haspopup="menu"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            const height = 220;
            const width = 220;
            const top = rect.bottom + height > window.innerHeight && rect.top > height ? rect.top - height - 6 : rect.bottom + 6;
            const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
            setMenu({ x: left, y: top });
          }}
        >⋮</button>
      </div>
      {menu ? createPortal(
        <>
          <button type="button" className="ops-menu-backdrop" aria-label="Close actions" onClick={() => setMenu(null)} />
          <div className="ops-menu" role="menu" style={{ top: menu.y, left: menu.x }}>
            {items.map((item) => (
              <button key={item.label} type="button" role="menuitem" className={item.danger ? "is-danger" : ""} disabled={item.disabled} onClick={item.onClick}>
                {item.icon}<span>{item.label}</span>
              </button>
            ))}
          </div>
        </>,
        document.body
      ) : null}
      {panel ? createPortal(
        <div className="ops-modal" role="dialog" aria-modal="true" aria-label="Record payment">
          <button type="button" className="ops-menu-backdrop" aria-label="Close" onClick={() => setPanel("")} />
          <div className="ops-modal-card">
              <>
                <h3>Record payment</h3>
                <p>Fare £{poundsFromPence(money.totalPence)} · Received £{poundsFromPence(money.receivedPence)} · Outstanding £{poundsFromPence(money.outstandingPence)}</p>
                <label>Amount received
                  <input aria-label={`Amount received for ${booking.bookingNumber}`} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                </label>
                <label>Method
                  <select aria-label={`Payment method for ${booking.bookingNumber}`} value={method} onChange={(event) => setMethod(event.target.value)}>
                    {paymentMethods.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </label>
                <button type="button" className="btn btn-primary btn-sm" disabled={busy || !amount.trim()} onClick={() => void savePayment()}>{busy ? "Saving…" : "Record this payment"}</button>
              </>
            {message ? <p role="status">{message}</p> : null}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanel("")}>Close</button>
          </div>
        </div>,
        document.body
      ) : null}
    </>
  );
}
