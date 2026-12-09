import React, { useEffect, useState } from "react";
import type { Booking, Driver, Vehicle } from "../types/types";
import { db, functions } from "../utils/firebase";
import { getCallableErrorMessage } from "../utils/callableErrorMessage";
import { allocationConflict, commitQuickAllocation, commitQuickPayment } from "../utils/quickBookingWrite";
import { suggestVehicleForDriver, vehicleOptionLabel, vehicleSuitability } from "../utils/allocation";

type LegName = "outbound" | "return" | "booking";

export function QuickBookingActions({
  booking,
  leg,
  drivers,
  vehicles,
  bookings = [],
}: {
  booking: Booking;
  leg: LegName;
  drivers: Driver[];
  vehicles: Vehicle[];
  bookings?: Booking[];
}) {
  const storedDriver = leg === "return" ? booking.returnDriverId || "" : booking.driverId || "";
  const storedVehicle = leg === "return" ? booking.returnVehicleId || "" : booking.vehicleId || "";
  const [driverId, setDriverId] = useState(storedDriver);
  const [vehicleId, setVehicleId] = useState(storedVehicle);
  const [notice, setNotice] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"allocate" | "pay" | "">("");

  useEffect(() => {
    setDriverId(storedDriver);
    setVehicleId(storedVehicle);
  }, [booking.id, storedDriver, storedVehicle]);

  const chosen = vehicles.find((vehicle) => vehicle.id === vehicleId);
  const rav4Required = Boolean((booking as { rav4Upgrade?: { status?: string } }).rav4Upgrade?.status === "confirmed");
  const fit = vehicleSuitability(chosen, booking.vehicleType, (booking as { passengers?: number }).passengers, rav4Required);
  const overlap = allocationConflict(booking, leg, driverId, vehicleId, bookings);
  const driverLabel = leg === "return" ? `Return driver for ${booking.bookingNumber}` : `Driver for ${booking.bookingNumber}`;
  const vehicleLabel = leg === "return" ? `Return vehicle for ${booking.bookingNumber}` : `Vehicle for ${booking.bookingNumber}`;

  const onDriver = (next: string) => {
    const driver = drivers.find((row) => row.id === next);
    const suggestion = suggestVehicleForDriver({
      previousDriverId: driverId,
      nextDriverId: next,
      currentVehicleId: vehicleId,
      defaultVehicleId: driver?.defaultVehicleId || "",
      secondaryVehicleId: driver?.secondaryVehicleId || "",
      bookedType: booking.vehicleType,
      vehicles,
    });
    setDriverId(next);
    setVehicleId(suggestion.vehicleId);
    setNotice(suggestion.notice);
    setMessage("");
  };

  const saveAllocation = async () => {
    setBusy("allocate");
    setMessage("");
    if (driverId && !vehicleId) {
      setMessage("Choose a vehicle for this journey.");
      setBusy("");
      return;
    }
    if (fit.block) {
      setMessage(fit.warning);
      setBusy("");
      return;
    }
    if (overlap && !window.confirm(`${overlap}\n\nAllocate anyway if the driver can make this pickup?`)) {
      setBusy("");
      return;
    }
    try {
      await commitQuickAllocation(db, booking, leg, driverId, vehicleId, bookings, { acknowledgeOverlap: Boolean(overlap) });
      setMessage(leg === "return" ? "Return driver and vehicle saved." : "Allocation saved.");
    } catch (err) {
      setMessage(getCallableErrorMessage(err));
    } finally {
      setBusy("");
    }
  };

  const savePayment = async () => {
    setBusy("pay");
    setMessage("");
    try {
      await commitQuickPayment(functions, booking, amount, method);
      setAmount("");
      setMessage("Payment recorded.");
    } catch (err) {
      setMessage(getCallableErrorMessage(err));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="booking-quick-actions">
      <label>
        {leg === "return" ? "Return driver and vehicle" : "Driver and vehicle"}
        <select aria-label={driverLabel} value={driverId} onChange={(event) => onDriver(event.target.value)}>
          <option value="">Unassigned</option>
          {drivers.filter((driver) => driver.active && driver.id).map((driver) => (
            <option key={driver.id} value={driver.id}>{driver.name}</option>
          ))}
        </select>
      </label>
      <label>
        Vehicle
        <select aria-label={vehicleLabel} value={vehicleId} onChange={(event) => { setVehicleId(event.target.value); setNotice(""); }}>
          <option value="">Choose a vehicle</option>
          {vehicles.filter((vehicle) => vehicle.id).map((vehicle) => (
            <option key={vehicle.id} value={vehicle.id}>{vehicleOptionLabel(vehicle)}</option>
          ))}
        </select>
      </label>
      {chosen ? <p className="booking-ref">{vehicleOptionLabel(chosen)}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {fit.warning ? <p role="status">{fit.warning}</p> : null}
      {overlap ? <p role="status">{overlap}</p> : null}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void saveAllocation()} disabled={busy === "allocate" || fit.block || Boolean(overlap)}>
        {busy === "allocate" ? "Saving…" : "Save allocation"}
      </button>
      <label>
        Amount received
        <input aria-label={`Amount received for ${booking.bookingNumber}`} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <label>
        Method
        <select aria-label={`Payment method for ${booking.bookingNumber}`} value={method} onChange={(event) => setMethod(event.target.value)}>
          <option value="cash">Cash</option>
          <option value="card">Card</option>
          <option value="bank transfer">Bank transfer</option>
        </select>
      </label>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void savePayment()} disabled={busy === "pay" || !amount.trim()}>
        {busy === "pay" ? "Saving…" : "Record this payment"}
      </button>
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
