import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = path.dirname(fileURLToPath(import.meta.url));
const context = { globalThis: {} };
vm.runInNewContext(fs.readFileSync(path.join(dir, "../js/london-time.js"), "utf8"), context);
vm.runInNewContext(fs.readFileSync(path.join(dir, "../js/office-jobs-present.js"), "utf8"), context);
const hub = context.globalThis.SpiresDriverHub;
const sample = hub.previewBundle();
const now = sample.now;
const lists = { drivers: sample.drivers, vehicles: sample.vehicles };

function job(id, leg) {
  const booking = sample.bookings.find((row) => row.id === id);
  return hub.expandJobs(booking).find((row) => row.leg === (leg || "outbound"));
}

function shown(id, leg) {
  return hub.presentJob(job(id, leg), lists, now);
}

assert.equal(hub.isCompleted({ status: "paid", adminStatus: "paid", customerStatus: "paid" }), false);
assert.equal(hub.nextTitle(""), "Next shared journey");
assert.equal(hub.nextTitle("sam"), "Next assigned journey");

const next = hub.nextJourney(sample.bookings, now, "");
assert.equal(next.booking.id, "overdue");
assert.equal(shown("overdue").remaining, "Overdue");
assert.equal(shown("overdue").passengers, "Passengers unknown");
assert.equal(shown("overdue").luggage, "Luggage unknown");
assert.equal(shown("overdue").collect.kind, "collect");
assert.match(shown("overdue").collect.title, /Amount to collect on this leg/);
assert.equal(hub.selectJobs(sample.bookings, "completed", now, "").some((row) => row.booking.id === "overdue"), false);
assert.equal(hub.selectJobs(sample.bookings, "today", now, "").some((row) => row.booking.id === "archive"), false);
assert.equal(hub.selectJobs(sample.bookings, "upcoming", now, "").some((row) => row.booking.id === "archive"), false);
assert.equal(hub.nextJourney(sample.bookings, now, "").booking.id === "archive", false);
assert.equal(hub.selectJobs(sample.bookings, "completed", now, "").some((row) => row.booking.id === "done"), true);

const standard = shown("standard");
assert.equal(standard.driverName, "Sam Test");
assert.equal(standard.registration, "TE57 OUT");
assert.equal(standard.allocation.label, "Allocated to Sam Test");
assert.equal(standard.collect.kind, "collect");
assert.match(standard.collect.title, /£18\.00/);

const exec = shown("exec");
assert.equal(exec.driverName, "Unassigned");
assert.equal(exec.registration, "No vehicle recorded");
assert.match(exec.allocation.label, /Awaiting availability/);
assert.equal(exec.flight, null);

const air = shown("air");
assert.equal(air.flight.flight, "BA249");
assert.equal(air.flight.terminal, "5");
assert.match(air.landingNote, /lands at 18:40/);
assert.match(air.landingNote, /Driver pickup is 17:20/);
assert.match(air.warning, /terminal 3/);
assert.equal(air.notes.length, 1);

const outbound = shown("return-job", "outbound");
const inbound = shown("return-job", "return");
assert.equal(outbound.flight, null);
assert.equal(inbound.flight.flight, "BA460");
assert.equal(inbound.driverName, "Alex Test");
assert.equal(inbound.registration, "TE57 RET");
assert.equal(outbound.driverName, "Sam Test");
assert.equal(hub.legCompleted(job("return-job", "outbound").booking, "outbound"), true);
assert.equal(hub.legCompleted(job("return-job", "return").booking, "return"), false);

assert.equal(shown("stops").extraStops, "1 extra stop");
assert.equal(shown("stops").stops.length, 3);
assert.equal(shown("paid").collect.kind, "paid");
assert.match(shown("paid").collect.title, /Already paid/);
assert.equal(shown("collect").collect.kind, "collect");
assert.equal(shown("collect").collect.text, "Collect £45.00 on this leg.");
assert.equal(shown("collect").collect.amountToCollectPence, 4500);
assert.equal(shown("collect").collect.text.includes("180"), false);
assert.equal(shown("return-job", "outbound").collect.kind, "office");
assert.match(shown("return-job", "outbound").collect.title, /Check with the office/);
assert.equal(shown("return-job", "return").collect.kind, "collect");
assert.equal(shown("return-job", "return").collect.amountToCollectPence, 4000);

