(function (root) {
  function text(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function textOf(booking, keys) {
    for (let i = 0; i < keys.length; i += 1) {
      const value = text(booking[keys[i]]);
      if (value) return value;
    }
    return "";
  }

  function toDate(value) {
    if (!value) return null;
    if (root.SpiresLondonTime && root.SpiresLondonTime.parseJourneyInstant) {
      return root.SpiresLondonTime.parseJourneyInstant(value);
    }
    if (typeof value.toDate === "function") return value.toDate();
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function dateOnly(value) {
    const raw = text(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    return "";
  }

  function londonDayKey(value) {
    const only = dateOnly(value);
    if (only) return only;
    const date = toDate(value);
    if (!date) return "";
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  }

  function dayInstant(day) {
    if (!day) return null;
    const parsed = new Date(day + "T12:00:00.000Z");
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function timedPickup(booking, leg) {
    const raw = leg === "return"
      ? (booking.returnPickupTime || booking.returnDateTime)
      : (booking.pickupTime || booking.dateTime);
    if (!raw || dateOnly(raw)) return null;
    return toDate(raw);
  }

  function journeyDay(booking, leg) {
    if (leg === "return") {
      return dateOnly(booking.returnArrivalDate)
        || dateOnly(booking.returnDate)
        || londonDayKey(booking.returnPickupTime)
        || londonDayKey(booking.returnDateTime)
        || "";
    }
    return dateOnly(booking.arrivalDate)
      || londonDayKey(booking.pickupTime)
      || londonDayKey(booking.dateTime)
      || "";
  }

  function flightMonitoredLeg(booking, leg) {
    const mode = text(leg === "return" ? booking.returnCollectionMode : booking.collectionMode);
    if (mode === "flight_monitored") return true;
    if (mode === "fixed_time" || mode === "flexible") return false;
    const airport = leg === "return" ? booking.returnAirportCollection === true : booking.airportCollection === true;
    const arrangement = leg === "return" ? booking.returnCollectionArrangement : booking.collectionArrangement;
    const kind = leg === "return" ? booking.returnCollectionLocationKind : booking.collectionLocationKind;
    if (airport && arrangement !== "fixed_time" && kind !== "hotel") return true;
    const flight = leg === "return" ? text(booking.returnFlightNumber) : text(booking.flightNumber);
    const landing = leg === "return" ? text(booking.returnLandingTime) : text(booking.landingTime);
    return Boolean(flight && landing && airport);
  }

  function scheduledArrivalInstant(booking, leg) {
    const day = journeyDay(booking, leg);
    const landing = text(leg === "return" ? booking.returnLandingTime : booking.landingTime);
    if (!day || !/^\d{2}:\d{2}$/.test(landing)) return null;
    if (root.SpiresLondonTime && root.SpiresLondonTime.parseJourneyInstant) {
      return root.SpiresLondonTime.parseJourneyInstant(day + "T" + landing);
    }
    return toDate(day + "T" + landing);
  }

  function sortInstant(booking, leg) {
    return timedPickup(booking, leg) || (flightMonitoredLeg(booking, leg) ? scheduledArrivalInstant(booking, leg) : null) || dayInstant(journeyDay(booking, leg));
  }

  function isCancelled(booking) {
    return booking.status === "cancelled" || booking.customerStatus === "cancelled";
  }

  function isCompleted(booking) {
    return [booking.status, booking.adminStatus, booking.customerStatus].some(function (value) {
      return value === "completed";
    });
  }

  function legStatus(booking, leg) {
    if (leg === "return" && booking.returnStatus) return String(booking.returnStatus);
    if (leg === "outbound" && booking.outboundStatus) return String(booking.outboundStatus);
    return String(booking.status || "");
  }

  function legCompleted(booking, leg) {
    return legStatus(booking, leg) === "completed";
  }

  function readableStatus(status) {
    const labels = {
      completed: "Completed",
      confirmed: "Confirmed",
      allocated: "Allocated",
      in_progress: "In progress",
      pending: "Pending",
      cancelled: "Cancelled",
      awaiting_customer_confirmation: "Awaiting confirmation",
      quote_rejected: "Quote declined",
      needs_review: "Needs review",
      awaiting_availability: "Awaiting availability",
    };
    const value = String(status || "");
    return labels[value] || (value ? value.charAt(0).toUpperCase() + value.slice(1) : "Confirmed");
  }

  function explicitLegStatus(booking, leg) {
    const raw = leg === "return" ? booking.returnStatus : booking.outboundStatus;
    if (raw) return String(raw);
    if (isCancelled(booking)) return "cancelled";
    return String(booking.status || "confirmed");
  }

  function londonParts(now) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now || new Date());
    const read = function (type) { return (parts.find(function (part) { return part.type === type; }) || {}).value || ""; };
    return { ymd: read("year") + "-" + read("month") + "-" + read("day"), minutes: Number(read("hour")) * 60 + Number(read("minute")) };
  }

  function completionTiming(booking, leg, now, reason) {
    const pickup = timedPickup(booking, leg);
    const day = journeyDay(booking, leg);
    const current = londonParts(now || new Date());
    if (!pickup && !day) {
      return { ok: false, error: "A journey date is required before this journey can be marked completed." };
    }
    if (!pickup) {
      if (day > current.ymd) {
        return { ok: false, error: "This journey is scheduled for a future date and cannot be marked completed." };
      }
      return { ok: true, early: false };
    }
    const when = londonParts(pickup);
    if (when.ymd > current.ymd) {
      return { ok: false, error: "This journey is scheduled for a future date and cannot be marked completed." };
    }
    if (when.ymd === current.ymd && when.minutes > current.minutes && String(reason || "").trim().length < 3) {
      return { ok: false, early: true, error: "The pickup time has not arrived. Record a reason before completing this journey." };
    }
    return { ok: true, early: when.ymd === current.ymd && when.minutes > current.minutes };
  }

  function canMarkCompleted(booking, leg) {
    if (!booking || isCancelled(booking)) return false;
    if (booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted") return false;
    const status = explicitLegStatus(booking, leg);
    if (status !== "confirmed" && status !== "allocated" && status !== "in_progress") return false;
    if (!driverIdFor(booking, leg)) return false;
    const timing = completionTiming(booking, leg, new Date(), "");
    return timing.ok === true || timing.early === true;
  }

  function overallFromLegs(booking, outbound, returnStatus) {
    if (!hasReturn(booking)) return outbound === "completed" ? "completed" : outbound;
    const outboundDone = outbound === "completed" || outbound === "cancelled";
    const returnDone = returnStatus === "completed" || returnStatus === "cancelled";
    if (outboundDone && returnDone) {
      return outbound === "cancelled" && returnStatus === "cancelled" ? "cancelled" : "completed";
    }
    const openLeg = outboundDone ? "return" : "outbound";
    const openStatus = outboundDone ? returnStatus : outbound;
    if (openStatus === "allocated" || driverIdFor(booking, openLeg)) return "allocated";
    return "confirmed";
  }

  function completionUpdate(booking, leg, actorUid, reason) {
    if (!canMarkCompleted(booking, leg)) {
      return { ok: false, error: "This trip cannot be marked completed." };
    }
    const timing = completionTiming(booking, leg, new Date(), reason);
    if (!timing.ok) return { ok: false, error: timing.error };
    const outbound = leg === "outbound" ? "completed" : explicitLegStatus(booking, "outbound");
    const returnStatus = hasReturn(booking)
      ? (leg === "return" ? "completed" : explicitLegStatus(booking, "return"))
      : "";
    const status = overallFromLegs(booking, outbound, returnStatus);
    const update = {
      status: status,
      adminStatus: status,
      outboundStatus: outbound,
      revision: Number(booking.revision || 0) + 1,
      updatedByUid: actorUid || "",
    };
    if (hasReturn(booking)) update.returnStatus = returnStatus;
    if (booking.customerStatus) update.customerStatus = status;
    if (leg === "outbound") update.outboundCompletedByUid = actorUid || "";
    else update.returnCompletedByUid = actorUid || "";
    if (String(reason || "").trim()) update.completionOverrideReason = String(reason).trim();
    return {
      ok: true,
      update: update,
      completedAtField: leg === "outbound" ? "outboundCompletedAt" : "returnCompletedAt",
      previousLabel: readableStatus(explicitLegStatus(booking, leg)),
      unchanged: [
        "actualFare", "paymentStatus", "amountReceivedPence", "outstandingPence",
        "pickupLocation", "destination", "returnPickupLocation", "returnDestination",
        "driverId", "vehicleId", "returnDriverId", "returnVehicleId", "stops", "returnStops",
      ],
    };
  }

  function reopenUpdate(booking, leg, actorUid) {
    const current = explicitLegStatus(booking, leg);
    if (current !== "completed" || isCancelled(booking)) {
      return { ok: false, error: "This trip is not completed." };
    }
    const nextLeg = driverIdFor(booking, leg) ? "allocated" : "confirmed";
    const outbound = leg === "outbound" ? nextLeg : explicitLegStatus(booking, "outbound");
    const returnStatus = hasReturn(booking)
      ? (leg === "return" ? nextLeg : explicitLegStatus(booking, "return"))
      : "";
    const status = overallFromLegs(booking, outbound, returnStatus);
    const update = {
      status: status,
      adminStatus: status,
      outboundStatus: outbound,
      revision: Number(booking.revision || 0) + 1,
      updatedByUid: actorUid || "",
    };
    if (hasReturn(booking)) update.returnStatus = returnStatus;
    if (booking.customerStatus) update.customerStatus = status;
    if (leg === "outbound") update.outboundCompletionUndoneByUid = actorUid || "";
    else update.returnCompletionUndoneByUid = actorUid || "";
    return {
      ok: true,
      update: update,
      previousStatus: current,
      nextStatus: status,
      previousLabel: readableStatus(current),
    };
  }

  function applyStatusUpdate(booking, update) {
    return Object.assign({}, booking, update);
  }

  function hasReturn(booking) {
    if (booking.bookingType === "return" || booking.returnTrip === true) return true;
    if (booking.openReturn === true) return true;
    if (textOf(booking, ["returnPickupLocation"]) && textOf(booking, ["returnDestination"])) return true;
    return Boolean(booking.returnPickupTime || booking.returnDateTime);
  }

  function driverIdFor(booking, leg) {
    return leg === "return" ? text(booking.returnDriverId) : text(booking.driverId);
  }

  function vehicleIdFor(booking, leg) {
    return leg === "return" ? text(booking.returnVehicleId) : text(booking.vehicleId);
  }

  function lookup(rows, id, field) {
    if (!id) return "";
    const row = (rows || []).find(function (item) { return item.id === id; });
    return row ? text(row[field]) : "";
  }

  function category(type) {
    if (type === "executive") return "Executive Car";
    if (type === "8_seater" || type === "8-seater") return "8 seater";
    if (type === "multiple") return "Multiple vehicles";
    if (!type) return "Vehicle category not recorded";
    return "Standard car";
  }

  function vehicleBadge(booking) {
    const type = String((booking && booking.vehicleType) || "");
    if (type === "8_seater" || type === "8-seater") return { code: "eight", label: "8-seater" };
    if (type === "executive") return { code: "executive", label: "Executive car" };
    if (type === "multiple") return { code: "multiple", label: "Multiple vehicles" };
    const nested = booking && booking.rav4Upgrade && booking.rav4Upgrade.status;
    const rav = String((booking && booking.rav4UpgradeStatus) || nested || "");
    if ((type === "standard" || !type) && (rav === "requested" || rav === "confirmed")) {
      return { code: "rav4", label: "RAV4 upgrade" };
    }
    if (!type) return { code: "unknown", label: "Vehicle not recorded" };
    return { code: "standard", label: "Standard car" };
  }

  function collectionDisplay(booking, leg) {
    const ret = leg === "return";
    const pickup = timedPickup(booking, leg);
    const day = journeyDay(booking, leg);
    const flightMonitored = flightMonitoredLeg(booking, leg);
    const unconfirmed = ret
      ? !flightMonitored && (booking.returnTimeToBeConfirmed === true || booking.openReturn === true) && !pickup
      : booking.pickupTimeToBeConfirmed === true && !pickup;
    const flightFollow = ret ? booking.returnFlightDetailsToFollow === true : booking.flightDetailsToFollow === true;
    const landing = ret ? text(booking.returnLandingTime) : text(booking.landingTime);
    let time = pickup ? clockLabel(pickup) : "Time not recorded";
    let note = "";
    if (!pickup && flightMonitored && landing) time = "Pickup after " + landing + " scheduled arrival";
    else if (!pickup && flightMonitored) time = "Flight-monitored collection";
    else if (!pickup && unconfirmed) time = "Collection time to be confirmed";
    else if (pickup && flightMonitored) note = "Flight-monitored collection";
    if (flightFollow) note = note ? note + ". Flight details to follow" : "Flight details to follow";
    if (flightMonitored && landing) note = note ? note + ". Scheduled arrival " + landing + ", not a verified landing" : "Scheduled arrival " + landing + ", not a verified landing";
    return {
      time: time,
      note: note,
      date: day ? dateLabel(dayInstant(day)) : "Date not recorded",
      flightMonitored: flightMonitored,
      day: day,
      timeRecorded: Boolean(pickup),
    };
  }

  function knownCount(value) {
    if (value === undefined || value === null || String(value).trim() === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
  }

  function party(booking) {
    const people = knownCount(booking.passengers);
    const bags = knownCount(booking.luggage != null && booking.luggage !== "" ? booking.luggage : booking.luggagePieces);
    return {
      passengers: people == null ? "Passengers unknown" : people === 1 ? "1 passenger" : people + " passengers",
      luggage: bags == null ? "Luggage unknown" : bags === 1 ? "1 bag" : bags + " bags",
    };
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }

  function pickupOf(booking, leg) {
    return sortInstant(booking, leg);
  }

  function missingOperational(booking, leg) {
    const missing = [];
    if (!journeyDay(booking, leg)) missing.push("journey date");
    const pickup = leg === "return" ? textOf(booking, ["returnPickupLocation"]) : textOf(booking, ["pickupLocation", "pickup"]);
    const destination = leg === "return" ? textOf(booking, ["returnDestination"]) : textOf(booking, ["destination"]);
    if (!pickup) missing.push("pickup address");
    if (!destination) missing.push("destination");
    if (flightMonitoredLeg(booking, leg)) {
      const flight = leg === "return" ? text(booking.returnFlightNumber) : text(booking.flightNumber);
      const landing = leg === "return" ? text(booking.returnLandingTime) : text(booking.landingTime);
      if (!flight) missing.push("flight number");
      if (!landing) missing.push("scheduled arrival time");
    }
    if (booking.paymentStatus === "paid" && !(Number(booking.amountReceivedPence) > 0) && Number(booking.actualFare) > 0) {
      missing.push("recorded payment amount");
    }
    return missing;
  }

  function expandJobs(booking) {
    const from = textOf(booking, ["pickupLocation", "pickup"]);
    const to = textOf(booking, ["destination"]);
    const jobs = [{
      booking: booking,
      leg: "outbound",
      pickup: pickupOf(booking, "outbound"),
      pickupLocation: from,
      destination: to,
      pickupRecorded: Boolean(from),
      destinationRecorded: Boolean(to),
    }];
    if (!hasReturn(booking)) return jobs;
    const returnFrom = textOf(booking, ["returnPickupLocation"]);
    const returnTo = textOf(booking, ["returnDestination"]);
    jobs.push({
      booking: booking,
      leg: "return",
      pickup: pickupOf(booking, "return"),
      pickupLocation: returnFrom || to,
      destination: returnTo || from,
      pickupRecorded: Boolean(returnFrom),
      destinationRecorded: Boolean(returnTo),
    });
    return jobs;
  }

  function uniqueJobs(jobs) {
    const seen = {};
    return jobs.filter(function (job) {
      const key = String((job.booking && job.booking.id) || "") + ":" + job.leg;
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  const ENQUIRY_STATUS = {
    pending: true,
    awaiting_customer_confirmation: true,
    awaiting_deposit: true,
    customer_accepted: true,
    disputed: true,
    quote_rejected: true,
    no_show: true,
  };

  function bookingStatus(booking) {
    return String((booking && (booking.status || booking.adminStatus || booking.customerStatus)) || "");
  }

  function dispatchEligible(job) {
    const booking = job && job.booking;
    if (!booking || isCancelled(booking)) return false;
    const overall = bookingStatus(booking);
    if (ENQUIRY_STATUS[overall]) return false;
    const leg = explicitLegStatus(booking, job.leg);
    if (ENQUIRY_STATUS[leg] || leg === "cancelled") return false;
    if (booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted") return false;
    return true;
  }

  function timingActionsOpen(job, now) {
    if (!job || !dispatchEligible(job) || legCompleted(job.booking, job.leg)) return false;
    const day = journeyDay(job.booking, job.leg);
    const today = londonDayKey(now);
    if (day && day <= today) return true;
    const pickup = timedPickup(job.booking, job.leg) || sortInstant(job.booking, job.leg);
    return Boolean(pickup && pickup.getTime() - now.getTime() <= 6 * 60 * 60 * 1000);
  }

  function inView(job, view, now) {
    const done = legCompleted(job.booking, job.leg);
    if (view === "completed") return done;
    if (done) return false;
    if (!dispatchEligible(job) && view !== "attention") return false;
    if (view === "attention") return missingOperational(job.booking, job.leg).length > 0;
    if (view === "settlements") return false;
    const today = londonDayKey(now);
    const tomorrowDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const tomorrow = londonDayKey(tomorrowDate);
    const day = job.pickup ? londonDayKey(job.pickup) : "";
    if (!day) return view === "upcoming";
    if (day < today) return false;
    if (view === "today") return day === today;
    if (view === "tomorrow") return day === tomorrow;
    return day >= today;
  }

  function matchesDriver(job, driverFilter) {
    const id = driverIdFor(job.booking, job.leg);
    if (!driverFilter || driverFilter === "all") return true;
    if (driverFilter === "unassigned") return !id;
    return id === driverFilter;
  }

  function timePhrase(pickup, now) {
    if (!pickup) return "Pickup time not recorded";
    const mins = Math.round((pickup.getTime() - now.getTime()) / 60000);
    if (mins < -360) return "Pickup time has passed";
    if (mins < -1) return "Overdue";
    if (mins <= 0) return "Due now";
    if (mins < 60) return "In " + mins + " minutes";
    const hours = Math.floor(mins / 60);
    const rest = mins % 60;
    if (hours >= 48) {
      const days = Math.floor(hours / 24);
      const leftover = hours % 24;
      if (!leftover) return "In " + days + " days";
      return "In " + days + " days " + leftover + (leftover === 1 ? " hour" : " hours");
    }
    if (!rest) return hours === 1 ? "In 1 hour" : "In " + hours + " hours";
    return "In " + hours + (hours === 1 ? " hour " : " hours ") + rest + " minutes";
  }

  function clockLabel(date) {
    if (!date) return "Time not recorded";
    return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
  }

  function dateLabel(date) {
    if (!date) return "Date not recorded";
    const formatted = new Intl.DateTimeFormat("en-GB", {
      weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London",
    }).format(date);
    return formatted.indexOf(",") === -1 ? formatted.replace(/^([^ ]+) /, "$1, ") : formatted;
  }

  function dayHeading(date, now) {
    if (!date) return "Time not recorded";
    const day = startOfDay(date).getTime();
    const today = startOfDay(now).getTime();
    const label = dateLabel(date);
    if (day < today) return "Still to finish · " + label;
    if (day === today) return "Today · " + label;
    if (day === today + 86400000) return "Tomorrow · " + label;
    return label;
  }

  function pounds(n) {
    return "£" + n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function moneyLabel(pence) {
    return pounds(Number(pence || 0) / 100);
  }

  function depositRequiredPence(booking) {
    if (booking.depositRequired !== true) return 0;
    return Math.max(0, Math.round((Number(booking.depositAmount) || 0) * 100));
  }

  function depositReceivedPence(booking) {
    const required = depositRequiredPence(booking);
    if (!(required > 0)) return 0;
    const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
    const tagged = entries.reduce(function (sum, entry) {
      if (!entry || entry.mode === "remove") return sum;
      const isDeposit = entry.kind === "deposit" || String(entry.clientRequestId || "").indexOf("deposit-") === 0;
      return isDeposit ? sum + Math.max(0, Math.round(Number(entry.amountPence) || 0)) : sum;
    }, 0);
    if (tagged > 0) return Math.min(required, tagged);
    if (String(booking.depositStatus || "") === "paid") return required;
    return Math.min(required, Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0)));
  }

  function paymentLines(booking, summary) {
    const lines = [];
    const fare = agreedFarePence(booking);
    if (fare > 0) lines.push({ label: "Total agreed fare", value: moneyLabel(fare) });
    else lines.push({ label: "Total agreed fare", value: String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set" });
    if (summary.kind === "account") {
      lines.push({ label: "Account booking", value: "No payment to collect", prominent: true });
      return lines;
    }
    if (summary.kind === "paid") {
      const requiredPaid = depositRequiredPence(booking);
      const receivedPaid = depositReceivedPence(booking);
      const receivedKnown = booking.amountReceivedPence !== undefined && booking.amountReceivedPence !== null && String(booking.amountReceivedPence).trim() !== "";
      lines.push({ label: "Deposit required", value: requiredPaid > 0 ? moneyLabel(requiredPaid) : "No deposit required" });
      lines.push({ label: "Deposit received", value: moneyLabel(receivedPaid) });
      lines.push({ label: "Amount paid", value: receivedKnown ? moneyLabel(effectiveReceivedPence(booking)) : "Paid, amount not recorded" });
      lines.push({ label: "Amount currently due", value: moneyLabel(0) });
      lines.push({ label: "Total outstanding balance", value: receivedKnown ? moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking))) : "No payment to collect" });
      lines.push({ label: "Balance after required deposit", value: receivedKnown ? moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking))) : "No payment to collect" });
      lines.push(summary.outstandingPence > 0
        ? { label: "Balance to collect", value: "No payment to collect on this leg", prominent: true }
        : { label: "Fully paid", value: "No payment to collect", prominent: true });
      return lines;
    }
    const required = depositRequiredPence(booking);
    const received = depositReceivedPence(booking);
    if (required <= 0) lines.push({ label: "Deposit required", value: "No deposit required" });
    else {
      lines.push({ label: "Deposit required", value: moneyLabel(required) });
      lines.push({ label: "Deposit received", value: moneyLabel(received) });
    }
    lines.push({ label: "Amount paid", value: moneyLabel(effectiveReceivedPence(booking)) });
    const fareMissingLabel = String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set";
    lines.push({ label: "Total outstanding balance", value: fare > 0 ? moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking))) : fareMissingLabel });
    const depositStillDue = Math.max(0, required - received);
    lines.push({ label: "Balance after required deposit", value: fare > 0 ? moneyLabel(Math.max(0, fare - effectiveReceivedPence(booking) - depositStillDue)) : fareMissingLabel });
    if (summary.kind === "office" || summary.amountToCollectPence == null) {
      lines.push({ label: "Amount currently due", value: fare > 0 ? "Check with the office" : (String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set") });
      return lines;
    }
    lines.push({ label: "Amount currently due", value: moneyLabel(summary.amountToCollectPence), prominent: true });
    return lines;
  }

  function agreedFarePence(booking) {
    const extras = Array.isArray(booking.additionalCharges)
      ? booking.additionalCharges.reduce(function (sum, row) {
        return sum + Math.max(0, Math.round(Number(row && row.amountPence) || 0));
      }, 0)
      : 0;
    const quote = booking.issuedQuote && typeof booking.issuedQuote === "object" ? booking.issuedQuote : null;
    const base = quote && Number.isFinite(Number(quote.finalFarePence))
      ? Math.max(0, Math.round(Number(quote.finalFarePence)))
      : (Number.isFinite(Number(booking.actualFare)) ? Math.max(0, Math.round(Number(booking.actualFare) * 100)) : 0);
    return base + extras;
  }

  function effectiveReceivedPence(booking) {
    const recorded = Math.max(0, Math.round(Number(booking.amountReceivedPence) || 0));
    if (String(booking.depositStatus || "") !== "paid") return recorded;
    const depositPence = booking.depositRequired === true
      ? Math.max(0, Math.round((Number(booking.depositAmount) || 0) * 100))
      : 0;
    if (!(depositPence > 0)) return recorded;
    const entries = Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [];
    const depositRecorded = entries.some(function (entry) {
      return entry && (entry.kind === "deposit" || String(entry.clientRequestId || "").indexOf("deposit-") === 0);
    }) || recorded >= depositPence;
    return depositRecorded ? recorded : recorded + depositPence;
  }

  /** Same meanings as functions driverPaymentSummary for Driver Hub / Family Jobs. */
  function paymentSummary(booking, leg) {
    booking = Object.assign({}, booking, booking.acceptedServiceTerms || {});
    const method = String(booking.paymentMethod || "").trim();
    const methodKey = method.toLowerCase();
    const farePence = agreedFarePence(booking);
    const outstandingPence = Math.max(0, farePence - effectiveReceivedPence(booking));
    const receivedKnown = booking.amountReceivedPence !== undefined && booking.amountReceivedPence !== null && String(booking.amountReceivedPence).trim() !== "";
    const statusPaid = String(booking.paymentStatus || "").toLowerCase() === "paid";
    const paid = farePence > 0 && (outstandingPence <= 0 || (statusPaid && !receivedKnown));
    function finish(summary) {
      summary.lines = paymentLines(booking, summary);
      return summary;
    }

    if (methodKey === "account" || methodKey === "on account" || methodKey === "invoice") {
      return finish({
        kind: "account",
        amountToCollectPence: 0,
        outstandingPence: outstandingPence,
        paymentMethod: method || "account",
        title: "On account — no payment to collect",
        detail: "This is an invoiced job. Complete the journey without collecting payment.",
        text: "On account — no payment to collect",
      });
    }
    if (!(farePence > 0)) {
      return finish({
        kind: "office",
        amountToCollectPence: null,
        outstandingPence: 0,
        paymentMethod: method,
        title: String(booking.status || "") === "pending" || booking.guestRequest === true ? "Awaiting Quotation" : "Fare Not Set",
        detail: "No fare has been recorded. Check with the office before collecting payment.",
        text: "No fare has been recorded.",
      });
    }
    if (paid) {
      return finish({
        kind: "paid",
        amountToCollectPence: 0,
        outstandingPence: 0,
        paymentMethod: method,
        title: "Already paid",
        detail: "Nothing remains due on this booking.",
        text: "Already paid. Nothing remains due on this booking.",
      });
    }

    const raw = leg === "return" ? booking.dueOnReturn : booking.dueOnOutbound;
    const schedule = (raw === undefined || raw === null || String(raw).trim() === "")
      ? null
      : (Number.isFinite(Number(raw)) ? Number(raw) : null);
    const legExtras = (Array.isArray(booking.additionalCharges) ? booking.additionalCharges : [])
      .filter(function (row) { return row && (row.leg === leg || row.id === "trip-time-" + leg); })
      .reduce(function (sum, row) { return sum + Math.max(0, Math.round(Number(row.amountPence) || 0)); }, 0);
    const legReceived = (Array.isArray(booking.paymentEntries) ? booking.paymentEntries : [])
      .filter(function (row) { return row && row.leg === leg && row.mode === "add"; })
      .reduce(function (sum, row) { return sum + Math.max(0, Math.round(Number(row.amountPence) || 0)); }, 0);

    if (schedule != null) {
      const amount = Math.min(outstandingPence, Math.max(0, Math.round(schedule * 100) + legExtras - legReceived));
      return finish({
        kind: amount > 0 ? "collect" : "paid",
        amountToCollectPence: amount,
        outstandingPence: outstandingPence,
        paymentMethod: method,
        title: amount > 0 ? ("Amount to collect on this leg: " + moneyLabel(amount)) : "Already paid",
        detail: [
          method ? ("Agreed payment method: " + method) : "Payment method not recorded.",
          outstandingPence > amount ? ("Booking balance due overall: " + moneyLabel(outstandingPence) + ".") : "",
        ].filter(Boolean).join(" "),
        text: amount > 0
          ? ("Collect " + pounds(amount / 100) + " on this leg.")
          : "Already paid. Nothing remains due on this booking.",
      });
    }

    if (!hasReturn(booking)) {
      return finish({
        kind: "collect",
        amountToCollectPence: outstandingPence,
        outstandingPence: outstandingPence,
        paymentMethod: method,
        title: "Amount to collect on this leg: " + moneyLabel(outstandingPence),
        detail: method ? ("Agreed payment method: " + method) : "Payment method not recorded.",
        text: "Collect " + pounds(outstandingPence / 100) + " on this leg.",
      });
    }

    return finish({
      kind: "office",
      amountToCollectPence: null,
      outstandingPence: outstandingPence,
      paymentMethod: method,
      title: "Check with the office",
      detail: "This return booking has no agreed amount for this leg. Booking balance due overall: " +
        moneyLabel(outstandingPence) + ". You can still complete the journey.",
      text: "Check with the office",
    });
  }

  function collectInstruction(booking, leg) {
    const attached = booking && booking[leg + "PaymentSummary"];
    if (attached && attached.kind && Array.isArray(attached.lines)) return attached;
    return paymentSummary(booking, leg);
  }

  function cardPayment(booking, summary) {
    const fare = agreedFarePence(booking);
    const lines = [];
    lines.push({ label: "Total agreed fare", value: fare > 0 ? moneyLabel(fare) : "Fare not set" });
    if (summary.kind === "account") {
      lines.push({ label: "Account booking", value: "No payment to collect", prominent: true, tone: "paid" });
      return lines;
    }
    const required = depositRequiredPence(booking);
    if (required > 0) {
      const receivedDeposit = depositReceivedPence(booking);
      lines.push({ label: "Deposit", value: receivedDeposit >= required ? "Deposit paid" : "Deposit outstanding", tone: receivedDeposit >= required ? "paid" : "due" });
    }
    const receivedKnown = booking.amountReceivedPence !== undefined && booking.amountReceivedPence !== null && String(booking.amountReceivedPence).trim() !== "";
    lines.push({ label: "Total paid", value: receivedKnown ? moneyLabel(effectiveReceivedPence(booking)) : (summary.kind === "paid" ? "Paid, amount not recorded" : moneyLabel(0)) });
    const due = summary.kind === "paid" || summary.kind === "account" ? 0 : (summary.amountToCollectPence == null ? null : summary.amountToCollectPence);
    lines.push({
      label: summary.kind === "paid" ? "Fully paid" : (due == null ? "Amount currently due" : "Amount currently due"),
      value: summary.kind === "paid" ? "No payment to collect" : (due == null ? "Check with the office" : moneyLabel(due)),
      prominent: true,
      tone: summary.kind === "paid" ? "paid" : "due",
    });
    if (summary.outstandingPence > 0 && due != null && summary.outstandingPence !== due) {
      lines.push({ label: "Total outstanding balance", value: moneyLabel(summary.outstandingPence), tone: "due" });
    }
    if (summary.paymentMethod) lines.push({ label: "Payment method", value: summary.paymentMethod });
    return lines;
  }

  function operationalNotes(booking, leg) {
    const notes = [];
    const special = text(booking.specialRequirements) + " " + text(booking.notes);
    const assistance = leg === "return" ? text(booking.returnAssistanceNote) : text(booking.assistanceNote);
    if (/child seat|booster/i.test(special)) notes.push("Child or booster seat");
    if (/meet and greet|meet-and-greet/i.test(special)) notes.push("Meet and greet");
    if (assistance || /wheelchair|mobility|assistance/i.test(special)) notes.push("Special assistance");
    if (/oversized|extra luggage|large case/i.test(special)) notes.push("Additional luggage");
    if (flightMonitoredLeg(booking, leg)) notes.push("Flight-monitored collection");
    else if ((leg === "return" ? booking.returnCollectionArrangement : booking.collectionArrangement) === "fixed_time") notes.push("Fixed-time collection");
    const stops = leg === "return" ? booking.returnStops : booking.stops;
    if (Array.isArray(stops) && stops.length > 2) notes.push("Multiple stops");
    return notes;
  }

  function preservedLegStatus(explicit, hasDriver, overall) {
    const current = String(explicit || "");
    if (current === "completed" || current === "cancelled" || current === "needs_review" || current === "in_progress") return current;
    if (hasDriver) return "allocated";
    if (current && current !== "allocated") return current;
    if (overall === "awaiting_customer_confirmation" || overall === "pending") return overall;
    return "confirmed";
  }

  /** Driver and vehicle for one leg. Payment fields are not included. */
  function allocationPatch(booking, leg, driverId, vehicleId) {
    const target = leg === "return" ? "return" : "outbound";
    const driver = text(driverId);
    const vehicle = text(vehicleId);
    if (!booking || booking.status === "cancelled" || booking.customerStatus === "cancelled" || booking.adminStatus === "cancelled" || booking.status === "completed") {
      return { ok: false, error: "This journey is closed." };
    }
    if (booking.status === "disputed" || booking.adminStatus === "disputed" || booking.customerStatus === "disputed") {
      return { ok: false, error: "This booking is disputed. Driver allocation stays blocked until the office reviews it." };
    }
    const issued = Number(booking.quoteIssuedVersion) || 0;
    const accepted = Number(booking.quoteAcceptedVersion) || 0;
    const guest = booking.guestRequest === true || booking.source === "website" || booking.source === "customer_app";
    const staffReason = String(booking.staffConfirmationReason || "").trim();
    if (guest && issued > 0 && accepted !== issued && staffReason.length < 3) {
      return { ok: false, error: "Customer acceptance is not verified. Driver allocation stays blocked." };
    }
    if (guest && !String(booking.hirerPhone || booking.phone || "").trim()) {
      return { ok: false, error: "A mobile number is required before a driver can be allocated." };
    }
    if (!["confirmed", "allocated", "completed"].includes(String(booking.status || ""))) {
      return { ok: false, error: "This booking is not confirmed. Driver allocation stays blocked." };
    }
    if (explicitLegStatus(booking, target) === "completed" || explicitLegStatus(booking, target) === "cancelled") {
      return { ok: false, error: "This journey is closed." };
    }
    const fields = target === "return"
      ? { returnDriverId: driver, returnVehicleId: vehicle }
      : { driverId: driver, vehicleId: vehicle };
    if (!hasReturn(booking)) {
      const status = driver ? "allocated" : booking.status === "allocated" ? "confirmed" : String(booking.status || "confirmed");
      return {
        ok: true,
        update: Object.assign({}, fields, {
          status: status,
          adminStatus: status,
          outboundStatus: preservedLegStatus(booking.outboundStatus, Boolean(driver), booking.status),
        }),
      };
    }
    const outboundDriver = target === "outbound" ? driver : text(booking.driverId);
    const returnDriver = target === "return" ? driver : text(booking.returnDriverId);
    const status = outboundDriver || returnDriver
      ? "allocated"
      : booking.status === "allocated" ? "confirmed" : String(booking.status || "confirmed");
    return {
      ok: true,
      update: Object.assign({}, fields, {
        status: status,
        adminStatus: status,
        outboundStatus: preservedLegStatus(booking.outboundStatus, Boolean(outboundDriver), booking.status),
        returnStatus: preservedLegStatus(booking.returnStatus, Boolean(returnDriver), booking.status),
      }),
    };
  }

  function assignmentOverlap(booking, leg, driverId, vehicleId, rows) {
    const driver = text(driverId);
    const vehicle = text(vehicleId);
    if (!driver && !vehicle) return "";
    const at = timedPickup(booking, leg);
    if (!at) return "";
    const windowMs = 90 * 60 * 1000;
    const others = rows || [];
    for (let i = 0; i < others.length; i += 1) {
      const other = others[i];
      if (!other || other.id === booking.id || other.status === "cancelled") continue;
      const points = [{
        at: timedPickup(other, "outbound"),
        driver: other.driverId,
        vehicle: other.vehicleId,
        status: other.outboundStatus || other.status,
      }];
      if (hasReturn(other)) {
        points.push({
          at: timedPickup(other, "return"),
          driver: other.returnDriverId,
          vehicle: other.returnVehicleId,
          status: other.returnStatus || other.status,
        });
      }
      for (let p = 0; p < points.length; p += 1) {
        const point = points[p];
        if (point.status === "cancelled" || point.status === "completed") continue;
        const time = point.at instanceof Date ? point.at : toDate(point.at);
        if (!time || Math.abs(time.getTime() - at.getTime()) > windowMs) continue;
        if (driver && text(point.driver) === driver) return "That driver is already allocated to another journey within 90 minutes.";
        if (vehicle && text(point.vehicle) === vehicle) return "That vehicle is already allocated to another journey within 90 minutes.";
      }
    }
    return "";
  }

  function collecting(booking, leg) {
    return leg === "return" ? booking.returnAirportCollection === true : booking.airportCollection === true;
  }

  function airportAddress(value) {
    return /\b(heathrow|gatwick|luton|stansted|birmingham airport|london city|bristol airport|lhr|lgw|ltn|stn|bhx|lcy|brs|terminal)\b/i.test(text(value));
  }

  function flightForLeg(booking, leg) {
    const ret = leg === "return";
    const flight = ret ? text(booking.returnFlightNumber) : text(booking.flightNumber);
    const terminal = ret ? text(booking.returnTerminal) : text(booking.terminal);
    const landing = text(ret ? (booking.returnLandingTime || booking.returnScheduledLanding || "") : (booking.landingTime || booking.scheduledLanding || ""));
    const pickup = ret ? text(booking.returnPickupLocation) : textOf(booking, ["pickupLocation", "pickup"]);
    const arrangement = ret ? text(booking.returnCollectionArrangement) : text(booking.collectionArrangement);
    const collection = collecting(booking, leg) || arrangement === "flight_monitored" || arrangement === "fixed_time" || (flight && airportAddress(pickup));
    if (!collection) return null;
    const verified = ret ? booking.returnVerifiedLandingAt : booking.verifiedLandingAt;
    const verifiedStatus = ret ? text(booking.returnLandingStatus) : text(booking.landingStatus);
    const verifiedSource = ret ? text(booking.returnVerifiedLandingSource) : text(booking.verifiedLandingSource);
    return {
      flight: flight || "Flight not recorded",
      flightRecorded: Boolean(flight),
      terminal: terminal || "Terminal not recorded",
      terminalRecorded: Boolean(terminal),
      landing: landing,
      landingLabel: landing ? "Scheduled arrival " + landing : "Scheduled arrival not recorded",
      verified: verifiedStatus === "actual" && verified ? String(verified) : "",
      verifiedSource: verifiedSource,
      arrangement: flightMonitoredLeg(booking, leg) ? "Flight-monitored collection" : (arrangement === "fixed_time" ? "Fixed-time collection" : "Airport collection"),
      airport: pickup || "Airport not recorded",
    };
  }

  function notePieces(booking) {
    const special = text(booking.specialRequirements);
    const notes = text(booking.notes);
    const pieces = [];
    if (special) pieces.push({ label: "Original requirements", text: special });
    if (notes && notes.toLowerCase() !== special.toLowerCase()) pieces.push({ label: "Original notes", text: notes });
    else if (notes && !special) pieces.push({ label: "Original notes", text: notes });
    else if (special && notes && notes.toLowerCase() === special.toLowerCase()) {
      return [{ label: "Original notes", text: notes }];
    }
    return pieces;
  }

  function terminalDigits(value) {
    const match = String(value || "").match(/\b([1-5])\b/);
    return match ? match[1] : "";
  }

  function mentionedTerminals(notes) {
    const found = [];
    const pattern = /terminal\s*([1-5])|\bT([1-5])\b/gi;
    let match = pattern.exec(notes);
    while (match) {
      const digit = match[1] || match[2];
      if (digit && found.indexOf(digit) === -1) found.push(digit);
      match = pattern.exec(notes);
    }
    return found;
  }

  function terminalConflict(booking, leg) {
    if (!collecting(booking, leg)) return "";
    const stored = terminalDigits(leg === "return" ? booking.returnTerminal : booking.terminal);
    if (!stored) return "";
    const other = mentionedTerminals(notePieces(booking).map(function (row) { return row.text; }).join(" ")).filter(function (digit) {
      return digit !== stored;
    });
    if (!other.length) return "";
    return "The notes mention terminal " + other.join(" and ") + " and the stored terminal is " + stored + ". Review this before you travel.";
  }

  function routeConflict(job) {
    const stops = job.leg === "return" ? job.booking.returnStops : job.booking.stops;
    const pickup = text(job.pickupLocation).toLowerCase();
    const destination = text(job.destination).toLowerCase();
    if (Array.isArray(stops) && stops.length) {
      const first = text(stops[0] && stops[0].address).toLowerCase();
      if (first && pickup && first !== pickup) return "The first stop does not match the pickup. Review the route.";
    } else if (pickup && destination && pickup === destination) {
      return "Pickup and destination are the same. Review the route.";
    }
    return "";
  }

  function vagueCollection(booking, leg) {
    if (!collecting(booking, leg)) return false;
    const terminal = leg === "return" ? text(booking.returnTerminal) : text(booking.terminal);
    if (terminal) return false;
    const notes = notePieces(booking).map(function (row) { return row.text; }).join(" ");
    if (!notes) return true;
    return /^(ok|okay|thanks|thank you|as discussed|collect|please collect|airport|collect from the airport)\.?$/i.test(notes);
  }

  function pickupUnresolved(address) {
    const value = text(address);
    if (value.length < 4) return true;
    return /^(tbc|tba|unknown|as discussed|pickup|address)$/i.test(value);
  }

  function landingMention(notes) {
    const match = String(notes).match(/\b(?:lands?|landing|scheduled to land)\s+(?:at\s+)?\d{1,2}[:.]\d{2}\b/i);
    return match ? match[0].replace(/\s+/g, " ").trim() : "";
  }

  function summary(booking) {
    const body = notePieces(booking).map(function (row) { return row.text; }).join(" ");
    if (!body) return "";
    const bits = [];
    if (/child seat/i.test(body)) bits.push("Child seat requested");
    if (/meet at arrivals/i.test(body)) bits.push("Meet at arrivals");
    if (/big cases|large cases|suitcases/i.test(body)) bits.push("Large cases mentioned");
    return bits.join(". ");
  }

  function allocation(booking, leg, driverName) {
    if (booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted" && booking.status !== "cancelled" && booking.status !== "completed") {
      return { code: "awaiting", label: "Awaiting availability. No car is allocated." };
    }
    if (!driverIdFor(booking, leg)) return { code: "unassigned", label: "Unassigned" };
    const status = legStatus(booking, leg);
    const name = driverName || "the named driver";
    if (status === "completed") return { code: "completed", label: "Completed" };
    if (status === "allocated") return { code: "allocated", label: "Allocated to " + name };
    if (status === "pending" || status === "awaiting_customer_confirmation") {
      return { code: "named", label: driverName + " is named. The job is not accepted." };
    }
    return { code: "named", label: "Office confirmed. Not marked allocated." };
  }

  function stopsFor(job) {
    const stored = job.leg === "return" ? job.booking.returnStops : job.booking.stops;
    if (Array.isArray(stored) && stored.length) {
      return stored.map(function (stop, index) {
        return {
          role: stop && stop.type === "dropoff" ? "Drop off" : index === 0 ? "Pickup" : "Stop",
          address: text(stop && stop.address) || "Address not recorded",
          note: text(stop && stop.notes),
        };
      });
    }
    return [
      { role: "Pickup", address: job.pickupRecorded ? job.pickupLocation : "Pickup not recorded", note: "" },
      { role: "Drop off", address: job.destinationRecorded ? job.destination : "Destination not recorded", note: "" },
    ];
  }

  function mapLinkForJob(job) {
    const booking = job.booking || {};
    const place = job.leg === "return" ? booking.returnPickupPlace : booking.pickupPlace;
    const stops = job.leg === "return" ? booking.returnStops : booking.stops;
    const firstPlace = Array.isArray(stops) && stops[0] && stops[0].place ? stops[0].place : null;
    const candidates = [place, firstPlace];
    for (let i = 0; i < candidates.length; i += 1) {
      const row = candidates[i];
      if (!row || typeof row !== "object") continue;
      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return "https://www.google.com/maps?q=" + encodeURIComponent(lat + "," + lng);
      }
    }
    const address = job.pickupRecorded ? job.pickupLocation : "";
    if (address) return "https://www.google.com/maps?q=" + encodeURIComponent(address);
    return "";
  }

  function presentJob(job, lists, now) {
    const booking = job.booking;
    const driverId = driverIdFor(booking, job.leg);
    const vehicleId = vehicleIdFor(booking, job.leg);
    const named = lookup(lists.drivers, driverId, "name");
    const driverName = driverId ? (named || "Driver not listed") : "Unassigned";
    const registration = lookup(lists.vehicles, vehicleId, "registration");
    const vehicleName = [lookup(lists.vehicles, vehicleId, "make"), lookup(lists.vehicles, vehicleId, "model")].filter(Boolean).join(" ");
    const registrationLine = registration ? (vehicleName ? vehicleName + " · " + registration : registration) : "";
    const counts = party(booking);
    const flight = flightForLeg(booking, job.leg);
    const notes = notePieces(booking);
    const conflict = terminalConflict(booking, job.leg) || routeConflict(job);
    const vague = vagueCollection(booking, job.leg);
    const unresolved = pickupUnresolved(job.pickupLocation) || !job.pickupRecorded;
    const done = legCompleted(booking, job.leg);
    const futureCompleted = done && journeyDay(booking, job.leg) > londonDayKey(now);
    const timed = timedPickup(booking, job.leg);
    const lateMinutes = timed ? Math.round((now.getTime() - timed.getTime()) / 60000) : 0;
    const overdue = !done && timed && lateMinutes > 1 && lateMinutes <= 360 && timed >= startOfDay(now);
    const missing = missingOperational(booking, job.leg);
    const badges = [];
    if (!driverId) badges.push({ code: "info", text: "Unassigned" });
    if (!registrationLine) badges.push({ code: "attention", text: "No vehicle recorded" });
    if (unresolved) badges.push({ code: "attention", text: "Pickup details missing" });
    if (missing.length) badges.push({ code: "attention", text: "Needs office attention" });
    let warning = "";
    if (futureCompleted) warning = "This completed record is dated in the future. Ask the office to review it.";
    else if (overdue) warning = "Overdue. This job is not completed.";
    else if (allocation(booking, job.leg, named).code === "awaiting") warning = "Awaiting availability confirmation. No car is allocated.";
    else if (conflict) warning = conflict;
    else if (missing.length) warning = "Needs office attention: " + missing.join(", ") + ".";
    else if (vague) warning = "Collection point is not specific. Confirm it with the office.";
    else if (unresolved) warning = "Pickup details are not specific.";
    const pickupLabel = timed ? clockLabel(timed) : collectionDisplay(booking, job.leg).time;
    const landingNote = flight
      ? (flight.landing
        ? "Scheduled arrival " + flight.landing + ". " + (timed ? "Driver pickup is " + pickupLabel + "." : "Pickup is after that scheduled arrival.")
        : (landingMention(notes.map(function (row) { return row.text; }).join(" "))
          ? "Notes mention landing (" + landingMention(notes.map(function (row) { return row.text; }).join(" ")) + "). " + (timed ? "Driver pickup is " + pickupLabel + "." : "Flight-monitored collection.")
          : "Scheduled landing is not recorded."))
      : "";
    const verified = job.leg === "return" ? booking.returnVerifiedLandingAt : booking.verifiedLandingAt;
    const extra = (function () {
      const stops = job.leg === "return" ? booking.returnStops : booking.stops;
      if (!Array.isArray(stops) || stops.length < 3) return "";
      const extraCount = stops.length - 2;
      return extraCount === 1 ? "1 extra stop" : extraCount + " extra stops";
    })();
    const stopRows = stopsFor(job);
    const meetingInstructions = text(stopRows[0] && stopRows[0].note);
    const passenger = textOf(booking, ["passengerName"]) || textOf(booking, ["hirerName", "name"]) || "Name not recorded";
    const billingAccount = textOf(booking, ["billingAccountName"]);
    const when = collectionDisplay(booking, job.leg);
    const statusCode = explicitLegStatus(booking, job.leg);
    return {
      time: when.time,
      date: when.date,
      timeNote: when.note,
      remaining: done ? "Completed" : (timed ? timePhrase(timed, now) : (when.day ? "Journey date recorded" : "Journey date not recorded")),
      missing: missing,
      needsAttention: missing.length > 0,
      verifiedLanding: verified ? String(verified) : "",
      overdue: overdue,
      pickup: job.pickupRecorded ? job.pickupLocation : "Pickup not recorded",
      destination: job.destinationRecorded ? job.destination : (job.destination || "Drop off not recorded"),
      pickupLabel: "Pickup",
      dropOffLabel: "Drop off",
      driverName: driverName,
      registration: registrationLine || "No vehicle recorded",
      category: category(booking.vehicleType),
      vehicle: vehicleBadge(booking),
      passengers: counts.passengers,
      luggage: counts.luggage,
      allocation: allocation(booking, job.leg, named || driverName),
      statusLabel: readableStatus(statusCode),
      statusCode: statusCode,
      canComplete: canMarkCompleted(booking, job.leg),
      badges: badges,
      warning: warning,
      summary: summary(booking),
      legLabel: hasReturn(booking) ? (job.leg === "return" ? "Return" : "Outbound") : "",
      extraStops: extra,
      flight: flight,
      landingNote: verified ? (landingNote ? landingNote + " Verified landing recorded." : "Verified landing recorded.") : landingNote,
      collect: collectInstruction(booking, job.leg),
      cardPay: cardPayment(booking, collectInstruction(booking, job.leg)),
      instructions: operationalNotes(booking, job.leg),
      stops: stopRows,
      meetingInstructions: meetingInstructions,
      mapLink: mapLinkForJob(job),
      customer: passenger,
      billingAccount: billingAccount,
      phone: textOf(booking, ["hirerPhone", "phone"]),
      notes: notes,
      nextAction: done
        ? (futureCompleted ? "Ask the office to review this future-dated completed record." : "This journey is completed. The office holds the locked record.")
        : (warning || (timingActionsOpen(job, now) ? "Open navigation and go to the pickup." : "This journey is not yet due for collection actions.")),
      timingOpen: timingActionsOpen(job, now),
      futureCompleted: futureCompleted,
      completed: done,
    };
  }

  function selectJobs(bookings, view, now, driverFilter) {
    return uniqueJobs(bookings
      .filter(function (row) { return !isCancelled(row); })
      .flatMap(expandJobs)
      .filter(function (job) { return matchesDriver(job, driverFilter) && inView(job, view, now); })
      .filter(function (job) { return view === "completed" || view === "attention" || dispatchEligible(job); }))
      .sort(function (a, b) {
        const diff = (a.pickup ? a.pickup.getTime() : 0) - (b.pickup ? b.pickup.getTime() : 0);
        return view === "completed" ? -diff : diff;
      });
  }

  function nextJourney(bookings, now, driverFilter) {
    return uniqueJobs(bookings
      .filter(function (row) { return !isCancelled(row); })
      .flatMap(expandJobs))
      .filter(function (job) {
        return matchesDriver(job, driverFilter)
          && dispatchEligible(job)
          && !legCompleted(job.booking, job.leg)
          && job.pickup
          && (timedPickup(job.booking, job.leg)
            ? (job.pickup >= startOfDay(now) && job.pickup.getTime() >= now.getTime() - 6 * 60 * 60 * 1000)
            : journeyDay(job.booking, job.leg) >= londonDayKey(now))
          && !(job.booking.vehicleType === "executive" && job.booking.executiveAvailability !== "accepted");
      })
      .sort(function (a, b) { return (a.pickup ? a.pickup.getTime() : 0) - (b.pickup ? b.pickup.getTime() : 0); })[0] || null;
  }

  function nextTitle(driverFilter) {
    if (driverFilter && driverFilter !== "all" && driverFilter !== "unassigned") return "Next assigned journey";
    if (driverFilter === "unassigned") return "Next unassigned journey";
    return "Next shared journey";
  }

  function groupJobs(jobs, now, view) {
    const groups = [];
    jobs.forEach(function (job) {
      const day = journeyDay(job.booking, job.leg);
      const key = day || "none";
      let group = groups.find(function (row) { return row.key === key; });
      if (!group) {
        const heading = view === "completed"
          ? ((day && day > londonDayKey(now) ? "Future-dated completed · office review · " : "") + (day ? dateLabel(dayInstant(day)) : "Date not recorded"))
          : dayHeading(day ? dayInstant(day) : null, now);
        group = { key: key, label: heading, jobs: [] };
        groups.push(group);
      }
      group.jobs.push(job);
    });
    return groups;
  }

  function previewBundle() {
    const now = new Date("2026-11-15T15:10:00");
    const copied = "Hi can you collect us from Heathrow terminal 3 flight BA249 lands at 18:40 we have 2 big cases and a child seat please meet at arrivals thanks so much see you then";
    return {
      now: now,
      drivers: [
        { id: "sam", name: "Sam Test" },
        { id: "alex", name: "Alex Test", defaultVehicleId: "car-out" },
      ],
      vehicles: [
        { id: "car-out", registration: "TE57 OUT" },
        { id: "car-ret", registration: "TE57 RET" },
      ],
      bookings: [
        {
          id: "overdue",
          bookingNumber: "SYN-LATE",
          status: "confirmed",
          pickupTime: "2026-11-15T14:00:00",
          dateTime: "2026-11-15T14:00:00",
          pickupLocation: "TBC",
          destination: "Oxford Station",
          driverId: "sam",
          vehicleType: "standard",
          passengers: 0,
          luggage: null,
          hirerName: "Late Example",
          hirerPhone: "07700900001",
          notes: "as discussed",
          paymentStatus: "pending",
          actualFare: 30,
        },
        {
          id: "archive",
          bookingNumber: "SYN-OLD",
          status: "confirmed",
          pickupTime: "2026-11-01T09:00:00",
          dateTime: "2026-11-01T09:00:00",
          pickupLocation: "Oxford",
          destination: "Didcot",
          driverId: "sam",
          vehicleType: "standard",
          passengers: 1,
          luggage: 1,
          hirerName: "Old Example",
          hirerPhone: "07700900002",
          paymentStatus: "pending",
        },
        {
          id: "standard",
          bookingNumber: "SYN-STD",
          status: "allocated",
          pickupTime: "2026-11-15T16:40:00",
          dateTime: "2026-11-15T16:40:00",
          pickupLocation: "12 Park End Street, Oxford OX1 1HH",
          destination: "Oxford Station",
          driverId: "sam",
          vehicleId: "car-out",
          vehicleType: "standard",
          passengers: 2,
          luggage: 2,
          hirerName: "Sam Customer",
          hirerPhone: "07700900789",
          paymentStatus: "pending",
          actualFare: 18,
        },
        {
          id: "air",
          bookingNumber: "SYN-AIR",
          status: "allocated",
          airportCollection: true,
          flightNumber: "BA249",
          terminal: "5",
          pickupTime: "2026-11-15T17:20:00",
          dateTime: "2026-11-15T17:20:00",
          pickupLocation: "Heathrow Terminal 5, TW6 2GA",
          destination: "12 Park End Street, Oxford OX1 1HH",
          driverId: "sam",
          vehicleId: "car-out",
          vehicleType: "standard",
          passengers: 3,
          luggage: 2,
          hirerName: "Air Example",
          hirerPhone: "07700900222",
          specialRequirements: copied,
          notes: copied,
          paymentStatus: "pending",
        },
        {
          id: "exec",
          bookingNumber: "SYN-EXEC",
          status: "pending",
          vehicleType: "executive",
          executiveAvailability: "awaiting_confirmation",
          serviceType: "executive",
          pickupTime: "2026-11-15T18:30:00",
          dateTime: "2026-11-15T18:30:00",
          pickupLocation: "Oxford",
          destination: "Heathrow Terminal 5",
          passengers: "",
          luggage: 0,
          hirerName: "Guest Example",
          hirerPhone: "07700900456",
          paymentStatus: "pending",
          actualFare: 150,
        },
        {
          id: "return-job",
          bookingNumber: "SYN-RET",
          status: "allocated",
          bookingType: "return",
          returnTrip: true,
          outboundStatus: "completed",
          returnStatus: "allocated",
          pickupTime: "2026-11-15T10:00:00",
          dateTime: "2026-11-15T10:00:00",
          pickupLocation: "12 Park End Street, Oxford OX1 1HH",
          destination: "Heathrow Terminal 5",
          returnPickupTime: "2026-11-15T20:15:00",
          returnPickupLocation: "Heathrow Terminal 5, TW6 2GA",
          returnDestination: "12 Park End Street, Oxford OX1 1HH",
          driverId: "sam",
          returnDriverId: "alex",
          vehicleId: "car-out",
          returnVehicleId: "car-ret",
          vehicleType: "standard",
          passengers: 1,
          luggage: 1,
          airportCollection: false,
          returnAirportCollection: true,
          flightNumber: "BA249",
          terminal: "2",
          returnFlightNumber: "BA460",
          returnTerminal: "5",
          hirerName: "Alex Example",
          hirerPhone: "07700900123",
          paymentStatus: "pending",
          dueOnReturn: 40,
          actualFare: 290,
        },
        {
          id: "stops",
          bookingNumber: "SYN-STOPS",
          status: "allocated",
          pickupTime: "2026-11-16T11:30:00",
          dateTime: "2026-11-16T11:30:00",
          pickupLocation: "12 Park End Street, Oxford OX1 1HH",
          destination: "Didcot Parkway",
          driverId: "alex",
          vehicleId: "car-ret",
          vehicleType: "8_seater",
          passengers: 4,
          luggage: 3,
          hirerName: "Stop Example",
          hirerPhone: "07700900333",
          stops: [
            { type: "pickup", address: "12 Park End Street, Oxford OX1 1HH" },
            { type: "pickup", address: "Oxford Station" },
            { type: "dropoff", address: "Didcot Parkway" },
          ],
          paymentStatus: "pending",
        },
        {
          id: "paid",
          bookingNumber: "SYN-PAID",
          status: "allocated",
          pickupTime: "2026-11-16T09:00:00",
          dateTime: "2026-11-16T09:00:00",
          pickupLocation: "Abingdon",
          destination: "Oxford Station",
          driverId: "sam",
          vehicleId: "car-out",
          vehicleType: "standard",
          passengers: 1,
          luggage: 1,
          hirerName: "Paid Example",
          hirerPhone: "07700900555",
          paymentStatus: "paid",
          actualFare: 92,
          amountReceivedPence: 9200,
          outstandingPence: 0,
        },
        {
          id: "collect",
          bookingNumber: "SYN-DUE",
          status: "allocated",
          pickupTime: "2026-11-16T13:00:00",
          dateTime: "2026-11-16T13:00:00",
          pickupLocation: "Didcot",
          destination: "Heathrow Terminal 5",
          driverId: "alex",
          vehicleId: "car-ret",
          vehicleType: "standard",
          passengers: 2,
          luggage: 2,
          hirerName: "Due Example",
          hirerPhone: "07700900666",
          paymentStatus: "pending",
          dueOnOutbound: 45,
          actualFare: 180,
          outstandingPence: 18000,
        },
        {
          id: "done",
          bookingNumber: "SYN-DONE",
          status: "completed",
          pickupTime: "2026-11-14T12:00:00",
          dateTime: "2026-11-14T12:00:00",
          pickupLocation: "Witney",
          destination: "Oxford",
          driverId: "sam",
          vehicleId: "car-out",
          vehicleType: "standard",
          passengers: 1,
          luggage: 0,
          hirerName: "Done Example",
          hirerPhone: "07700900777",
          paymentStatus: "paid",
        },
      ],
    };
  }

  root.SpiresDriverHub = {
    textOf: textOf,
    toDate: toDate,
    isCancelled: isCancelled,
    isCompleted: isCompleted,
    legCompleted: legCompleted,
    readableStatus: readableStatus,
    canMarkCompleted: canMarkCompleted,
    completionTiming: completionTiming,
    completionUpdate: completionUpdate,
    reopenUpdate: reopenUpdate,
    applyStatusUpdate: applyStatusUpdate,
    hasReturn: hasReturn,
    expandJobs: expandJobs,
    selectJobs: selectJobs,
    dispatchEligible: dispatchEligible,
    timingActionsOpen: timingActionsOpen,
    nextJourney: nextJourney,
    nextTitle: nextTitle,
    presentJob: presentJob,
    groupJobs: groupJobs,
    collectInstruction: collectInstruction,
    allocationPatch: allocationPatch,
    assignmentOverlap: assignmentOverlap,
    paymentSummary: paymentSummary,
    flightForLeg: flightForLeg,
    previewBundle: previewBundle,
    category: category,
    vehicleBadge: vehicleBadge,
    collectionDisplay: collectionDisplay,
    dateLabel: dateLabel,
    clockLabel: clockLabel,
    journeyDay: journeyDay,
    missingOperational: missingOperational,
    flightMonitoredLeg: flightMonitoredLeg,
    cardPayment: cardPayment,
    operationalNotes: operationalNotes,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
