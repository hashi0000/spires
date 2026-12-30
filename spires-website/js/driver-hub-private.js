/* Individual driver sessions use callables only: no browser read of all bookings. */
(function (root) {
  let timer, api, sessionAuth, rows = [], version = null, view = "today", selected = null, busy = false, active = false;
  const hiddenState = new Map();
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = pence => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(pence || 0) / 100);
  const date = value => value ? new Date(value).toLocaleString("en-GB", { timeZone: "Europe/London" }) : "Not recorded";
  const field = (booking, leg, name) => booking[leg === "return" ? "return" + name[0].toUpperCase() + name.slice(1) : name];
  const dateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "").trim()) ? String(value).trim() : "";
  const legTime = (booking, leg) => {
    const timed = field(booking, leg, "pickupTime") || field(booking, leg, "dateTime");
    if (timed && !dateOnly(timed)) return timed;
    return dateOnly(leg === "return" ? (booking.returnArrivalDate || booking.returnDate) : (booking.arrivalDate || timed)) || "";
  };
  const londonDay = value => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
  const eventNow = () => {
    const value = new Date();
    value.setMinutes(value.getMinutes() - value.getTimezoneOffset());
    return value.toISOString().slice(0, 16);
  };
  const eventInput = () => '<label>Actual event time (your device local time)<input id="driver-event-time" type="datetime-local" value="' + eventNow() + '" required></label><p>For a call or message, enter when the customer contacted you, not when you record it.</p><label>Correction or excluded delay reason<input id="driver-reason" maxlength="300"></label>';

  function status(booking, leg) { return booking[leg + "Status"] || booking.status; }

  function paymentSummary(booking, leg) {
    return booking[leg + "PaymentSummary"] || {
      kind: booking[leg + "CollectUnknown"] ? "office" : "collect",
      title: booking[leg + "CollectUnknown"] ? "Check with the office" : ("Amount to collect on this leg: " + money(booking[leg + "AmountToCollectPence"])),
      detail: "",
      amountToCollectPence: booking[leg + "AmountToCollectPence"],
      paymentMethod: booking.paymentMethod || "",
    };
  }

  function paymentSummaryMarkup(booking, leg) {
    const summary = paymentSummary(booking, leg);
    return '<section class="detail-block payment-summary" aria-live="polite">' +
      "<h3>Payment on this leg</h3>" +
      "<p><strong>" + esc(summary.title) + "</strong></p>" +
      (summary.detail ? "<p>" + esc(summary.detail) + "</p>" : "") +
      "</section>";
  }

  let statements = [], ownJobs = [];
  function render() {
    const today = londonDay(Date.now());
    const tomorrow = londonDay(Date.now() + 86400000);
    const jobs = rows.flatMap(booking => (booking.assignedLegs || []).map(leg => ({ booking, leg })));
    if (view === "settlements") {
      const recorded = value => value == null ? "Not recorded" : money(value);
      document.getElementById("job-list").innerHTML = statements.length
        ? statements.map(row => '<article class="job-card"><strong>' + esc(row.reference || row.month) + '</strong><p>' + esc(row.month) + ' · ' + esc(row.status) + '</p><p>Agreed earnings ' + recorded(row.earningsPence) + ' · Collected ' + recorded(row.cashCollectedPence) + '</p><p>Amount payable ' + recorded(row.duePence) + ' · Paid ' + money(row.paidPence) + '</p><p>' + (row.selfBilled ? "Self-billed settlement statement." : "Settlement statement. This is not a tax invoice or payslip.") + (row.invoiceUrl ? ' <a href="' + esc(row.invoiceUrl) + '" target="_blank" rel="noopener noreferrer">Invoice</a>' : "") + '</p></article>').join("")
        : "";
      const jobCards = ownJobs.map(row => '<article class="job-card"><strong>' + esc(row.bookingNumber) + '</strong><p>' + esc(row.date) + ' · ' + esc(row.description) + '</p><p>' + (row.pending ? "Earnings pending review" : ("Agreed earnings " + money(row.earningsPence) + " · Collected " + money(row.collectedPence) + " · Outstanding " + money(row.owedToStaffPence))) + '</p></article>').join("");
      document.getElementById("job-list").innerHTML += jobCards;
      document.getElementById("app-empty").hidden = statements.length + ownJobs.length > 0;
      document.getElementById("app-empty").textContent = "No approved settlements yet.";
      return;
    }
    const filtered = jobs.filter(({ booking, leg }) => {
      const state = status(booking, leg);
      if (view === "completed") return state === "completed";
      if (["completed", "cancelled"].includes(state)) return false;
      if (["pending", "awaiting_customer_confirmation", "awaiting_deposit", "customer_accepted", "disputed"].includes(String(booking.status || "")) || ["pending", "awaiting_customer_confirmation"].includes(state)) return false;
      const at = legTime(booking, leg);
      if (!at) return view === "upcoming";
      const day = dateOnly(at) || londonDay(at);
      return view === "today" ? day === today : view === "tomorrow" ? day === tomorrow : day >= today;
    }).sort((a, b) => new Date(legTime(a.booking, a.leg) || 0) - new Date(legTime(b.booking, b.leg) || 0));
    document.getElementById("job-list").innerHTML = filtered.map(({ booking, leg }) => jobCard(booking, leg)).join("");
    document.querySelectorAll("[data-driver-booking]").forEach(button => button.onclick = () => detail(rows.find(row => row.id === button.dataset.driverBooking), button.dataset.driverLeg));
    document.querySelectorAll("[data-hub-action]").forEach(button => button.onclick = (event) => {
      event.stopPropagation();
      const booking = rows.find(row => row.id === button.dataset.driverBooking);
      if (!booking) return;
      selected = { booking, leg: button.dataset.driverLeg };
      act(button.dataset.hubAction, button);
    });
    document.getElementById("app-empty").hidden = filtered.length > 0;
    document.getElementById("app-empty").textContent = "No assigned trips in this view.";
  }

  function refreshTimingPreview() {
    const el = document.getElementById("driver-timing-preview");
    if (!selected || !el) return;
    const result = proposal(selected.booking, selected.leg);
    el.textContent = result.preview; el.classList.toggle("warning", result.warning === true);
  }

  async function refresh() {
    if (busy) return;
    refreshTimingPreview();
    try {
      const result = (await api.httpsCallable("listDriverTrips")({ version })).data;
      if (result.unchanged) return;
      version = result.version;
      rows = result.bookings;
      const identity = document.getElementById("hub-identity");
      const driverName = result.drivers && result.drivers[0] && result.drivers[0].name;
      if (identity) identity.textContent = "Individual driver · " + (driverName || "assigned trips");
      render();
      const warning = document.getElementById("app-error");
      warning.hidden = !result.truncated;
      warning.textContent = result.truncated ? "Some older trips are not loaded. Contact the office if a trip is missing." : "";
    } catch (err) {
      const warning = document.getElementById("app-error");
      warning.hidden = false;
      warning.textContent = err.message || "Could not refresh trips.";
      if (/permission-denied|unauthenticated/.test(err.code || "")) { stop(); await sessionAuth.signOut(); }
    }
  }

  function proposal(booking, leg) {
    if (booking.timedHire) return root.SpiresCollection.proposeTimedHireCharge({ ...booking.timedHire,
      driverArrivedAt: booking[leg + "DriverReadyAt"], completedAt: booking[leg + "CompletedAt"], excludedMinutes: booking[leg + "ExcludedMinutes"], now: Date.now() });
    return root.SpiresCollection.proposeWaitingCharge({ waitingPolicyVersion: booking.waitingPolicyVersion,
      collectionArrangement: field(booking, leg, "collectionArrangement"), collectionLocationKind: field(booking, leg, "collectionLocationKind"),
      landingStatus: field(booking, leg, "landingStatus"), verifiedLandingAt: field(booking, leg, "verifiedLandingAt"),
      bookedCollectionAt: legTime(booking, leg), driverReadyAt: booking[leg + "DriverReadyAt"], passengerReadyAt: booking[leg + "PassengerReadyAt"] });
  }

  function completionTiming(booking, leg, reason) {
    const when = legTime(booking, leg);
    if (dateOnly(when)) {
      const today = londonDay(Date.now());
      if (when > today) return { ok: false, error: "This journey is scheduled for a future date and cannot be marked completed." };
      return { ok: true, early: false };
    }
    const instant = when ? new Date(when) : null;
    if (!instant || Number.isNaN(instant.getTime())) return { ok: false, error: "A journey date is required before this journey can be marked completed." };
    const parts = function (now) {
      const bits = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
      const read = function (type) { return (bits.find(function (part) { return part.type === type; }) || {}).value || ""; };
      return { ymd: read("year") + "-" + read("month") + "-" + read("day"), minutes: Number(read("hour")) * 60 + Number(read("minute")) };
    };
    const now = parts(new Date());
    const pickup = parts(instant);
    if (pickup.ymd > now.ymd) return { ok: false, error: "This journey is scheduled for a future date and cannot be marked completed." };
    if (pickup.ymd === now.ymd && pickup.minutes > now.minutes && String(reason || "").trim().length < 3) {
      return { ok: false, early: true, error: "The pickup time has not arrived. Record a reason before completing this journey." };
    }
    return { ok: true, early: pickup.ymd === now.ymd && pickup.minutes > now.minutes };
  }

  function closeoutForm(booking, leg) {
    const summary = paymentSummary(booking, leg);
    const suggested = summary.amountToCollectPence != null ? (summary.amountToCollectPence / 100).toFixed(2) : "";
    const method = String(summary.paymentMethod || "").toLowerCase();
    const methodOptions = ["cash", "card", "bank transfer"].map(value => {
      const label = value === "card" ? "Card / Shift4" : value === "bank transfer" ? "Bank transfer" : "Cash";
      const selected = method === value || (value === "card" && method.indexOf("card") !== -1) ? " selected" : "";
      return '<option value="' + value + '"' + selected + ">" + label + "</option>";
    }).join("");
    const defaultOutcome = summary.kind === "account" || summary.kind === "paid"
      ? "not_required"
      : summary.kind === "office"
        ? "still_due"
        : "collected";
    const timing = completionTiming(booking, leg, "");
    if (!timing.ok && !timing.early) {
      return '<section class="detail-block" id="driver-closeout"><h3>Mark job completed</h3><p class="warning">' + esc(timing.error) + "</p></section>";
    }
    return '<section class="detail-block" id="driver-closeout">' +
      "<h3>Mark job completed</h3>" +
      (timing.early ? '<p class="warning">The pickup time has not arrived. Record a reason before completing this journey.</p><label>Authorised reason<input id="driver-completion-reason" maxlength="300"></label>' : "") +
      "<fieldset><legend>Payment outcome</legend>" +
      '<label><input type="radio" name="driver-outcome" value="collected"' + (defaultOutcome === "collected" ? " checked" : "") + '> Collected</label>' +
      '<label><input type="radio" name="driver-outcome" value="partly_collected"> Partly collected</label>' +
      '<label><input type="radio" name="driver-outcome" value="still_due"' + (defaultOutcome === "still_due" ? " checked" : "") + "> Still due</label>" +
      '<label><input type="radio" name="driver-outcome" value="not_required"' + (defaultOutcome === "not_required" ? " checked" : "") + "> No collection required</label>" +
      "</fieldset>" +
      '<div id="driver-collect-fields">' +
      '<label>Amount collected (£)<input id="driver-payment" type="number" min="0.01" step="0.01" value="' + esc(suggested) + '"></label>' +
      "<label>Method<select id=\"driver-method\">" + methodOptions + "</select></label>" +
      "</div>" +
      '<button type="button" class="btn btn-primary" data-action="complete_closeout">Journey completed</button>' +
      "<p>Journey completion and payment stay separate. You can complete with a balance still due. Ask the office to correct an accidental save.</p>" +
      "</section>";
  }

  function syncCollectFields() {
    const outcome = document.querySelector('input[name="driver-outcome"]:checked');
    const fields = document.getElementById("driver-collect-fields");
    if (!fields || !outcome) return;
    fields.hidden = !["collected", "partly_collected"].includes(outcome.value);
  }

  function hubApi() { return root.SpiresDriverHub || {}; }

  function vehicleOf(booking) {
    const badge = hubApi().vehicleBadge;
    return badge ? badge(booking) : { code: "standard", label: booking.vehicleType || "Vehicle" };
  }

  function whenOf(booking, leg) {
    const display = hubApi().collectionDisplay;
    if (display) return display(booking, leg);
    return { date: date(legTime(booking, leg)), time: date(legTime(booking, leg)), note: "" };
  }

  function paymentLinesMarkup(booking, leg) {
    const summary = paymentSummary(booking, leg);
    const lines = summary.lines || [];
    if (!lines.length) return "<p><strong>" + esc(summary.title) + "</strong></p>";
    return '<div class="pay-block">' + lines.map(line => '<p class="pay-line' + (line.prominent ? " pay-prominent" : "") + '"><span>' + esc(line.label) + "</span> " + esc(line.value) + "</p>").join("") + "</div>";
  }

  function recordedLine(label, at) {
    return '<p class="action-done">' + esc(label) + " recorded · " + esc(date(at)) + "</p>";
  }

  function actionButton(action, label, at, onCard, booking, leg) {
    if (at) return recordedLine(label, at);
    const id = esc(booking.id);
    const attr = onCard
      ? ' type="button" class="btn" data-hub-action="' + action + '" data-driver-booking="' + id + '" data-driver-leg="' + leg + '"'
      : ' type="button" class="btn" data-action="' + action + '"';
    return "<button" + attr + ">" + esc(label) + "</button>";
  }

  function timingOpen(booking, leg) {
    const hub = hubApi();
    if (hub && hub.timingActionsOpen) {
      return hub.timingActionsOpen({ booking: booking, leg: leg, pickup: legTime(booking, leg) ? new Date(legTime(booking, leg)) : null }, new Date());
    }
    const when = legTime(booking, leg);
    const day = dateOnly(when) || (when ? londonDay(when) : "");
    return Boolean(day && day <= londonDay(Date.now()));
  }

  function timingButtons(booking, leg, onCard) {
    if (status(booking, leg) === "completed" || status(booking, leg) === "cancelled") return "";
    if (!timingOpen(booking, leg)) {
      return '<p class="meta">Collection actions open on the journey day, or within six hours of pickup.</p>';
    }
    return '<div class="actions">' +
      actionButton("driver_ready", "Driver ready", booking[leg + "DriverReadyAt"], onCard, booking, leg) +
      actionButton("passenger_ready", "Passenger ready", booking[leg + "PassengerReadyAt"], onCard, booking, leg) +
      actionButton("onboard", "Passenger onboard", booking[leg + "PassengerOnboardAt"], onCard, booking, leg) +
      actionButton("departed", "Waiting ended", booking[leg + "DepartedAt"], onCard, booking, leg) +
      "</div>";
  }

  function jobCard(booking, leg) {
    const vehicle = vehicleOf(booking);
    const when = whenOf(booking, leg);
    const legStatus = status(booking, leg);
    const readable = hubApi().readableStatus ? hubApi().readableStatus(legStatus) : legStatus;
    const legName = leg === "return" ? "Return" : "Outbound";
    const started = booking[leg + "JobStartedAt"] || legStatus === "in_progress";
    return '<article class="job-card vehicle-edge-' + esc(vehicle.code) + '">' +
      '<button type="button" class="job-main" data-driver-booking="' + esc(booking.id) + '" data-driver-leg="' + leg + '">' +
      '<p class="job-date">' + esc(when.date) + "</p>" +
      '<p class="leg-label">' + legName + "</p>" +
      '<p class="job-time"><strong>' + esc(when.time) + "</strong></p>" +
      (when.note ? '<p class="time-note">' + esc(when.note) + "</p>" : "") +
      (function () {
        const flight = hubApi().flightForLeg ? hubApi().flightForLeg(booking, leg) : null;
        if (!flight) return "";
        const lookup = flight.flightRecorded ? "https://www.flightradar24.com/data/flights/" + encodeURIComponent(String(flight.flight).replace(/\s+/g, "").toLowerCase()) : "";
        return '<section class="flight-panel"><p class="flight-number">' + esc(flight.flight) + "</p><p>" + esc(flight.terminalRecorded ? "Terminal " + flight.terminal : "Terminal not recorded") + "</p><p>" + esc(flight.landingLabel || "") + "</p><p>" + esc(flight.arrangement || "") + "</p>" +
          (flight.verified ? "<p>Verified landing recorded.</p>" : "<p>Actual landing is not verified.</p>") +
          (lookup ? '<a class="btn" href="' + lookup + '" target="_blank" rel="noreferrer">Track flight</a>' : "") + "</section>";
      })() +
      '<p class="place place-pickup"><span>Pickup</span><span class="place-address">' + esc(field(booking, leg, "pickupLocation") || "Pickup not recorded") + "</span></p>" +
      '<p class="place place-dropoff"><span>Drop-off</span><span class="place-address">' + esc(field(booking, leg, "destination") || "Drop-off not recorded") + "</span></p>" +
      '<div class="badge-row"><span class="vehicle-badge vehicle-' + esc(vehicle.code) + '">' + esc(vehicle.label) + '</span><span class="status-badge status-' + esc(String(legStatus || "confirmed")) + '">' + esc(readable) + "</span></div>" +
      paymentLinesMarkup(booking, leg) +
      '<p class="job-open">Open job</p></button>' +
      timingButtons(booking, leg, true) +
      (legStatus === "completed" || legStatus === "cancelled" ? "" : '<div class="actions">' +
        (started ? recordedLine("Journey started", booking[leg + "JobStartedAt"]) : '<button type="button" class="btn btn-primary" data-hub-action="job_started" data-driver-booking="' + esc(booking.id) + '" data-driver-leg="' + leg + '">Journey started</button>') +
        "</div>") +
      "</article>";
  }

  function timingMarks(booking, leg) {
    return [
      ["DriverReadyAt", "Driver ready"],
      ["PassengerReadyAt", "Passenger ready"],
      ["PassengerOnboardAt", "Passenger onboard"],
      ["DepartedAt", "Waiting ended"],
    ].map(function (row) {
      return "<p>" + row[1] + ": " + esc(date(booking[leg + row[0]])) + "</p>";
    }).join("");
  }

  function detail(booking, leg) {
    if (!booking) return;
    selected = { booking, leg };
    const pane = document.getElementById("sheet-card");
    const airport = field(booking, leg, "airportCollection");
    const fixed = field(booking, leg, "collectionArrangement") === "fixed_time" || field(booking, leg, "collectionLocationKind") === "hotel";
    const timed = airport || booking.timedHire;
    const proposed = timed ? proposal(booking, leg) : null;
    const summary = paymentSummary(booking, leg);
    const due = summary.amountToCollectPence != null
      ? summary.amountToCollectPence
      : Math.max(0, Number(booking.outstandingPence != null ? booking.outstandingPence : (Number(booking.finalFarePence || 0) - Number(booking.receivedPence || booking.amountReceivedPence || 0))));
    const legStatus = status(booking, leg);
    const outcome = booking[leg + "PaymentOutcome"];
    const own = booking.ownEarnings || {};
    const earningsLine = own.pending
      ? "<p>Your earnings for this job are pending review.</p>"
      : "<p>Agreed earnings <strong>" + money(own.earningsPence) + "</strong>. Collected <strong>" + money(own.collectedPence) + "</strong>. Outstanding <strong>" + money(own.owedToStaffPence) + "</strong>.</p>";
    const when = whenOf(booking, leg);
    const vehicle = vehicleOf(booking);
    pane.innerHTML = '<p class="job-date">' + esc(when.date) + '</p><p class="leg-label">' + (leg === "return" ? "Return" : "Outbound") + "</p><h2>" + esc(booking.hirerName) + "</h2><p>" + esc(booking.bookingNumber) + "</p>" +
      '<p class="job-time"><strong>' + esc(when.time) + "</strong></p>" +
      (when.note ? '<p class="time-note">' + esc(when.note) + "</p>" : "") +
      '<p class="place place-pickup"><span>Pickup</span><span class="place-address">' + esc(field(booking, leg, "pickupLocation") || "Pickup not recorded") + "</span></p>" +
      '<p class="place place-dropoff"><span>Drop-off</span><span class="place-address">' + esc(field(booking, leg, "destination") || "Drop-off not recorded") + "</span></p>" +
      '<div class="badge-row"><span class="vehicle-badge vehicle-' + esc(vehicle.code) + '">' + esc(vehicle.label) + '</span><span class="status-badge status-' + esc(String(legStatus || "confirmed")) + '">' + esc(hubApi().readableStatus ? hubApi().readableStatus(legStatus) : legStatus) + "</span></div>" +
      (legStatus !== "cancelled" ? timingMarks(booking, leg) + timingButtons(booking, leg, false) : "") +
      earningsLine +
      "<p>" + esc(field(booking, leg, "assistanceNote")) + "</p>" +
      paymentLinesMarkup(booking, leg) +
      (outcome ? "<p>Payment outcome recorded: <strong>" + esc(String(outcome).replace(/_/g, " ")) + "</strong></p>" : "") +
      (proposed ? '<p id="driver-timing-preview"' + (proposed.warning ? ' class="warning"' : "") + ">" + esc(proposed.preview) + "</p>" : "") +
      (legStatus === "completed" ? "" : eventInput()) +
      (airport && !fixed && legStatus !== "completed" ? '<label>Landing verification source<input id="driver-landing-source" placeholder="For example Flightradar24 actual landing" maxlength="160"></label><button class="btn" data-action="landing">Has the flight landed? Confirm actual time</button>' : "") +
      '<div class="actions">' +
      (booking[leg + "JobStartedAt"] || legStatus === "in_progress"
        ? recordedLine("Journey started", booking[leg + "JobStartedAt"])
        : (legStatus !== "completed" && legStatus !== "cancelled" ? '<button type="button" class="btn btn-primary" data-action="job_started">Journey started</button>' : "")) +
      "</div>" +
      (timed && legStatus !== "completed" ? '<label>Excluded delay minutes<input id="driver-excluded" type="number" min="0" step="1" value="0"></label><button class="btn" data-action="finalise">Review and save additional time charge</button>' : "") +
      (legStatus !== "completed" ? closeoutForm(booking, leg) : "") +
      (legStatus === "completed" && due > 0 && summary.kind === "collect"
        ? '<h3>Record payment received</h3><label>Amount received (£)<input id="driver-payment" type="number" min="0.01" step="0.01" value="' + (due / 100).toFixed(2) + '"></label><label>Method<select id="driver-method"><option value="cash">Cash</option><option value="card">Card / Shift4</option><option value="bank transfer">Bank transfer</option></select></label><button class="btn" data-action="payment">Record this payment</button><p>Only record money actually received. This does not charge a card.</p>'
        : "") +
      '<p id="driver-error" role="alert"></p><div id="driver-whatsapp"></div><button class="btn" id="driver-close">Close</button>';
    document.getElementById("sheet").hidden = false;
    document.getElementById("driver-close").onclick = () => { document.getElementById("sheet").hidden = true; selected = null; };
    pane.querySelectorAll("[data-action]").forEach(button => button.onclick = () => act(button.dataset.action, button));
    pane.querySelectorAll('input[name="driver-outcome"]').forEach(input => input.onchange = syncCollectFields);
    syncCollectFields();
    const wa = document.getElementById("driver-whatsapp");
    let phone = String(booking.hirerPhone || "").replace(/\D/g, "");
    if (phone.startsWith("0")) phone = "44" + phone.slice(1);
    const messages = [];
    if (booking[leg + "JobStartedAt"] || legStatus === "in_progress") {
      messages.push("Spires Taxis update: your driver has started the journey for booking " + (booking.bookingNumber || "") + " (" + leg + "). Pickup: " + (field(booking, leg, "pickupLocation") || "") + ".");
    }
    if (airport && !fixed && field(booking, leg, "verifiedLandingAt") && proposed?.includedUntil) {
      const waitingPolicy = root.SpiresCollection && root.SpiresCollection.policyFor
        ? root.SpiresCollection.policyFor({
            waitingPolicyVersion: booking.waitingPolicyVersion,
            collectionArrangement: leg === "return" ? booking.returnCollectionArrangement : booking.collectionArrangement,
            collectionLocationKind: leg === "return" ? booking.returnCollectionLocationKind : booking.collectionLocationKind,
          })
        : { chargePounds: 5, blockMinutes: 15 };
      messages.push("Welcome to Heathrow. Your flight is recorded as landing at " + date(field(booking, leg, "verifiedLandingAt")) + ". Your included waiting ends at " + date(proposed.includedUntil) + ". Additional waiting costs £" + waitingPolicy.chargePounds + " per started " + waitingPolicy.blockMinutes + " minutes. Call or message when your whole group has collected its luggage and is ready at the agreed collection point. Your waiting timer stops when you notify us you are ready.");
    }
    if (messages.length) {
      wa.innerHTML = messages.map(function (message, index) {
        const label = index === 0 && (booking[leg + "JobStartedAt"] || legStatus === "in_progress") ? "Job Started WhatsApp preview" : "WhatsApp message preview";
        return '<p class="message-preview"><strong>' + label + "</strong><br>" + esc(message) + "</p><p>Opening WhatsApp does not send the message.</p>" +
          (phone
            ? '<a class="btn btn-primary" target="_blank" rel="noopener noreferrer" href="https://wa.me/' + phone + "?text=" + encodeURIComponent(message) + '">Open WhatsApp</a>'
            : "<p>Add a customer phone number before opening WhatsApp.</p>");
      }).join("");
    }
  }

  function reportAction(message, ok) {
    const status = document.getElementById("app-status");
    if (status) {
      status.hidden = !message;
      status.textContent = message || "";
      status.className = ok ? "ok" : "error";
    }
    const error = document.getElementById("driver-error");
    if (error && !ok) error.textContent = message || "";
    if (error && ok) error.textContent = "";
  }

  function actionSavedText(action) {
    const labels = {
      driver_ready: "Driver ready recorded.",
      passenger_ready: "Passenger ready recorded.",
      onboard: "Passenger onboard recorded.",
      departed: "Waiting ended recorded.",
      job_started: "Journey started recorded. The office record is updated. No customer message has been sent.",
      complete_closeout: "Journey completed recorded.",
      landing: "Landing time recorded.",
      finalise: "Additional time charge saved.",
      payment: "Payment recorded.",
    };
    return labels[action] || "Saved.";
  }

  async function act(action, sourceButton) {
    if (busy || !selected) {
      reportAction("That action could not start. Open the job and try again.", false);
      return;
    }
    const { booking, leg } = selected;
    const event = document.getElementById("driver-event-time")?.value;
    const outcomeEl = document.querySelector('input[name="driver-outcome"]:checked');
    const paymentOutcome = outcomeEl ? outcomeEl.value : "";
    let at = new Date().toISOString();
    if (event) {
      const parsed = new Date(event);
      if (Number.isNaN(parsed.getTime())) {
        reportAction("Enter a valid time. Nothing was saved.", false);
        return;
      }
      at = parsed.toISOString();
    }
    const payload = {
      bookingId: booking.id,
      leg,
      expectedRevision: Number(booking.revision || 0),
      requestId: (root.crypto || crypto).randomUUID(),
      action,
      at,
      source: document.getElementById("driver-landing-source")?.value,
      reason: document.getElementById("driver-reason")?.value || "",
      excludedMinutes: Number(document.getElementById("driver-excluded")?.value || 0),
      amountPence: Math.round(Number(document.getElementById("driver-payment")?.value || 0) * 100),
      method: document.getElementById("driver-method")?.value || "",
      paymentOutcome,
      completionOverrideReason: document.getElementById("driver-completion-reason")?.value || "",
    };
    if (action === "complete_closeout") {
      const timing = completionTiming(booking, leg, payload.completionOverrideReason);
      if (!timing.ok) {
        reportAction(timing.error, false);
        return;
      }
      if (!paymentOutcome) {
        reportAction("Confirm the payment outcome before completing this job.", false);
        return;
      }
      if (["collected", "partly_collected"].includes(paymentOutcome) && !(payload.amountPence > 0)) {
        reportAction("Enter the amount collected.", false);
        return;
      }
      const confirmText = paymentOutcome === "collected" || paymentOutcome === "partly_collected"
        ? "Mark this journey completed and record " + money(payload.amountPence) + " as collected?"
        : "Mark this journey completed with payment outcome: " + paymentOutcome.replace(/_/g, " ") + "?";
      if (!confirm(confirmText)) {
        reportAction("Not saved. The journey is unchanged.", false);
        return;
      }
    } else if (["job_started", "complete", "finalise", "payment"].includes(action) && !confirm(action === "payment" ? "Confirm this money has actually been received?" : action === "finalise" ? "Save the calculated additional time charge? This is separate from payment." : action === "job_started" ? "Mark this journey as started? Nothing is sent to the customer automatically." : "Confirm the actual finish time? This will not send a booking update email.")) {
      reportAction("Not saved. The journey is unchanged.", false);
      return;
    }
    busy = true;
    const previousLabel = sourceButton ? sourceButton.textContent : "";
    document.querySelectorAll("[data-hub-action], #sheet-card [data-action]").forEach(button => {
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
    });
    if (sourceButton) sourceButton.textContent = "Saving…";
    try {
      const result = (await api.httpsCallable("driverTripAction")(payload)).data;
      if (!result || !result.booking) throw new Error("The journey was not saved.");
      rows = rows.map(row => row.id === booking.id ? result.booking : row);
      reportAction(actionSavedText(action), true);
      try { detail(result.booking, leg); } catch (drawError) { reportAction("Saved. Reopen the job if the screen did not refresh.", true); }
      render();
    } catch (err) {
      reportAction(err && err.message ? err.message : "Could not save. The journey is unchanged.", false);
      document.querySelectorAll("[data-hub-action], #sheet-card [data-action]").forEach(button => {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      });
      if (sourceButton) sourceButton.textContent = previousLabel;
    } finally { busy = false; }
  }

  async function loadSettlements() {
    try {
      const result = (await api.httpsCallable("driverOwnSettlements")({})).data;
      statements = result.settlements || [];
      try {
        ownJobs = ((await api.httpsCallable("driverOwnEarnings")({})).data || {}).jobs || [];
      } catch (earnError) {
        ownJobs = [];
      }
      render();
    } catch (err) {
      statements = [];
      const warning = document.getElementById("app-error");
      warning.hidden = false;
      warning.textContent = err.message || "Approved settlements are not available yet.";
      render();
    }
  }

  function stop() { clearInterval(timer); active = false; rows = []; version = null; selected = null; statements = []; ownJobs = []; for (const [id, value] of hiddenState) { const el = document.getElementById(id); if (el) el.hidden = value; } hiddenState.clear(); const sheet = document.getElementById("sheet"); if (sheet) sheet.hidden = true; document.getElementById("sheet-card")?.replaceChildren(); document.getElementById("job-list")?.replaceChildren(); }
  function start(auth, functions) {
    stop(); sessionAuth = auth; api = functions; active = true;
    ["add-job", "driver-filter", "next-job", "push-allow", "push-note", "app-loading"].forEach(id => { const el = document.getElementById(id); if (el) { hiddenState.set(id, el.hidden); el.hidden = true; } });
    document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", event => {
      if (!active || !sessionAuth.currentUser) return;
      event.stopImmediatePropagation(); view = button.dataset.view;
      document.querySelectorAll("[data-view]").forEach(item => { item.classList.toggle("is-active", item === button); item.setAttribute("aria-current", item === button ? "page" : "false"); });
      if (view === "settlements") loadSettlements();
      else render();
    }, true));
    refresh(); timer = setInterval(refresh, 30000);
  }
  root.SpiresPrivateDriver = { start, stop };
})(window);