const depositJob = {
  id: "deposit",
  status: "allocated",
  pickupTime: "2026-11-16T12:00:00",
  dateTime: "2026-11-16T12:00:00",
  pickupLocation: "Oxford",
  destination: "Heathrow",
  driverId: "sam",
  vehicleId: "car-out",
  vehicleType: "standard",
  actualFare: 235,
  depositRequired: true,
  depositAmount: 35,
  depositStatus: "paid",
  amountReceivedPence: 3500,
  paymentEntries: [{ kind: "deposit", amountPence: 3500, mode: "add" }],
  paymentStatus: "partial",
  paymentMethod: "cash",
};
assert.equal(hub.collectInstruction(depositJob, "outbound").amountToCollectPence, 20000);
assert.match(hub.collectInstruction(depositJob, "outbound").title, /£200\.00/);
assert.equal(hub.collectInstruction(depositJob, "outbound").lines.find((row) => row.label === "Deposit received").value, "£35.00");
assert.equal(hub.collectInstruction(depositJob, "outbound").lines.find((row) => row.label === "Amount currently due").value, "£200.00");
assert.equal(hub.collectInstruction(depositJob, "outbound").lines.find((row) => row.label === "Total outstanding balance").value, "£200.00");
assert.equal(hub.collectInstruction({ paymentStatus: "paid", status: "confirmed" }, "outbound").kind, "office");
assert.equal(hub.vehicleBadge({ vehicleType: "standard" }).code, "standard");
assert.equal(hub.vehicleBadge({ vehicleType: "standard", rav4UpgradeStatus: "confirmed" }).code, "rav4");
assert.equal(hub.vehicleBadge({ vehicleType: "8_seater", rav4UpgradeStatus: "confirmed" }).code, "eight");
const assignBase = { id: "assign", status: "confirmed", bookingType: "one_way", pickupTime: "2026-11-16T10:00:00", driverId: "", vehicleId: "" };
const assigned = hub.allocationPatch(assignBase, "outbound", "sam", "car-out");
assert.equal(assigned.ok, true);
assert.equal(assigned.update.driverId, "sam");
assert.equal(assigned.update.status, "allocated");
assert.equal(assigned.update.outboundStatus, "allocated");
assert.equal(assigned.update.actualFare, undefined);
const started = hub.allocationPatch({ ...assignBase, status: "allocated", outboundStatus: "in_progress", driverId: "alex" }, "outbound", "sam", "car-out");
assert.equal(started.update.outboundStatus, "in_progress");
assert.equal(hub.allocationPatch({ ...assignBase, status: "completed" }, "outbound", "sam", "").ok, false);
assert.equal(hub.allocationPatch({ ...assignBase, status: "cancelled", adminStatus: "allocated" }, "outbound", "sam", "").ok, false);
assert.equal(hub.allocationPatch({ ...assignBase, status: "disputed" }, "outbound", "sam", "").ok, false);
assert.match(hub.allocationPatch({
  ...assignBase,
  status: "awaiting_customer_confirmation",
  source: "website",
  guestRequest: true,
  quoteIssuedVersion: 1,
  quoteAcceptedVersion: 0,
  hirerPhone: "07700900423",
}, "outbound", "sam", "").error, /acceptance is not verified/);
const returnJob = { ...assignBase, bookingType: "return", returnTrip: true, status: "allocated", driverId: "sam", returnDriverId: "", returnPickupTime: "2026-11-16T18:00:00" };
const returnAssign = hub.allocationPatch(returnJob, "return", "alex", "car-ret");
assert.equal(returnAssign.update.returnDriverId, "alex");
assert.equal(returnAssign.update.driverId, undefined);
assert.equal(returnAssign.update.outboundStatus, "allocated");
const cleared = hub.allocationPatch({ ...assignBase, status: "allocated", driverId: "sam", outboundStatus: "allocated" }, "outbound", "", "");
assert.equal(cleared.update.driverId, "");
assert.equal(cleared.update.status, "confirmed");
const other = { id: "other", status: "confirmed", pickupTime: "2026-11-16T10:30:00", driverId: "sam", vehicleId: "car-out" };
assert.match(hub.assignmentOverlap(assignBase, "outbound", "sam", "", [other]), /90 minutes/);
assert.equal(hub.assignmentOverlap(assignBase, "outbound", "alex", "", [other]), "");
assert.match(shown("standard").date, /Sunday, 15 November 2026/);
assert.equal(shown("stops").vehicle.code, "eight");
assert.equal(shown("standard").vehicle.code, "standard");

const accountJob = { ...depositJob, id: "account", paymentMethod: "account", depositRequired: false, depositStatus: "", amountReceivedPence: 0, paymentEntries: [] };
assert.equal(hub.collectInstruction(accountJob, "outbound").kind, "account");
assert.match(hub.collectInstruction(accountJob, "outbound").title, /On account/);
assert.equal(shown("done").remaining, "Completed");
assert.equal(shown("done").overdue, false);
assert.equal(hub.nextJourney(sample.bookings.filter((row) => row.id === "exec"), now, ""), null);

const oneWay = {
  id: "one",
  status: "confirmed",
  adminStatus: "confirmed",
  customerStatus: "confirmed",
  pickupTime: "2026-11-15T16:00:00",
  dateTime: "2026-11-15T16:00:00",
  pickupLocation: "Oxford",
  destination: "Heathrow Terminal 5",
  driverId: "sam",
  vehicleId: "car-out",
  vehicleType: "standard",
  actualFare: 92,
  paymentStatus: "pending",
  amountReceivedPence: 0,
  revision: 3,
  stops: [{ type: "pickup", address: "Oxford" }],
};
const trip = {
  id: "ret",
  bookingType: "return",
  status: "allocated",
  adminStatus: "allocated",
  pickupTime: "2026-11-15T16:40:00",
  dateTime: "2026-11-15T16:40:00",
  returnPickupTime: "2026-11-15T20:15:00",
  pickupLocation: "Oxford",
  destination: "Heathrow",
  returnPickupLocation: "Heathrow",
  returnDestination: "Oxford",
  driverId: "sam",
  returnDriverId: "alex",
  vehicleId: "car-out",
  returnVehicleId: "car-ret",
  actualFare: 290,
  paymentStatus: "pending",
  revision: 1,
};
const cancelled = { ...oneWay, id: "cx", status: "cancelled", customerStatus: "cancelled" };
const unassigned = { ...oneWay, id: "open", driverId: "" };

assert.equal(hub.canMarkCompleted(oneWay, "outbound"), true);
assert.equal(hub.canMarkCompleted({ ...oneWay, outboundStatus: "in_progress", status: "allocated" }, "outbound"), true);
assert.equal(hub.presentJob(hub.expandJobs(oneWay)[0], lists, now).statusLabel, "Confirmed");
assert.equal(hub.canMarkCompleted(cancelled, "outbound"), false);
assert.equal(hub.canMarkCompleted(unassigned, "outbound"), false);
assert.equal(hub.completionUpdate(cancelled, "outbound", "sam").ok, false);

const first = hub.completionUpdate(oneWay, "outbound", "sam");
assert.equal(first.ok, true);
assert.equal(first.update.status, "completed");
assert.equal(first.update.adminStatus, "completed");
assert.equal(first.update.outboundStatus, "completed");
assert.equal(first.update.customerStatus, "completed");
assert.equal(first.update.revision, 4);
assert.equal(first.update.actualFare, undefined);
assert.equal(first.update.paymentStatus, undefined);
assert.equal(first.update.driverId, undefined);
const savedOne = hub.applyStatusUpdate(oneWay, first.update);
for (const key of first.unchanged) assert.equal(savedOne[key], oneWay[key]);
assert.equal(hub.presentJob(hub.expandJobs(savedOne)[0], lists, now).statusLabel, "Completed");
assert.equal(hub.selectJobs([savedOne], "completed", now, "").length, 1);
assert.equal(hub.selectJobs([savedOne], "today", now, "").length, 0);
assert.equal(hub.completionUpdate(savedOne, "outbound", "sam").ok, false);
const failed = oneWay;
assert.equal(failed.status, "confirmed");
const officeCopy = { ...oneWay, revision: 8 };
assert.notEqual(first.update.revision, Number(officeCopy.revision) + 1);

const outboundSave = hub.completionUpdate(trip, "outbound", "sam");
const afterOutbound = hub.applyStatusUpdate(trip, outboundSave.update);
assert.equal(afterOutbound.outboundStatus, "completed");
assert.equal(afterOutbound.returnStatus, "allocated");
assert.equal(afterOutbound.status, "allocated");
assert.equal(afterOutbound.actualFare, 290);
assert.equal(afterOutbound.returnDriverId, "alex");
assert.equal(hub.legCompleted(afterOutbound, "outbound"), true);
assert.equal(hub.legCompleted(afterOutbound, "return"), false);
assert.equal(hub.selectJobs([afterOutbound], "completed", now, "").some((row) => row.leg === "return"), false);
assert.equal(hub.selectJobs([afterOutbound], "today", now, "").some((row) => row.leg === "return"), true);
assert.equal(hub.presentJob(hub.expandJobs(afterOutbound).find((row) => row.leg === "return"), lists, now).statusLabel, "Allocated");

const returnSave = hub.completionUpdate(afterOutbound, "return", "alex");
const afterReturn = hub.applyStatusUpdate(afterOutbound, returnSave.update);
assert.equal(afterReturn.returnStatus, "completed");
assert.equal(afterReturn.outboundStatus, "completed");
assert.equal(afterReturn.status, "completed");
assert.equal(afterReturn.adminStatus, "completed");
assert.equal(afterReturn.actualFare, 290);
assert.equal(afterReturn.pickupLocation, "Oxford");
assert.equal(hub.presentJob(hub.expandJobs(afterReturn).find((row) => row.leg === "return"), lists, now).statusLabel, "Completed");

const undone = hub.reopenUpdate(afterReturn, "return", "office");
assert.equal(undone.ok, true);
assert.equal(undone.update.returnStatus, "allocated");
assert.equal(undone.update.outboundStatus, "completed");
assert.equal(undone.update.status, "allocated");
assert.equal(undone.update.actualFare, undefined);

const displayJob = {
  id: "account-display",
  status: "allocated",
  pickupTime: "2026-11-15T16:40:00",
  dateTime: "2026-11-15T16:40:00",
  pickupLocation: "The Randolph Hotel, Beaumont Street, Oxford",
  destination: "Oxford Railway Station",
  driverId: "sam",
  vehicleId: "car-out",
  vehicleType: "standard",
  hirerName: "Company Contact",
  passengerName: "Guest Traveller",
  billingAccountName: "Randolph Accounts",
  pickupPlace: { label: "The Randolph Hotel", latitude: 51.75499, longitude: -1.259782 },
  stops: [{ type: "pickup", address: "The Randolph Hotel", notes: "Main entrance on Beaumont Street" }],
};
const accountView = hub.presentJob(hub.expandJobs(displayJob)[0], lists, now);
assert.equal(accountView.customer, "Guest Traveller");
assert.equal(accountView.billingAccount, "Randolph Accounts");
assert.equal(accountView.meetingInstructions, "Main entrance on Beaumont Street");
assert.equal(accountView.pickupLabel, "Pickup");
assert.equal(accountView.dropOffLabel, "Drop off");
assert.match(accountView.mapLink, /google\.com\/maps\?q=51\.75499/);

const futureJob = {
  ...oneWay,
  id: "future",
  pickupTime: "2027-01-02T09:00:00",
  dateTime: "2027-01-02T09:00:00",
};
assert.equal(hub.canMarkCompleted(futureJob, "outbound"), false);
assert.equal(hub.completionUpdate(futureJob, "outbound", "sam").ok, false);
assert.match(hub.completionTiming(futureJob, "outbound", new Date("2026-12-20T15:00:00Z"), "").error, /future date/);
assert.equal(hub.completionTiming(oneWay, "outbound", new Date("2026-12-20T15:00:00Z"), "").ok, true);

const ben = {
  id: "VgGN5YBJk0fMMEZxiwXx",
  bookingNumber: "SPMXTALT3N6A752C01",
  status: "confirmed",
  bookingType: "return",
  returnTrip: true,
  openReturn: true,
  hirerName: "Ben",
  vehicleType: "standard",
  pickupTime: "2027-01-26T13:00:00.000Z",
  dateTime: "2026-12-18T18:24:00.000Z",
  pickupLocation: "69 Waterford Road, Witney, OX28 1GD",
  destination: "Heathrow Terminal 3",
  returnDate: "2027-02-05",
  returnArrivalDate: "2027-02-05",
  returnPickupTime: "",
  returnDateTime: "",
  returnPickupLocation: "Heathrow Terminal 3",
  returnDestination: "69 Waterford Road, Witney, OX28 1GD",
  returnFlightNumber: "CX255",
  returnTerminal: "3",
  returnLandingTime: "06:50",
  returnAirportCollection: true,
  returnCollectionArrangement: "flight_monitored",
  returnCollectionMode: "flight_monitored",
  actualFare: 212,
  paymentStatus: "paid",
  amountReceivedPence: 21200,
  paymentMethod: "bank transfer",
};
const benNow = new Date("2026-12-24T10:00:00Z");
const benJobs = hub.expandJobs(ben);
assert.equal(benJobs.length, 2);
assert.equal(benJobs.filter((row) => row.leg === "outbound").length, 1);
assert.equal(benJobs.filter((row) => row.leg === "return").length, 1);
const benOut = hub.presentJob(benJobs[0], lists, benNow);
const benRet = hub.presentJob(benJobs[1], lists, benNow);
assert.match(benOut.date, /26 January 2027/);
assert.match(benRet.date, /5 February 2027/);
assert.equal(benRet.date.includes("Date not recorded"), false);
assert.equal(benRet.time, "Pickup after 06:50 scheduled arrival");
assert.match(benRet.timeNote, /not a verified landing/);
assert.equal(benJobs[1].pickup.toISOString(), "2027-02-05T06:50:00.000Z");
assert.equal(benRet.time.includes("Collection time to be confirmed"), false);
assert.equal(benRet.flight.flight, "CX255");
assert.equal(benRet.flight.terminalRecorded, true);
assert.match(benRet.flight.landingLabel, /06:50/);
assert.equal(benRet.flight.verified, "");
assert.equal(benRet.cardPay.some((line) => line.label === "Fully paid"), true);
assert.equal(benRet.cardPay.some((line) => line.label === "Deposit required"), false);
assert.equal(benRet.flight.landing, "06:50");
assert.equal(benRet.flight.terminal, "3");
assert.equal(benRet.collect.kind, "paid");
assert.equal(benOut.collect.kind, "paid");
assert.equal(benRet.collect.lines.some((line) => /212/.test(line.value) && /outstanding|due|collect/i.test(line.label) && line.value !== "£212.00"), false);
assert.equal(benOut.collect.lines.find((line) => line.label === "Total agreed fare").value, "£212.00");
assert.equal(benRet.collect.lines.find((line) => line.label === "Fully paid").value, "No payment to collect");
assert.equal(hub.selectJobs([ben, ben], "upcoming", benNow, "").length, 2);
assert.equal(hub.groupJobs(hub.selectJobs([ben], "upcoming", benNow, ""), benNow).some((group) => group.label === "Time not recorded"), false);
assert.equal(hub.completionTiming(ben, "return", benNow, "").ok, false);
assert.match(hub.completionTiming(ben, "return", benNow, "").error, /future date/);

const amended = { ...ben, revision: 7, returnFlightNumber: "CX255" };
assert.equal(hub.expandJobs(amended).length, 2);
assert.equal(hub.selectJobs([ben, amended], "upcoming", benNow, "").filter((row) => row.booking.bookingNumber === "SPMXTALT3N6A752C01").length, 2);

const flexible = {
  id: "flex",
  status: "confirmed",
  bookingType: "return",
  openReturn: true,
  pickupTime: "2027-01-10T09:00:00.000Z",
  pickupLocation: "Oxford",
  destination: "Witney",
  returnDate: "2027-01-12",
  returnPickupLocation: "Witney",
  returnDestination: "Oxford",
  actualFare: 80,
  amountReceivedPence: 0,
};
const flexReturn = hub.presentJob(hub.expandJobs(flexible)[1], lists, benNow);
assert.match(flexReturn.date, /12 January 2027/);
assert.equal(flexReturn.time, "Collection time to be confirmed");
assert.equal(flexReturn.flight, null);

const stopsJob = sample.bookings.find((row) => row.bookingNumber === "SYN-STOPS");
assert.equal(hub.collectInstruction(stopsJob, "outbound").lines.find((row) => row.label === "Total outstanding balance").value, "Fare Not Set");
assert.equal(hub.collectInstruction(stopsJob, "outbound").lines.find((row) => row.label === "Balance after required deposit").value, "Fare Not Set");

const pendingReturn = {
  id: "pending-return",
  bookingType: "return",
  returnTrip: true,
  status: "pending",
  pickupTime: "2026-11-16T10:00:00",
  dateTime: "2026-11-16T10:00:00",
  pickupLocation: "Oxford",
  destination: "Heathrow",
  returnPickupTime: "2026-11-18T12:00:00",
  returnPickupLocation: "Heathrow",
  returnDestination: "Oxford",
};
assert.equal(hub.selectJobs([pendingReturn], "upcoming", now, "").length, 0);
assert.equal(hub.nextJourney([pendingReturn], now, ""), null);

const laterJourney = {
  id: "later-journey",
  status: "allocated",
  pickupTime: "2026-11-20T10:00:00",
  dateTime: "2026-11-20T10:00:00",
  pickupLocation: "Oxford",
  destination: "Banbury",
  driverId: "sam",
};
assert.equal(hub.timingActionsOpen(hub.expandJobs(laterJourney)[0], now), false);
assert.equal(hub.presentJob(hub.expandJobs(laterJourney)[0], lists, now).remaining.startsWith("In "), true);
assert.match(hub.presentJob(hub.expandJobs(laterJourney)[0], lists, now).remaining, /days/);

const futureDone = {
  id: "future-done",
  status: "completed",
  outboundStatus: "completed",
  pickupTime: "2026-11-20T10:00:00",
  dateTime: "2026-11-20T10:00:00",
  pickupLocation: "Oxford",
  destination: "Banbury",
};
assert.match(hub.presentJob(hub.expandJobs(futureDone)[0], lists, now).nextAction, /future-dated/);
assert.equal(hub.groupJobs(hub.selectJobs([futureDone], "completed", now, ""), now, "completed")[0].label.includes("Still to finish"), false);
assert.match(hub.presentJob(hub.expandJobs(sample.bookings.find((row) => row.id === "done"))[0], lists, now).nextAction, /completed/);

const confirmedReturn = {
  id: "confirmed-return",
  bookingType: "return",
  returnTrip: true,
  status: "allocated",
  outboundStatus: "completed",
  returnStatus: "allocated",
  pickupTime: "2026-11-14T10:00:00",
  dateTime: "2026-11-14T10:00:00",
  pickupLocation: "Oxford",
  destination: "Heathrow",
  returnPickupTime: "2026-11-18T12:00:00",
  returnPickupLocation: "Heathrow",
  returnDestination: "Oxford",
  returnDriverId: "sam",
};
assert.equal(hub.selectJobs([confirmedReturn], "upcoming", now, "").some((row) => row.leg === "return"), true);

console.log("driver hub presentation ok");
