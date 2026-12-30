(function () {
  const localPage = location.hostname === "127.0.0.1" || location.hostname === "localhost";
  const preview = localPage && new URLSearchParams(location.search).get("preview") === "1";
  const Hub = function () { return window.SpiresDriverHub; };
  const firebaseConfig = localPage
    ? {
        apiKey: "demo-key",
        authDomain: "localhost",
        projectId: "demo-spires",
        storageBucket: "demo-spires.appspot.com",
        messagingSenderId: "000000000000",
        appId: "1:000000000000:web:local",
      }
    : {
        apiKey: "AIzaSyAJIrqyzPbl72e_4aGyCe2cXX1lX949T-4",
        authDomain: "spires-taxis.firebaseapp.com",
        projectId: "spires-taxis",
        storageBucket: "spires-taxis.firebasestorage.app",
        messagingSenderId: "12158743704",
        appId: "1:12158743704:web:402ace8b3430906bf28ced",
      };
  if (localPage && firebaseConfig.projectId.indexOf("spires-taxis") !== -1) {
    throw new Error("Test mode refused to start because it would use the live Firebase project.");
  }
  const DRAFT_KEY = "spires_office_jobs_draft";
  const VEHICLES = [
    { value: "standard", label: "Standard car" },
    { value: "8_seater", label: "Mercedes Vito" },
    { value: "multiple", label: "Multiple vehicles" },
  ];

  let auth = null;
  let db = null;
  let unlock = null;
  let pushKey = null;
  let savePush = null;
  if (!preview) {
    firebase.initializeApp(firebaseConfig);
    auth = firebase.auth();
    db = firebase.firestore();
    if (localPage) {
      auth.useEmulator("http://127.0.0.1:9099");
      db.useEmulator("127.0.0.1", 8080);
      firebase.app().functions("us-central1").useEmulator("127.0.0.1", 5001);
    }
    unlock = firebase.app().functions("us-central1").httpsCallable("unlockFamilyJobs");
    pushKey = firebase.app().functions("us-central1").httpsCallable("familyPushPublicKey");
    savePush = firebase.app().functions("us-central1").httpsCallable("saveFamilyPushSubscription");
  }

  const accountMenu = document.querySelector(".account-menu");
  document.addEventListener("click", event => {
    if (accountMenu && !event.target.closest(".account-menu summary")) accountMenu.open = false;
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && accountMenu?.open) {
      accountMenu.open = false;
      accountMenu.querySelector("summary").focus();
    }
  });
  const pinScreen = document.getElementById("pin-screen");
  const appScreen = document.getElementById("app-screen");
  const pinForm = document.getElementById("pin-form");
  pinForm.insertAdjacentHTML("afterbegin", '<label for="access-kind">Sign in as</label><select id="access-kind"><option value="office" selected>Family jobs</option><option value="driver">Individual driver</option><option value="owner">Office quotations</option></select><p class="muted" id="signin-help">Enter your shared PIN below.</p><p class="warning" id="signin-driver-warn" hidden>Signing out of an individual driver session may require a new enrolment code from the office.</p><div id="owner-signin" hidden><label>Office email<input id="owner-email" type="email" autocomplete="username"></label><label>Office password<input id="owner-password" type="password" autocomplete="current-password"></label></div>');
  const pinInput = document.getElementById("pin-input");
  function paintSignInHelp() {
    const kind = document.getElementById("access-kind").value;
    const owner = kind === "owner";
    const driver = kind === "driver";
    document.getElementById("owner-signin").hidden = !owner;
    pinInput.required = !owner;
    pinInput.closest("label").hidden = owner;
    const help = document.getElementById("signin-help");
    const lede = document.getElementById("signin-lede");
    const warn = document.getElementById("signin-driver-warn");
    if (help) help.textContent = owner ? "Office: enter the authorised email and password." : driver ? "Driver: enter your personal access code." : "Family: enter the shared PIN.";
    if (lede) lede.textContent = owner ? "Office quotations use the authorised email and password." : driver ? "Individual drivers use a personal access code." : "This phone stays signed in for family jobs.";
    if (warn) warn.hidden = !driver;
    const pinLabel = pinInput.closest("label");
    if (pinLabel && pinLabel.firstChild) pinLabel.firstChild.textContent = driver ? "Personal access code" : "PIN";
  }
  document.getElementById("access-kind").addEventListener("change", paintSignInHelp);
  paintSignInHelp();
  const pinError = document.getElementById("pin-error");
  const pinSubmit = document.getElementById("pin-submit");
  const jobList = document.getElementById("job-list");
  const driverFilterEl = document.getElementById("driver-filter");
  const connectionEl = document.getElementById("connection");
  const nextJobEl = document.getElementById("next-job");
  const emptyEl = document.getElementById("app-empty");
  const errorEl = document.getElementById("app-error");
  const statusEl = document.getElementById("app-status");
  const loadingEl = document.getElementById("app-loading");
  const retryEl = document.getElementById("app-retry");
  const pushNote = document.getElementById("push-note");
  const pushAllow = document.getElementById("push-allow");
  const sheet = document.getElementById("sheet");
  const sheetCard = document.getElementById("sheet-card");

  let bookings = [];
  let drivers = [];
  let vehicles = [];
  let view = "today";
  let driverFilter = sessionStorage.getItem("spires_driver_hub_filter") || "";
  let unsub = null;
  let editingId = null;
  let loaded = false;
  let saving = false;
  let lastUpdate = null;
  let offline = false;
  let nowFn = function () { return new Date(); };
  let sessionEpoch = 0;
  let directoryUnsubs = [];
  let hubRole = "";

  function show(el, on) {
    el.hidden = !on;
  }

  function setError(target, message) {
    target.textContent = message || "";
    show(target, Boolean(message));
  }

  function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === "function") return value.toDate();
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function pickupDate(booking) {
    return toDate(booking.pickupTime || booking.dateTime);
  }

  function money(value) {
    if (value === undefined || value === null || String(value).trim() === "") return null;
    const n = typeof value === "number" ? value : parseFloat(String(value));
    return Number.isFinite(n) ? n : null;
  }

  function formatPounds(n) {
    return "£" + n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function textOf(booking, keys) {
    for (let i = 0; i < keys.length; i += 1) {
      const value = booking[keys[i]];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  }

  function isCancelled(booking) {
    return booking.status === "cancelled" || booking.customerStatus === "cancelled";
  }

  function isCompleted(booking) {
    return [booking.status, booking.adminStatus, booking.customerStatus].some(function (value) {
      return value === "completed";
    });
  }

  function hasReturn(booking) {
    if (booking.bookingType === "return" || booking.returnTrip === true) return true;
    if (booking.openReturn === true) return true;
    if (textOf(booking, ["returnPickupLocation"]) && textOf(booking, ["returnDestination"])) return true;
    return Boolean(booking.returnPickupTime || booking.returnDateTime || booking.returnDate || booking.returnArrivalDate);
  }

  function returnPickupDate(booking) {
    if (Hub() && Hub().journeyDay) {
      const day = Hub().journeyDay(booking, "return");
      const timed = booking.returnPickupTime || booking.returnDateTime;
      if (timed && !/^\d{4}-\d{2}-\d{2}$/.test(String(timed))) return toDate(timed);
      return day ? new Date(day + "T12:00:00.000Z") : null;
    }
    return toDate(booking.returnPickupTime || booking.returnDateTime || booking.returnDate);
  }

  function chargeFor(booking, leg) {
    if (String(booking.paymentStatus || "").toLowerCase() === "paid") {
      return { text: "Paid", kind: "paid" };
    }
    const due = money(leg === "return" ? booking.dueOnReturn : booking.dueOnOutbound);
    if (due != null) return { text: "Charge " + formatPounds(due), kind: "due" };
    if (leg === "return") return { text: "Charge as booked", kind: "tbc" };
    const fare = money(booking.actualFare);
    if (fare == null) return { text: "Fare TBC", kind: "tbc" };
    const deposit = money(booking.depositAmount) || 0;
    const remaining = String(booking.depositStatus || "") === "paid" ? Math.max(0, fare - deposit) : fare;
    return { text: "Charge " + formatPounds(remaining), kind: "due" };
  }

  function expandJobs(booking) {
    const from = textOf(booking, ["pickupLocation", "pickup"]);
    const to = textOf(booking, ["destination"]);
    const jobs = [
      {
        booking: booking,
        leg: "outbound",
        pickup: pickupDate(booking),
        pickupLocation: from,
        destination: to,
      },
    ];
    if (!hasReturn(booking)) return jobs;
    jobs.push({
      booking: booking,
      leg: "return",
      pickup: returnPickupDate(booking),
      pickupLocation: textOf(booking, ["returnPickupLocation"]) || to,
      destination: textOf(booking, ["returnDestination"]) || from,
    });
    return jobs;
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }

  function inViewPickup(pickup, now) {
    if (!pickup) return view === "upcoming";
    const today = startOfDay(now);
    const tomorrow = addDays(today, 1);
    if (view === "today") return pickup >= today && pickup < tomorrow;
    if (view === "tomorrow") return pickup >= tomorrow && pickup < addDays(tomorrow, 1);
    if (view === "completed") return true;
    return pickup >= now;
  }

  function statusLabel(booking) {
    if (booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted" && booking.status !== "cancelled" && booking.status !== "completed") {
      return "Executive request";
    }
    const status = String(booking.status || "confirmed");
    if (status === "completed") return "Completed";
    if (status === "pending") return "Pending";
    if (status === "allocated") return "Allocated";
    if (status === "confirmed") return "Confirmed";
    if (status === "awaiting_customer_confirmation") return "Awaiting confirmation";
    if (status === "quote_rejected") return "Quote declined";
    return status.charAt(0).toUpperCase() + status.slice(1);
  }

  function partyLine(booking) {
    const parts = [];
    const people = Number(booking.passengers);
    if (people) parts.push(people === 1 ? "1 passenger" : people + " passengers");
    const bags = booking.luggage != null && booking.luggage !== "" ? booking.luggage : booking.luggagePieces;
    const bagCount = Number(bags);
    if (bags != null && bags !== "" && !Number.isNaN(bagCount)) {
      parts.push(bagCount === 1 ? "1 bag" : bagCount + " bags");
    }
    return parts.join(" · ");
  }

  function notesLine(booking) {
    const notes = [];
    if (textOf(booking, ["flightNumber"])) notes.push("Flight " + textOf(booking, ["flightNumber"]));
    if (textOf(booking, ["terminal"])) notes.push("Terminal " + textOf(booking, ["terminal"]));
    if (textOf(booking, ["specialRequirements"])) notes.push(textOf(booking, ["specialRequirements"]));
    if (textOf(booking, ["notes"])) notes.push(textOf(booking, ["notes"]));
    return notes.join(" · ");
  }

  function placePoint(place, address) {
    if (!place || typeof place !== "object") return "";
    const label = String(place.label || "").trim().toLowerCase();
    if (!label || label !== String(address || "").trim().toLowerCase()) return "";
    const lat = Number(place.latitude);
    const lng = Number(place.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
    return lat + "," + lng;
  }

  function mapsHref(address, place) {
    const point = placePoint(place, address);
    const target = point || String(address || "").trim();
    if (!target) return "";
    return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(target);
  }

  function vehicleLabel(type) {
    if (type === "executive") return "Executive Car";
    const match = VEHICLES.find((row) => row.value === type || (type === "8-seater" && row.value === "8_seater"));
    return match ? match.label : "Standard car";
  }

  function formatWhen(pickup) {
    if (!pickup) return "Time TBC";
    return pickup.toLocaleString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function digits(phone) {
    return String(phone || "").replace(/\D/g, "");
  }

  function telHref(phone) {
    const value = String(phone || "").replace(/[^\d+]/g, "");
    return value ? "tel:" + value : "";
  }

  function whatsappHref(phone, message) {
    const raw = digits(phone);
    if (!raw) return "";
    const intl = raw.startsWith("0") ? "44" + raw.slice(1) : raw;
    return "https://wa.me/" + intl + (message ? "?text=" + encodeURIComponent(message) : "");
  }

  function ymd(d) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  }

  function hm(d) {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  }

  function fromDateAndTime(date, time) {
    const london = window.SpiresLondonTime;
    const iso = london && london.londonIso ? london.londonIso(date, time) : "";
    return iso || new Date().toISOString();
  }

  function bookingNumber() {
    return "SP" + String(Date.now()).slice(-6);
  }

  function visibleJobs() {
    const now = new Date();
    return bookings
      .filter((row) => !isCancelled(row))
      .filter((row) => view === "completed" || !isCompleted(row))
      .flatMap(expandJobs)
      .filter((job) => view === "completed" ? Hub().legCompleted(job.booking, job.leg) : !Hub().legCompleted(job.booking, job.leg))
      .filter((job) => inViewPickup(job.pickup, now))
      .sort((a, b) => {
        const diff = (a.pickup ? a.pickup.getTime() : 0) - (b.pickup ? b.pickup.getTime() : 0);
        return view === "completed" ? -diff : diff;
      });
  }

  function nextJob() {
    const now = new Date();
    return bookings
      .filter((row) => !isCancelled(row) && !isCompleted(row))
      .flatMap(expandJobs)
      .filter((job) => job.pickup && job.pickup.getTime() >= now.getTime() - 30 * 60 * 1000)
      .sort((a, b) => a.pickup.getTime() - b.pickup.getTime())[0] || null;
  }

  function stopMarkup(booking, leg) {
    const stops = leg === "return" ? booking.returnStops : booking.stops;
    if (!Array.isArray(stops) || stops.length < 3) return "";
    const text = stops.map(function (stop, index) {
      return (index + 1) + ". " + (stop.type === "dropoff" ? "Drop off" : "Pickup") + ": " + (stop.address || "") + (stop.notes ? " (" + stop.notes + ")" : "");
    }).join("; ");
    return '<p class="job-notes">' + escapeHtml(text) + ". Extra stops. Agree the fare.</p>";
  }

  function openReturnMarkup(booking, job) {
    if (job.leg !== "return" || booking.openReturn !== true) return "";
    if (Hub().flightMonitoredLeg && Hub().flightMonitoredLeg(booking, "return")) return "";
    const set = job.pickup && Hub().collectionDisplay(booking, "return").timeRecorded ? " Pickup time now set." : " Return time to be confirmed.";
    return '<p class="job-notes">Open return.' + set + " For a return pickup in Oxford, please give your driver at least 30 minutes' notice. For pickups outside Oxford, contact us to confirm the notice needed.</p>";
  }

  function lists() {
    return { drivers: drivers, vehicles: vehicles };
  }

  function paintConnection() {
    if (!connectionEl) return;
    if (preview) {
      connectionEl.textContent = "Preview. Synthetic records. Not live bookings.";
      return;
    }
    const when = lastUpdate
      ? lastUpdate.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
      : "";
    if (offline) {
      connectionEl.textContent = lastUpdate ? "Offline. Last successful update " + when + "." : "Offline. No successful update yet.";
      return;
    }
    connectionEl.textContent = lastUpdate ? "Live. Last successful update " + when + "." : "Checking the connection";
  }

  function paintDriverFilter() {
    if (!driverFilterEl) return;
    const current = driverFilter;
    const options = [{ value: "", label: "All drivers" }, { value: "unassigned", label: "Unassigned" }];
    drivers.slice().sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); }).forEach(function (driver) {
      if (driver && driver.id) options.push({ value: driver.id, label: driver.name || "Unnamed driver" });
    });
    driverFilterEl.innerHTML = options.map(function (row) {
      return '<option value="' + escapeHtml(row.value) + '"' + (row.value === current ? " selected" : "") + ">" + escapeHtml(row.label) + "</option>";
    }).join("");
  }

  function badgeMarkup(badges) {
    if (!badges.length) return "";
    return '<div class="badges">' + badges.map(function (badge) {
      return '<span class="badge badge-' + badge.code + '">' + escapeHtml(badge.text) + "</span>";
    }).join("") + "</div>";
  }

  function vehicleIcon(code) {
    const common = '<svg class="badge-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">';
    if (code === "eight") return common + '<path fill="currentColor" d="M3 15h1.1a2.5 2.5 0 014.8 0h6.2a2.5 2.5 0 014.8 0H21v-2l-2-5H5L3 13v2zm3.5 2a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm11 0a1.5 1.5 0 110-3 1.5 1.5 0 010 3zM6 8h12l1 2H5l1-2z"/></svg>';
    if (code === "rav4") return common + '<path fill="currentColor" d="M4 15h1.2a2.2 2.2 0 014.2 0h5.2a2.2 2.2 0 014.2 0H20v-1.5l-1.6-4.2A2 2 0 0016.5 8H7.2a2 2 0 00-1.9 1.3L4 13.5V15zm3.3 1.6a1.3 1.3 0 110-2.6 1.3 1.3 0 010 2.6zm9.4 0a1.3 1.3 0 110-2.6 1.3 1.3 0 010 2.6z"/></svg>';
    return common + '<path fill="currentColor" d="M5 15h1.1a2.2 2.2 0 014.2 0h3.4a2.2 2.2 0 014.2 0H19v-2l-1.5-4.2A2 2 0 0015.6 7.5H8.2a2 2 0 00-1.9 1.3L5 13v2zm2.2 1.5a1.2 1.2 0 110-2.4 1.2 1.2 0 010 2.4zm8.6 0a1.2 1.2 0 110-2.4 1.2 1.2 0 010 2.4z"/></svg>';
  }

  function paymentMarkup(collect, compact) {
    const lines = compact || (collect && collect.lines);
    if (!lines || !lines.length) {
      return '<p class="pay-line">' + escapeHtml((collect && (collect.title || collect.text)) || "") + "</p>";
    }
    return '<div class="pay-block">' + lines.map(function (line) {
      const tone = line.tone === "paid" ? " pay-paid" : (line.tone === "due" ? " pay-due" : "");
      return '<p class="pay-line' + (line.prominent ? " pay-prominent" : "") + tone + '"><span>' + escapeHtml(line.label) + "</span> " + escapeHtml(line.value) + "</p>";
    }).join("") + "</div>";
  }

  function flightMarkup(viewModel) {
    const flight = viewModel.flight;
    if (!flight) return "";
    const day = viewModel.date || "";
    const query = (flight.flightRecorded ? flight.flight : "") + " " + day;
    const lookup = flight.flightRecorded
      ? "https://www.flightradar24.com/data/flights/" + encodeURIComponent(String(flight.flight).replace(/\s+/g, "").toLowerCase())
      : "";
    return '<section class="flight-panel">' +
      '<p class="flight-number">' + escapeHtml(flight.flightRecorded ? flight.flight : "Flight number not recorded") + "</p>" +
      '<p>' + escapeHtml(flight.airport) + "</p>" +
      '<p>' + escapeHtml(flight.terminalRecorded ? "Terminal " + flight.terminal : "Terminal not recorded") + "</p>" +
      '<p>' + escapeHtml(flight.landingLabel || "Scheduled arrival not recorded") + "</p>" +
      (flight.verified ? '<p>Verified landing recorded. Source: ' + escapeHtml(flight.verifiedSource || "recorded") + ".</p>" : '<p>Actual landing is not verified. Scheduled arrival is not a landing time.</p>') +
      '<p>' + escapeHtml(flight.arrangement || "") + "</p>" +
      (lookup ? '<a class="btn" href="' + lookup + '" target="_blank" rel="noreferrer">Track flight</a><p class="meta">External lookup for ' + escapeHtml(query.trim()) + ". This does not change the booking or verify the landing.</p>" : "") +
      "</section>";
  }

  function instructionMarkup(viewModel) {
    const notes = viewModel.instructions || [];
    if (!notes.length) return "";
    return '<div class="instruction-row">' + notes.map(function (note) {
      return '<span class="badge badge-info">' + escapeHtml(note) + "</span>";
    }).join("") + "</div>";
  }

  function identityMarkup(viewModel) {
    const vehicle = viewModel.vehicle || { code: "unknown", label: viewModel.category || "Vehicle" };
    const status = String(viewModel.statusCode || "confirmed").replace(/[^a-z_]/g, "") || "confirmed";
    return '<div class="badge-row">' +
      '<span class="vehicle-badge vehicle-' + vehicle.code + '">' + vehicleIcon(vehicle.code) + escapeHtml(vehicle.label) + "</span>" +
      '<span class="status-badge status-' + status + '">' + escapeHtml(viewModel.statusLabel || "Confirmed") + "</span>" +
      "</div>";
  }

  function cardBody(viewModel, prominent) {
    const completed = viewModel.completed === true;
    return (
      (prominent ? '<p class="next-kicker">' + escapeHtml(Hub().nextTitle(driverFilter)) + "</p>" : "") +
      '<p class="job-date">' + escapeHtml(viewModel.date) + "</p>" +
      (viewModel.legLabel ? '<p class="leg-label">' + escapeHtml(viewModel.legLabel) + "</p>" : "") +
      '<p class="' + (prominent ? "next-time" : "job-time") + '"><strong>' + escapeHtml(viewModel.time) + "</strong></p>" +
      (viewModel.timeNote ? '<p class="time-note">' + escapeHtml(viewModel.timeNote) + "</p>" : "") +
      '<p class="next-remain' + (viewModel.overdue ? " is-overdue" : "") + '">' + escapeHtml(viewModel.remaining) + "</p>" +
      (completed ? "" : flightMarkup(viewModel)) +
      (completed || !viewModel.waitingText ? "" : '<p class="meta">' + escapeHtml(viewModel.waitingText) + "</p>") +
      instructionMarkup(viewModel) +
      '<p class="place place-pickup"><span>Pickup</span><span class="place-address">' + escapeHtml(viewModel.pickup) + "</span></p>" +
      '<p class="place place-dropoff"><span>Drop-off</span><span class="place-address">' + escapeHtml(viewModel.destination) + "</span></p>" +
      (viewModel.meetingInstructions ? '<p class="meta">Meeting: ' + escapeHtml(viewModel.meetingInstructions) + "</p>" : "") +
      '<p class="who"><strong>' + escapeHtml(viewModel.customer) + "</strong>" +
      (viewModel.billingAccount ? '<br><span class="meta">Bill to: ' + escapeHtml(viewModel.billingAccount) + "</span>" : "") +
      "</p>" +
      '<p class="meta">' + escapeHtml(viewModel.passengers) + " · " + escapeHtml(viewModel.luggage) +
      (viewModel.extraStops ? " · " + escapeHtml(viewModel.extraStops) : "") +
      " · " + escapeHtml(viewModel.registration) + "</p>" +
      identityMarkup(viewModel) +
      paymentMarkup(viewModel.collect, viewModel.cardPay) +
      (completed ? "" : badgeMarkup(viewModel.badges)) +
      (viewModel.warning ? '<p class="warning">' + escapeHtml(viewModel.warning) + "</p>" : "") +
      (prominent && viewModel.nextAction ? '<p class="next-action"><strong>Next: </strong>' + escapeHtml(viewModel.nextAction) + "</p>" : "") +
      (prominent ? "" : '<p class="job-open">Open job</p>')
    );
  }

  function renderList() {
    paintConnection();
    paintDriverFilter();
    const now = nowFn();
    const upcoming = loaded && view !== "settlements" && view !== "completed" ? Hub().nextJourney(bookings, now, driverFilter) : null;
    let rows = loaded ? Hub().selectJobs(bookings, view, now, driverFilter) : [];
    if (upcoming && (view === "today" || view === "tomorrow" || view === "upcoming")) {
      rows = rows.filter(function (job) { return !(job.booking.id === upcoming.booking.id && job.leg === upcoming.leg); });
    }
    if (view === "settlements") {
      nextJobEl.hidden = true;
      nextJobEl.innerHTML = "";
      jobList.innerHTML = "";
      emptyEl.textContent = "Settlements are available after an individual driver signs in.";
      show(loadingEl, false);
      show(emptyEl, true);
      return;
    }
    nextJobEl.hidden = false;
    nextJobEl.innerHTML = "";
    if (!loaded) {
      nextJobEl.innerHTML = "";
    } else if (!upcoming) {
      nextJobEl.innerHTML = '<div class="empty"><strong>' + escapeHtml(Hub().nextTitle(driverFilter)) + '</strong><p>No unfinished journey matches this driver.</p></div>';
    } else {
      const heroModel = Hub().presentJob(upcoming, lists(), now);
      heroModel.waitingText = waitingStatusText(upcoming.booking, upcoming);
      const hero = document.createElement("article");
      hero.className = "next-card vehicle-edge-" + ((heroModel.vehicle && heroModel.vehicle.code) || "unknown");
      hero.innerHTML = cardBody(heroModel, true);
      const open = document.createElement("button");
      open.type = "button";
      open.className = "btn btn-primary";
      open.textContent = "Open job";
      open.addEventListener("click", function () { openDetail(upcoming); });
      hero.appendChild(open);
      nextJobEl.appendChild(hero);
    }
    ["today", "tomorrow"].forEach(function (name) {
      const tab = document.querySelector('[data-view="' + name + '"]');
      if (!tab) return;
      const count = Hub().selectJobs(bookings, name, now, driverFilter).length;
      tab.textContent = (name === "today" ? "Today" : "Tomorrow") + " (" + count + ")";
    });
    const groups = Hub().groupJobs(rows, now, view);
    jobList.innerHTML = "";
    groups.forEach(function (group) {
      const section = document.createElement("section");
      const heading = document.createElement("h2");
      heading.className = "day-label";
      heading.textContent = group.label;
      section.appendChild(heading);
      group.jobs.forEach(function (job) {
        const model = Hub().presentJob(job, lists(), now);
        model.waitingText = waitingStatusText(job.booking, job);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "job-card vehicle-edge-" + ((model.vehicle && model.vehicle.code) || "unknown");
        button.innerHTML = cardBody(model, false);
        button.addEventListener("click", function () { openDetail(job); });
        section.appendChild(button);
      });
      jobList.appendChild(section);
    });
    const emptyCopy = {
      today: "Nothing else today.",
      tomorrow: "No jobs tomorrow.",
      upcoming: "No other upcoming jobs.",
      completed: "No completed jobs.",
      attention: "No confirmed journeys need office attention.",
    };
    emptyEl.textContent = !upcoming && rows.length === 0 ? "No jobs in this view." : (emptyCopy[view] || "No jobs in this view.");
    show(loadingEl, !loaded);
    show(emptyEl, loaded && rows.length === 0);
    paintOwnerEnquiries();
  }

  const QUEUE_CLOSED = ["confirmed", "allocated", "completed", "cancelled", "declined", "archived", "no_show"];
  const SEASONAL_DATES = { "2026-12-25": true, "2026-12-26": true, "2026-12-31": true, "2027-01-01": true };
  const SEASONAL_NOTICE = "Please note that additional charges apply to journeys taking place on Christmas Day, Boxing Day, New Year's Eve and New Year's Day. Any applicable seasonal surcharge will be included in your quotation before your booking is confirmed.";
  let openEnquiryId = "";

  function outstandingEnquiry(booking) {
    const source = String(booking.source || "");
    if (source !== "website" && source !== "customer_app") return false;
    if (booking.awaitingStaffResponse !== true) return false;
    const status = String(booking.status || booking.adminStatus || booking.customerStatus || "").toLowerCase();
    if (QUEUE_CLOSED.indexOf(status) !== -1) return false;
    if (booking.archived === true || booking.duplicate === true || booking.syntheticMeasurementTest === true) return false;
    return true;
  }

  function quoteQueueBooking(booking) {
    if (outstandingEnquiry(booking)) return true;
    const source = String(booking.source || "");
    if (source !== "website" && source !== "customer_app") return false;
    return String(booking.status || "") === "awaiting_customer_confirmation";
  }

  function seasonalFor(booking) {
    const days = [booking.pickupTime || booking.dateTime, booking.returnPickupTime || booking.returnDateTime];
    return days.some(function (value) { return SEASONAL_DATES[String(value || "").slice(0, 10)]; });
  }

  function stopText(stops) {
    if (!Array.isArray(stops) || !stops.length) return "None recorded";
    return stops.map(function (stop) {
      return String((stop && (stop.address || stop.location)) || stop || "");
    }).filter(Boolean).join("; ") || "None recorded";
  }

  function paintOwnerEnquiries() {
    let panel = document.getElementById("owner-enquiries");
    if (!isOfficeUser()) {
      if (panel) panel.hidden = true;
      return;
    }
    if (!panel) {
      panel = document.createElement("section");
      panel.id = "owner-enquiries";
      panel.className = "detail-block";
      jobList.parentNode.insertBefore(panel, jobList);
    }
    panel.hidden = false;
    const outstanding = bookings.filter(outstandingEnquiry);
    const rows = bookings.filter(quoteQueueBooking);
    const selected = rows.find(function (booking) { return booking.id === openEnquiryId; }) || null;
    panel.innerHTML = "<h2>Enquiries</h2><p>Owner only. Outstanding website and portal enquiries: <strong id=\"enquiry-count\">" +
      outstanding.length + "</strong></p>" +
      (rows.length ? rows.map(function (booking) {
        return '<article class="detail-block"><p><strong>' + escapeHtml(booking.bookingNumber || booking.id) + "</strong> · " +
          escapeHtml(booking.hirerName || booking.name || "Customer") + "</p><p>" +
          escapeHtml(booking.pickupLocation || booking.pickup || "") + " to " +
          escapeHtml(booking.destination || "") + "</p>" +
          '<button type="button" class="btn" data-open-enquiry="' + escapeHtml(booking.id) + '">View enquiry</button></article>';
      }).join("") : "<p>No open enquiries.</p>") +
      (selected ? quoteFormMarkup(selected) : "");
    panel.querySelectorAll("[data-open-enquiry]").forEach(function (button) {
      button.addEventListener("click", function () {
        openEnquiryId = button.getAttribute("data-open-enquiry") || "";
        paintOwnerEnquiries();
      });
    });
    const preview = document.getElementById("quote-preview");
    if (preview) preview.onclick = function () { showQuotePreview(selected); };
    const send = document.getElementById("quote-send");
    if (send) send.onclick = function () { sendOwnerQuote(selected, false); };
    const resend = document.getElementById("quote-resend");
    if (resend) resend.onclick = function () { sendOwnerQuote(selected, true); };
    ["quote-fare", "quote-seasonal", "quote-supplement"].forEach(function (id) {
      const field = document.getElementById(id);
      if (field) field.oninput = syncDepositPreset;
    });
    const preset = document.getElementById("quote-pay");
    if (preset) preset.onchange = syncDepositPreset;
    syncDepositPreset();
    const vehicle = document.getElementById("quote-vehicle");
    if (vehicle && selected) vehicle.value = selected.vehicleType === "8_seater" || selected.vehicleType === "executive" ? selected.vehicleType : "standard";
  }

  function quoteFormMarkup(booking) {
    const issued = Number(booking.quoteIssuedVersion || 0) > 0;
    return '<section class="detail-block" id="quote-form"><h3>Quotation</h3>' +
      "<p><strong>" + escapeHtml(booking.bookingNumber || booking.id) + "</strong></p>" +
      "<p>" + escapeHtml(booking.hirerName || booking.name || "") + " · " + escapeHtml(booking.hirerPhone || booking.phone || "") + " · " + escapeHtml(booking.hirerEmail || booking.email || "") + "</p>" +
      "<p>Outbound: " + escapeHtml(booking.pickupTime || booking.dateTime || "") + " · " + escapeHtml(booking.pickupLocation || "") + " to " + escapeHtml(booking.destination || "") + "</p>" +
      (booking.bookingType === "return" || booking.returnTrip ? "<p>Return: " + escapeHtml(booking.returnPickupTime || booking.returnDateTime || booking.returnDate || booking.returnArrivalDate || "Date not recorded") + (booking.returnFlightNumber ? " · Flight " + escapeHtml(booking.returnFlightNumber) : "") + " · " + escapeHtml(booking.returnPickupLocation || "") + " to " + escapeHtml(booking.returnDestination || "") + "</p>" : "<p>One way</p>") +
      "<p>Stops: " + escapeHtml(stopText(booking.stops)) + "</p>" +
      (booking.returnStops ? "<p>Return stops: " + escapeHtml(stopText(booking.returnStops)) + "</p>" : "") +
      "<p>Passengers: " + escapeHtml(booking.passengers || "Not recorded") + " · Luggage: " + escapeHtml(booking.luggage || booking.luggagePieces || "Not recorded") + "</p>" +
      (seasonalFor(booking) ? "<p class=\"warning\">" + escapeHtml(SEASONAL_NOTICE) + "</p>" : "") +
      '<label>Vehicle<select id="quote-vehicle"><option value="standard">Standard car</option><option value="8_seater">8 seater</option><option value="executive">Executive car</option></select></label>' +
      '<label>Base fare (£)<input id="quote-fare" inputmode="decimal" value="' + escapeHtml(quoteBaseFare(booking)) + '"></label>' +
      '<label>Seasonal surcharge (£)<input id="quote-seasonal" inputmode="decimal" value="' + escapeHtml(quoteStoredPounds(booking, "seasonalSurchargePence")) + '"></label>' +
      '<label>Custom supplement description<input id="quote-supplement-label" maxlength="120" value="' + escapeHtml(quoteStoredText(booking, "supplementDescription")) + '"></label>' +
      '<label>Custom supplement (£)<input id="quote-supplement" inputmode="decimal" value="' + escapeHtml(quoteStoredPounds(booking, "supplementAmountPence")) + '"></label>' +
      '<p id="quote-total-line">Final quotation total: £' + escapeHtml(quoteFinalPounds(booking)) + '</p>' +
      '<label>Payment<select id="quote-pay"><option value="later">Pay later</option><option value="deposit25">Deposit 25% of this fare</option><option value="deposit50">Deposit 50% of this fare</option><option value="deposit20">Deposit £20</option><option value="deposit30">Deposit £30</option><option value="deposit40">Deposit £40</option><option value="deposit50fixed">Deposit £50</option><option value="deposit60">Deposit £60</option><option value="deposit">Custom deposit</option><option value="full">Full advance payment</option><option value="waived">Waive deposit</option></select></label>' +
      '<label>Deposit (£)<input id="quote-deposit" inputmode="decimal"></label>' +
      '<label>Deposit waiver reason<input id="quote-waive" maxlength="240"></label>' +
      '<label>Customer-facing note<textarea id="quote-customer" maxlength="400"></textarea></label>' +
      '<label>Internal note<textarea id="quote-internal" maxlength="500"></textarea></label>' +
      '<div id="quote-preview-box" class="detail-block" hidden></div>' +
      '<div class="actions"><button type="button" class="btn" id="quote-preview">Preview quotation</button>' +
      '<button type="button" class="btn btn-primary" id="quote-send">Send quotation</button>' +
      (issued ? '<button type="button" class="btn" id="quote-resend">Resend quotation</button>' : "") +
      "</div><p id=\"quote-status\" class=\"error\" hidden></p></section>";
  }

  function quoteStoredQuote(booking) {
    return (booking && (booking.issuedQuote || booking.quoteDraft)) || {};
  }

  function quoteStoredPounds(booking, key) {
    const pence = Number(quoteStoredQuote(booking)[key] || 0);
    return pence > 0 ? (pence / 100).toFixed(2) : "";
  }

  function quoteStoredText(booking, key) {
    return String(quoteStoredQuote(booking)[key] || "");
  }

  function quoteBaseFare(booking) {
    const stored = quoteStoredQuote(booking);
    if (Number(stored.baseFarePence) > 0) return (Number(stored.baseFarePence) / 100).toFixed(2);
    return booking && booking.actualFare ? String(booking.actualFare) : "";
  }

  function quoteMoney(id) {
    const raw = String((document.getElementById(id) || {}).value || "").trim();
    return /^\d+(\.\d{1,2})?$/.test(raw) ? Number(raw) : 0;
  }

  function quoteFinalPounds() {
    return (quoteMoney("quote-fare") + quoteMoney("quote-seasonal") + quoteMoney("quote-supplement")).toFixed(2);
  }

  function syncDepositPreset() {
    const fare = Number(quoteFinalPounds());
    const mode = (document.getElementById("quote-pay") || {}).value;
    const deposit = document.getElementById("quote-deposit");
    const totalLine = document.getElementById("quote-total-line");
    if (totalLine) totalLine.textContent = "Base fare £" + quoteMoney("quote-fare").toFixed(2) + ". Seasonal surcharge £" + quoteMoney("quote-seasonal").toFixed(2) + ". Supplement £" + quoteMoney("quote-supplement").toFixed(2) + ". Final quotation total £" + fare.toFixed(2) + ".";
    if (!deposit) return;
    if (mode === "deposit25" && fare > 0) deposit.value = (fare * 0.25).toFixed(2);
    if (mode === "deposit50" && fare > 0) deposit.value = (fare * 0.5).toFixed(2);
    if (mode === "deposit20") deposit.value = "20.00";
    if (mode === "deposit30") deposit.value = "30.00";
    if (mode === "deposit40") deposit.value = "40.00";
    if (mode === "deposit50fixed") deposit.value = "50.00";
    if (mode === "deposit60") deposit.value = "60.00";
    if (mode === "full" && fare > 0) deposit.value = fare.toFixed(2);
  }

  function quotePayload(booking) {
    const fare = String((document.getElementById("quote-fare") || {}).value || "").trim();
    const seasonalAmount = String((document.getElementById("quote-seasonal") || {}).value || "").trim();
    const supplementAmount = String((document.getElementById("quote-supplement") || {}).value || "").trim();
    const supplementDescription = String((document.getElementById("quote-supplement-label") || {}).value || "").trim();
    const mode = String((document.getElementById("quote-pay") || {}).value || "later");
    const deposit = String((document.getElementById("quote-deposit") || {}).value || "").trim();
    const waive = String((document.getElementById("quote-waive") || {}).value || "").trim();
    const customer = String((document.getElementById("quote-customer") || {}).value || "").trim();
    const internal = String((document.getElementById("quote-internal") || {}).value || "").trim();
    const vehicle = String((document.getElementById("quote-vehicle") || {}).value || booking.vehicleType || "standard");
    const seasonal = seasonalFor(booking) ? SEASONAL_NOTICE : "";
    const paymentRequirement = mode === "later" || mode === "waived" ? "later" : "advance";
    const paymentDescription = mode === "full" ? "full" : (mode === "later" || mode === "waived" ? "full" : "deposit");
    return {
      bookingId: booking.id,
      normalFarePounds: fare,
      seasonalSurchargePounds: seasonalAmount,
      supplementAmountPounds: supplementAmount,
      supplementDescription: supplementDescription,
      finalFarePounds: quoteFinalPounds(),
      vehicleType: vehicle,
      bookingType: booking.bookingType === "return" || booking.returnTrip ? "return" : "one_way",
      pickup: booking.pickupLocation || booking.pickup || "",
      destination: booking.destination || "",
      dateTime: booking.pickupTime || booking.dateTime || "",
      returnPickupLocation: booking.returnPickupLocation || "",
      returnDestination: booking.returnDestination || "",
      returnPickupTime: booking.returnPickupTime || booking.returnDateTime || "",
      paymentRequirement: paymentRequirement,
      paymentDescription: paymentDescription,
      amountRequestedPounds: paymentDescription === "deposit" ? deposit : "",
      depositWaived: mode === "waived",
      depositWaiveReason: mode === "waived" ? waive : "",
      customerMessage: [seasonal, customer].filter(Boolean).join(" "),
      officeNotes: internal,
      passengers: booking.passengers || 1,
      reissue: Number(booking.quoteIssuedVersion || 0) > 0,
    };
  }

  function showQuotePreview(booking) {
    const box = document.getElementById("quote-preview-box");
    const statusEl = document.getElementById("quote-status");
    if (!booking || !box) return;
    const payload = quotePayload(booking);
    if (!/^\d+(\.\d{1,2})?$/.test(payload.normalFarePounds)) {
      if (statusEl) { statusEl.hidden = false; statusEl.textContent = "Enter the fare before previewing the quotation."; }
      return;
    }
    box.hidden = false;
    box.innerHTML = "<h3>Quotation preview</h3><p>Base fare £" + escapeHtml(payload.normalFarePounds) + "</p><p>Seasonal surcharge £" + escapeHtml(payload.seasonalSurchargePounds || "0.00") + "</p><p>" + escapeHtml(payload.supplementDescription || "Supplement") + " £" + escapeHtml(payload.supplementAmountPounds || "0.00") + "</p><p>Final quotation total £" + escapeHtml(payload.finalFarePounds) + "</p><p>Vehicle " +
      escapeHtml(payload.vehicleType) + "</p><p>" + escapeHtml(payload.pickup) + " to " + escapeHtml(payload.destination) +
      "</p><p>Payment: " + escapeHtml(payload.depositWaived ? "Deposit waived" : payload.paymentRequirement === "advance" ? (payload.paymentDescription === "full" ? "Full advance payment" : "Deposit £" + payload.amountRequestedPounds) : "Pay later") +
      "</p>" + (payload.customerMessage ? "<p>" + escapeHtml(payload.customerMessage) + "</p>" : "") +
      "<p>The customer must review and confirm. Opening the link does not accept the quotation.</p>";
  }

  async function sendOwnerQuote(booking, resend) {
    if (!isOfficeUser() || !booking) return;
    const statusEl = document.getElementById("quote-status");
    try {
      if (resend) {
        const again = firebase.app().functions("us-central1").httpsCallable("resendQuoteEmail");
        await again({ bookingId: booking.id });
        if (statusEl) { statusEl.hidden = false; statusEl.textContent = "Quotation resent. The office booking updates from the same record."; }
        return;
      }
      const payload = quotePayload(booking);
      if (!/^\d+(\.\d{1,2})?$/.test(payload.normalFarePounds)) {
        if (statusEl) { statusEl.hidden = false; statusEl.textContent = "Enter the fare before sending the quotation."; }
        return;
      }
      if (payload.paymentDescription === "deposit" && !/^\d+(\.\d{1,2})?$/.test(payload.amountRequestedPounds)) {
        if (statusEl) { statusEl.hidden = false; statusEl.textContent = "Enter the deposit before sending the quotation."; }
        return;
      }
      if (payload.paymentDescription === "deposit" && Number(payload.amountRequestedPounds) > Number(payload.finalFarePounds)) {
        if (statusEl) { statusEl.hidden = false; statusEl.textContent = "The deposit cannot be more than the final quotation total."; }
        return;
      }
      if (payload.supplementAmountPounds && payload.supplementDescription.length < 3) {
        if (statusEl) { statusEl.hidden = false; statusEl.textContent = "Describe the custom supplement before sending the quotation."; }
        return;
      }
      if (payload.depositWaived && payload.depositWaiveReason.length < 3) {
        if (statusEl) { statusEl.hidden = false; statusEl.textContent = "Record a reason before waiving the deposit."; }
        return;
      }
      const issue = firebase.app().functions("us-central1").httpsCallable("issueQuote");
      await issue(payload);
      if (statusEl) { statusEl.hidden = false; statusEl.textContent = "Quotation sent. Opening the link does not accept it. The office booking updates from the same record."; }
    } catch (error) {
      if (statusEl) { statusEl.hidden = false; statusEl.textContent = error.message || "The quotation was not sent."; }
    }
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function loadDraft() {
    try {
      return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null") || {};
    } catch {
      return {};
    }
  }

  function saveDraft(draft) {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }

  function emptyDraft() {
    const now = new Date();
    return {
      pickupDate: ymd(now),
      pickupTime: hm(now),
      pickupLocation: "",
      destination: "",
      hirerName: "",
      hirerPhone: "",
      vehicleType: "standard",
      actualFare: "",
    };
  }

  function draftFromBooking(booking) {
    const pickup = pickupDate(booking) || new Date();
    const type = booking.vehicleType === "executive"
      ? "executive"
      : booking.vehicleType === "8-seater" || booking.vehicleType === "8_seater"
        ? "8_seater"
        : booking.vehicleType === "multiple"
          ? "multiple"
          : "standard";
    const fare = money(booking.actualFare);
    return {
      pickupDate: ymd(pickup),
      pickupTime: hm(pickup),
      pickupLocation: textOf(booking, ["pickupLocation", "pickup"]),
      destination: textOf(booking, ["destination"]),
      hirerName: textOf(booking, ["hirerName", "name"]),
      hirerPhone: textOf(booking, ["hirerPhone", "phone"]),
      vehicleType: type,
      actualFare: fare == null ? "" : String(fare),
    };
  }

  function closeSheet() {
    show(sheet, false);
    sheetCard.innerHTML = "";
    editingId = null;
  }

  function waitingStatusText(booking, job) {
    const policy = window.SpiresCollection;
    if (!policy || !booking) return "";
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const prefix = leg === "return" ? "return" : "outbound";
    const arrangement = leg === "return" ? booking.returnCollectionArrangement : booking.collectionArrangement;
    const airport = leg === "return" ? booking.returnAirportCollection : booking.airportCollection;
    if (!airport && arrangement !== "fixed_time" && arrangement !== "flight_monitored") return "";
    const proposal = policy.proposeWaitingCharge({
      waitingPolicyVersion: booking.waitingPolicyVersion,
      collectionArrangement: arrangement,
      collectionLocationKind: leg === "return" ? booking.returnCollectionLocationKind : booking.collectionLocationKind,
      landingStatus: leg === "return" ? booking.returnLandingStatus : booking.landingStatus,
      verifiedLandingAt: leg === "return" ? booking.returnVerifiedLandingAt : booking.verifiedLandingAt,
      bookedCollectionAt: leg === "return" ? (booking.returnPickupTime || booking.returnDateTime) : (booking.pickupTime || booking.dateTime),
      driverReadyAt: booking[prefix + "DriverReadyAt"],
      passengerReadyAt: booking[prefix + "PassengerReadyAt"],
    });
    if (booking[prefix + "PassengerReadyAt"]) return "Waiting timer stopped when the passenger was ready. The agreed fare is unchanged. " + proposal.preview;
    if (booking[prefix + "PassengerOnboardAt"] || booking[prefix + "DepartedAt"]) {
      return "Passenger movement was recorded. The waiting charge still uses the passenger-ready time in the booking terms. The agreed fare is unchanged. " + proposal.preview;
    }
    if (proposal.status !== "needs_verification" && proposal.includedUntil) {
      const remain = new Date(proposal.includedUntil).getTime() - nowFn();
      if (remain > 0) return "Included waiting remaining about " + Math.ceil(remain / 60000) + " minutes. " + proposal.preview;
    }
    return proposal.preview;
  }

  function waitingMarkup(booking, job) {
    const policy = window.SpiresCollection;
    if (!policy) return "";
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const prefix = leg === "return" ? "return" : "outbound";
    const location = leg === "return" ? booking.returnCollectionLocation : booking.collectionLocation;
    const assistance = leg === "return" ? booking.returnAssistanceNote : booking.assistanceNote;
    const proposal = policy.proposeWaitingCharge({
      waitingPolicyVersion: booking.waitingPolicyVersion,
      collectionArrangement: leg === "return" ? booking.returnCollectionArrangement : booking.collectionArrangement,
      collectionLocationKind: leg === "return" ? booking.returnCollectionLocationKind : booking.collectionLocationKind,
      landingStatus: leg === "return" ? booking.returnLandingStatus : booking.landingStatus,
      verifiedLandingAt: leg === "return" ? booking.returnVerifiedLandingAt : booking.verifiedLandingAt,
      bookedCollectionAt: leg === "return" ? (booking.returnPickupTime || booking.returnDateTime) : (booking.pickupTime || booking.dateTime),
      driverReadyAt: booking[prefix + "DriverReadyAt"],
      passengerReadyAt: booking[prefix + "PassengerReadyAt"],
    });
    const hire = booking.timedHire ? policy.proposeTimedHireCharge({
      startAt: booking.timedHire.startAt,
      includedMinutes: booking.timedHire.includedMinutes,
      extraRatePounds: booking.timedHire.extraRatePounds,
      extraIntervalMinutes: booking.timedHire.extraIntervalMinutes,
      driverArrivedAt: booking[prefix + "DriverReadyAt"],
      completedAt: booking[prefix + "CompletedAt"],
      delayCause: booking[prefix + "DelayCause"],
      now: nowFn(),
    }) : null;
    const marks = [
      [prefix + "DriverReadyAt", "Driver ready"],
      [prefix + "PassengerReadyAt", "Passenger ready"],
      [prefix + "PassengerOnboardAt", "Passenger onboard"],
      [prefix + "DepartedAt", "Waiting ended"],
    ];
    const waitingText = waitingStatusText(booking, job);
    return (location ? "<p>Collection point: " + escapeHtml(location) + "</p>" : "") +
      (assistance ? "<p>Assistance requested, subject to confirmation: " + escapeHtml(assistance) + "</p>" : "") +
      "<p>" + escapeHtml(waitingText) + "</p>" +
      (hire ? "<p" + (hire.warning ? ' class="warning"' : "") + ">" + escapeHtml(hire.preview) + "</p>" : "") +
      (job && Hub().timingActionsOpen && !Hub().timingActionsOpen(job, nowFn()) && !isCompleted(booking)
        ? '<p class="meta">Collection actions open on the journey day, or within six hours of pickup.</p>'
        : "") +
      '<div class="actions">' + marks.map(function (row) {
        if (booking[row[0]]) {
          const when = booking[row[0]].toDate ? booking[row[0]].toDate() : new Date(booking[row[0]]);
          const stamp = Number.isNaN(when.getTime()) ? "" : " · " + when.toLocaleString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
          const actor = /PassengerReadyAt$/.test(row[0]) ? " by the driver" : "";
          return '<p class="action-recorded">' + escapeHtml(row[1]) + " recorded" + actor + escapeHtml(stamp) + "</p>";
        }
        if (isCompleted(booking) || isCancelled(booking) || booking[prefix + "Status"] === "completed") {
          return "";
        }
        if (job && Hub().timingActionsOpen && !Hub().timingActionsOpen(job, nowFn())) {
          return "";
        }
        return '<button type="button" class="btn" data-waiting="' + row[0] + '">' + row[1] + "</button>";
      }).join("") + "</div>";
  }

  function waitingLabel(field) {
    if (/DriverReadyAt$/.test(field)) return "Driver ready";
    if (/PassengerReadyAt$/.test(field)) return "Passenger ready";
    if (/PassengerOnboardAt$/.test(field)) return "Passenger onboard";
    if (/DepartedAt$/.test(field)) return "Waiting ended";
    return "Update";
  }

  function waitingAction(field) {
    if (/DriverReadyAt$/.test(field)) return "driver_ready";
    if (/PassengerReadyAt$/.test(field)) return "passenger_ready";
    if (/PassengerOnboardAt$/.test(field)) return "onboard";
    if (/DepartedAt$/.test(field)) return "departed";
    if (/JobStartedAt$/.test(field)) return "job_started";
    return "";
  }

  async function saveWaitingMark(booking, job, field, button) {
    if (saving || !field) return;
    if (isCompleted(booking) || isCancelled(booking)) {
      setError(document.getElementById("detail-error"), "Completed jobs can only be corrected by the office.");
      return;
    }
    if (job && Hub().timingActionsOpen && !Hub().timingActionsOpen(job, nowFn()) && !booking[field]) {
      setError(document.getElementById("detail-error"), "Collection times can be recorded on the journey day, or within six hours of pickup.");
      return;
    }
    const err = document.getElementById("detail-error");
    const legName = job && job.leg === "return" ? "return" : "outbound";
    if (booking[legName + "ChargesFinalisedAt"]) {
      setError(err, "Charges are finalised. Ask the office to correct the timing record.");
      return;
    }
    const correcting = Boolean(booking[field]);
    let reason = "";
    if (correcting) {
      reason = window.prompt("This time is already recorded. Enter the reason for correcting it.") || "";
      if (reason.trim().length < 3) {
        setError(err, "A correction needs a reason. Nothing was changed.");
        return;
      }
    }
    saving = true;
    const buttons = document.querySelectorAll("[data-waiting]");
    const previous = button ? button.textContent : "";
    buttons.forEach(function (row) { row.disabled = true; });
    if (button) button.textContent = "Saving…";
    try {
      const when = new Date().toISOString();
      const leg = job && job.leg === "return" ? "return" : "outbound";
      let next = Object.assign({}, booking, { [field]: when, revision: Number(booking.revision || 0) + 1 });
      if (!preview && !isOfficeUser()) {
        const action = waitingAction(field);
        if (!action) throw new Error("That action is not available.");
        const call = firebase.app().functions("us-central1").httpsCallable("familyTripAction");
        const result = (await call({
          bookingId: booking.id,
          leg: leg,
          action: action,
          at: when,
          reason: reason,
          expectedRevision: Number(booking.revision || 0),
          requestId: (crypto.randomUUID && crypto.randomUUID()) || ("fam-" + Date.now() + "-" + Math.random().toString(16).slice(2)),
        })).data;
        if (!result || !result.booking) throw new Error("The time was not saved.");
        next = Object.assign({ id: booking.id }, result.booking);
      } else if (!preview && db) {
        await db.collection("bookings").doc(booking.id).update({
          [field]: when,
          revision: Number(booking.revision || 0) + 1,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      }
      replaceBooking(next);
      const actor = /PassengerReadyAt$/.test(field) ? " Recorded by the driver." : "";
      statusEl.textContent = waitingLabel(field) + " recorded at " + new Date(next[field] || when).toLocaleString("en-GB", { timeZone: "Europe/London" }) + "." + actor + " No customer message is sent from this action.";
      statusEl.className = "ok";
      show(statusEl, true);
      openDetail(Object.assign({}, job, { booking: next }));
    } catch (error) {
      setError(err, (error && error.message) || "Could not save this time. The trip is unchanged. Try again.");
      buttons.forEach(function (row) { row.disabled = false; });
      if (button) button.textContent = previous;
    } finally {
      saving = false;
    }
  }

  function openDetail(job) {
    const booking = job.booking;
    const viewModel = Hub().presentJob(job, lists(), nowFn());
    const phone = viewModel.phone;
    const call = telHref(phone);
    const wa = whatsappHref(phone, "Spires Taxis job " + (booking.bookingNumber || "") + "\n" + viewModel.pickup + " to " + viewModel.destination);
    const place = job.leg === "return" ? booking.returnPickupPlace : booking.pickupPlace;
    const completed = viewModel.completed === true;
    const navigate = completed ? "" : (viewModel.mapLink || mapsHref(job.pickupRecorded ? job.pickupLocation : "", place));
    const flight = viewModel.flight
      ? "<p>Flight " + escapeHtml(viewModel.flight.flight) + "</p><p>Terminal " + escapeHtml(viewModel.flight.terminal) + "</p>" +
        (viewModel.landingNote ? "<p>" + escapeHtml(viewModel.landingNote) + "</p>" : "") +
        "<p>Driver pickup " + escapeHtml(viewModel.time) + " on " + escapeHtml(viewModel.date) + ".</p>"
      : "";
    const notes = viewModel.notes.length
      ? viewModel.notes.map(function (row) {
        return "<p><strong>" + escapeHtml(row.label) + "</strong></p><p>" + escapeHtml(row.text) + "</p>";
      }).join("")
      : "<p>No driver notes recorded.</p>";
    sheetCard.innerHTML =
      '<p class="job-date">' + escapeHtml(viewModel.date) + "</p>" +
      (viewModel.legLabel ? '<p class="leg-label">' + escapeHtml(viewModel.legLabel) + "</p>" : "") +
      "<h2>" + escapeHtml(viewModel.time) + "</h2>" +
      (viewModel.timeNote ? '<p class="time-note">' + escapeHtml(viewModel.timeNote) + "</p>" : "") +
      '<p class="next-remain' + (viewModel.overdue ? " is-overdue" : "") + '">' + escapeHtml(viewModel.remaining) + "</p>" +
      identityMarkup(viewModel) +
      '<p class="meta">' + escapeHtml(viewModel.allocation.label) + "</p>" +
      (viewModel.warning ? '<p class="warning">' + escapeHtml(viewModel.warning) + "</p>" : "") +
      completionNotice(booking, job) +
      (viewModel.canComplete
        ? '<div class="actions"><button type="button" class="btn btn-primary" id="mark-complete">Mark job completed</button></div>'
        : "") +
      (viewModel.statusLabel === "Completed" && isOfficeUser()
        ? '<div class="actions"><button type="button" class="btn" id="undo-complete">Undo completion</button></div>'
        : "") +
      '<div class="actions">' +
      (navigate ? '<a class="btn btn-primary" href="' + navigate + '" target="_blank" rel="noreferrer">Navigate</a>' : "") +
      (!completed && call ? '<a class="btn" href="' + call + '">Call</a>' : "") +
      (!completed && wa ? '<a class="btn" href="' + wa + '" target="_blank" rel="noreferrer">WhatsApp</a>' : "") +
      '<button type="button" class="btn" id="close-detail">Close</button>' +
      "</div>" +
      dispatchWarningMarkup(booking) +
      '<p class="next-action"><strong>Next: </strong>' + escapeHtml(viewModel.nextAction) + "</p>" +
      '<section class="detail-block"><h3>Journey and stops</h3><ol class="stops">' +
      viewModel.stops.map(function (stop) {
        return "<li><strong>" + escapeHtml(stop.role) + "</strong><br>" + escapeHtml(stop.address) +
          (stop.note ? "<br>" + escapeHtml(stop.note) : "") + "</li>";
      }).join("") +
      "</ol></section>" +
      '<section class="detail-block"><h3>Driver and vehicle</h3><p>Driver: ' + escapeHtml(viewModel.driverName) + "</p><p>Actual vehicle: " +
      escapeHtml(viewModel.registration) + "</p><p>Requested category: " + escapeHtml(viewModel.category) + "</p><p>" +
      escapeHtml(viewModel.passengers) + " · " + escapeHtml(viewModel.luggage) + "</p>" +
      assignmentMarkup(booking, job) +
      "</section>" +
      '<section class="detail-block"><h3>Customer</h3><p>' + escapeHtml(viewModel.customer) + "</p>" +
      (viewModel.billingAccount ? "<p>Bill to: " + escapeHtml(viewModel.billingAccount) + "</p>" : "") +
      (viewModel.meetingInstructions ? "<p>Meeting: " + escapeHtml(viewModel.meetingInstructions) + "</p>" : "") +
      (phone ? "<p>" + escapeHtml(phone) + "</p>" : "<p>No phone number recorded.</p>") + "</section>" +
      '<section class="detail-block"><h3>Collection and payment</h3>' + flight +
      paymentMarkup(viewModel.collect) +
      (viewModel.collect.detail ? "<p>" + escapeHtml(viewModel.collect.detail) + "</p>" : "") +
      (booking[(job.leg === "return" ? "return" : "outbound") + "PaymentOutcome"]
        ? "<p>Payment outcome recorded: <strong>" + escapeHtml(String(booking[(job.leg === "return" ? "return" : "outbound") + "PaymentOutcome"]).replace(/_/g, " ")) + "</strong></p>"
        : "") +
      (completed ? "" : waitingMarkup(booking, job)) +
      "</section>" +
      '<section class="detail-block"><h3>Driver notes</h3>' +
      (viewModel.summary ? "<p>" + escapeHtml(viewModel.summary) + "</p>" : "") +
      notes + "</section>" +
      (isCompleted(booking) || isCancelled(booking)
        ? ""
        : '<details class="more-actions"><summary>More actions</summary><div class="actions">' +
          '<button type="button" class="btn" id="edit-job">Edit</button>' +
          '<button type="button" class="btn btn-danger" id="cancel-job">Cancel job</button>' +
          "</div></details>") +
      '<p id="detail-error" class="error" hidden></p>';
    show(sheet, true);
    document.getElementById("close-detail").onclick = closeSheet;
    const editJob = document.getElementById("edit-job");
    if (editJob) editJob.onclick = () => openForm(booking);
    const cancelJob = document.getElementById("cancel-job");
    if (cancelJob) cancelJob.onclick = () => confirmCancel(booking, job);
    const mark = document.getElementById("mark-complete");
    if (mark) mark.onclick = () => confirmComplete(booking, job);
    sheetCard.querySelectorAll("[data-waiting]").forEach(function (button) {
      button.onclick = () => saveWaitingMark(booking, job, button.getAttribute("data-waiting"), button);
    });
    const undo = document.getElementById("undo-complete");
    if (undo) undo.onclick = () => confirmUndo(booking, job);
    const assignDriver = document.getElementById("assign-driver");
    const assignSave = document.getElementById("assign-save");
    if (assignDriver) {
      assignDriver.onchange = function () {
        const chosen = drivers.find(function (driver) { return driver.id === assignDriver.value; });
        const vehicleSelect = document.getElementById("assign-vehicle");
        if (chosen && chosen.defaultVehicleId && vehicleSelect && vehicleSelect.querySelector('option[value="' + chosen.defaultVehicleId + '"]')) {
          vehicleSelect.value = chosen.defaultVehicleId;
        }
      };
    }
    if (assignSave) assignSave.onclick = () => saveAssignment(booking, job);
  }

  function assignmentMarkup(booking, job) {
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const currentDriver = leg === "return" ? String(booking.returnDriverId || "") : String(booking.driverId || "");
    const currentVehicle = leg === "return" ? String(booking.returnVehicleId || "") : String(booking.vehicleId || "");
    const status = String(leg === "return" ? (booking.returnStatus || booking.status) : (booking.outboundStatus || booking.status) || "");
    if (booking.status === "cancelled" || booking.status === "completed" || status === "completed" || status === "cancelled") return "";
    const driverOptions = drivers
      .filter(function (driver) { return driver && driver.id && (driver.active !== false || driver.id === currentDriver); })
      .slice()
      .sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
    const vehicleOptions = vehicles
      .filter(function (vehicle) { return vehicle && vehicle.id; })
      .slice()
      .sort(function (a, b) { return String(a.registration || a.registrationNumber || "").localeCompare(String(b.registration || b.registrationNumber || "")); });
    return '<form id="assign-form" class="assign-form">' +
      "<label>Assign driver<select id=\"assign-driver\">" +
      '<option value="">Unassigned</option>' +
      driverOptions.map(function (driver) {
        return '<option value="' + escapeHtml(driver.id) + '"' + (driver.id === currentDriver ? " selected" : "") + ">" + escapeHtml(driver.name || "Unnamed driver") + "</option>";
      }).join("") +
      "</select></label>" +
      "<label>Vehicle<select id=\"assign-vehicle\">" +
      '<option value="">No vehicle selected</option>' +
      vehicleOptions.map(function (vehicle) {
        const label = vehicle.registration || vehicle.registrationNumber || vehicle.id;
        return '<option value="' + escapeHtml(vehicle.id) + '"' + (vehicle.id === currentVehicle ? " selected" : "") + ">" + escapeHtml(label) + "</option>";
      }).join("") +
      "</select></label>" +
      '<button type="button" class="btn btn-primary" id="assign-save">Save assignment</button>' +
      '<p id="assign-error" class="error" hidden></p>' +
      "</form>";
  }

  async function saveAssignment(booking, job) {
    if (saving) return;
    const err = document.getElementById("assign-error");
    const driverSelect = document.getElementById("assign-driver");
    const vehicleSelect = document.getElementById("assign-vehicle");
    const button = document.getElementById("assign-save");
    if (!driverSelect || !vehicleSelect) return;
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const decision = Hub().allocationPatch(booking, leg, driverSelect.value, vehicleSelect.value);
    if (!decision.ok) {
      setError(err, decision.error);
      return;
    }
    const overlap = Hub().assignmentOverlap(booking, leg, driverSelect.value, vehicleSelect.value, bookings);
    if (overlap && !window.confirm(overlap + " Save this assignment anyway?")) {
      setError(err, "Not saved. " + overlap);
      return;
    }
    saving = true;
    const previous = button ? button.textContent : "";
    if (button) {
      button.disabled = true;
      button.textContent = "Saving…";
    }
    try {
      const revision = Number(booking.revision || 0) + 1;
      if (!preview && db) {
        await db.collection("bookings").doc(booking.id).update(Object.assign({}, decision.update, {
          revision: revision,
          updatedByUid: auth.currentUser ? auth.currentUser.uid : "",
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        }));
      }
      const next = Object.assign({}, booking, decision.update, { revision: revision });
      replaceBooking(next);
      statusEl.textContent = driverSelect.value ? "Driver assigned to this journey." : "Driver removed from this journey.";
      statusEl.className = "ok";
      show(statusEl, true);
      openDetail(Object.assign({}, job, { booking: next }));
    } catch (error) {
      setError(err, "Could not save this assignment. The journey is unchanged.");
      if (button) {
        button.disabled = false;
        button.textContent = previous;
      }
    } finally {
      saving = false;
    }
  }

  function dispatchWarningMarkup(booking) {
    const warnings = [];
    const issued = Number(booking.quoteIssuedVersion) || 0;
    const accepted = Number(booking.quoteAcceptedVersion) || 0;
    if (booking.status === "cancelled" || booking.adminStatus === "cancelled" || booking.customerStatus === "cancelled") {
      warnings.push("This booking is cancelled. It is not an upcoming journey.");
    }
    if (booking.status === "disputed" || booking.adminStatus === "disputed") {
      warnings.push("This booking is disputed. Driver allocation stays blocked until the office reviews it.");
    }
    if (issued > 0 && accepted !== issued && !String(booking.staffConfirmationReason || "").trim()) {
      warnings.push("Customer acceptance is not verified.");
    }
    if ((booking.guestRequest === true || booking.source === "website") && !String(booking.hirerPhone || booking.phone || "").trim()) {
      warnings.push("No mobile number is recorded.");
    }
    if (!warnings.length) return "";
    return '<section class="detail-block"><h3>Dispatch checks</h3>' + warnings.map(function (line) {
      return "<p>" + escapeHtml(line) + "</p>";
    }).join("") + "</section>";
  }

  function isOfficeUser() {
    const email = auth && auth.currentUser && String(auth.currentUser.email || "").toLowerCase();
    return email === "hashim@spires.com" || email === "spirestaxis24@gmail.com";
  }

  function replaceBooking(next) {
    bookings = bookings.map(function (row) { return row.id === next.id ? next : row; });
    renderList();
  }

  function completionNotice(booking, job) {
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const timing = Hub().completionTiming(booking, leg, new Date(), "");
    if (timing.ok) return "";
    return '<p class="warning">' + escapeHtml(timing.error) + "</p>";
  }

  function confirmComplete(booking, job) {
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const timing = Hub().completionTiming(booking, leg, new Date(), "");
    if (!timing.ok && !timing.early) {
      sheetCard.innerHTML = "<h2>This journey cannot be completed yet</h2><p>" + escapeHtml(timing.error) +
        '</p><div class="actions"><button type="button" class="btn" id="keep-open">Close</button></div>';
      document.getElementById("keep-open").onclick = () => openDetail(job || Hub().expandJobs(booking)[0]);
      return;
    }
    const legName = leg === "return" ? "return" : (Hub().hasReturn(booking) ? "outbound" : "trip");
    const returnNote = leg === "outbound" && Hub().hasReturn(booking) ? " The return stays open." : "";
    const summary = Hub().collectInstruction(booking, leg);
    const suggested = summary.amountToCollectPence != null ? (summary.amountToCollectPence / 100).toFixed(2) : "";
    const method = String(summary.paymentMethod || "").toLowerCase();
    const defaultOutcome = summary.kind === "account" || summary.kind === "paid"
      ? "not_required"
      : summary.kind === "office"
        ? "still_due"
        : "collected";
    const methodOptions = ["cash", "card", "bank transfer"].map(function (value) {
      const label = value === "card" ? "Card / Shift4" : value === "bank transfer" ? "Bank transfer" : "Cash";
      const selected = method === value || (value === "card" && method.indexOf("card") !== -1) ? " selected" : "";
      return '<option value="' + value + '"' + selected + ">" + label + "</option>";
    }).join("");
    sheetCard.innerHTML =
      "<h2>Mark this " + legName + " as completed?</h2>" +
      "<p><strong>" + escapeHtml(summary.title || summary.text) + "</strong></p>" +
      (summary.detail ? "<p>" + escapeHtml(summary.detail) + "</p>" : "") +
      "<p>Confirm the payment outcome before saving." + returnNote + " Journey completion and payment stay separate.</p>" +
      (timing.early ? '<p class="warning">The pickup time has not arrived. Record a reason before completing this journey.</p><label>Authorised reason<input id="completion-reason" maxlength="300"></label>' : "") +
      "<fieldset><legend>Payment outcome</legend>" +
      '<label><input type="radio" name="family-outcome" value="collected"' + (defaultOutcome === "collected" ? " checked" : "") + "> Collected</label>" +
      '<label><input type="radio" name="family-outcome" value="partly_collected"> Partly collected</label>' +
      '<label><input type="radio" name="family-outcome" value="still_due"' + (defaultOutcome === "still_due" ? " checked" : "") + "> Still due</label>" +
      '<label><input type="radio" name="family-outcome" value="not_required"' + (defaultOutcome === "not_required" ? " checked" : "") + "> No collection required</label>" +
      "</fieldset>" +
      '<div id="family-collect-fields">' +
      '<label>Amount collected (£)<input id="family-payment" type="number" min="0.01" step="0.01" value="' + escapeHtml(suggested) + '"></label>' +
      "<label>Method<select id=\"family-method\">" + methodOptions + "</select></label>" +
      "</div>" +
      '<div class="actions">' +
      '<button type="button" class="btn btn-primary" id="confirm-complete">Mark job completed</button>' +
      '<button type="button" class="btn" id="keep-open">Keep it open</button>' +
      "</div>" +
      '<p id="detail-error" class="error" hidden></p>';
    function syncCollect() {
      const outcome = document.querySelector('input[name="family-outcome"]:checked');
      const fields = document.getElementById("family-collect-fields");
      if (fields && outcome) fields.hidden = !["collected", "partly_collected"].includes(outcome.value);
    }
    sheetCard.querySelectorAll('input[name="family-outcome"]').forEach(function (input) {
      input.onchange = syncCollect;
    });
    syncCollect();
    document.getElementById("keep-open").onclick = () => openDetail(job || Hub().expandJobs(booking)[0]);
    document.getElementById("confirm-complete").onclick = () => saveCloseout(booking, job);
  }

  async function saveCloseout(booking, job) {
    if (saving) return;
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const err = document.getElementById("detail-error");
    const button = document.getElementById("confirm-complete");
    const outcomeEl = document.querySelector('input[name="family-outcome"]:checked');
    const paymentOutcome = outcomeEl ? outcomeEl.value : "";
    if (!paymentOutcome) {
      setError(err, "Confirm the payment outcome before completing this job.");
      return;
    }
    const amountPence = Math.round(Number(document.getElementById("family-payment")?.value || 0) * 100);
    const method = document.getElementById("family-method")?.value || "";
    const overrideReason = String(document.getElementById("completion-reason")?.value || "").trim();
    const timing = Hub().completionTiming(booking, leg, new Date(), overrideReason);
    if (!timing.ok) {
      setError(err, timing.error);
      return;
    }
    if (["collected", "partly_collected"].includes(paymentOutcome) && !(amountPence > 0)) {
      setError(err, "Enter the amount collected.");
      return;
    }
    saving = true;
    if (button) button.disabled = true;
    try {
      if (preview) {
        const decision = Hub().completionUpdate(booking, leg, "preview", overrideReason);
        if (!decision.ok) {
          setError(err, decision.error);
          return;
        }
        const patch = Object.assign({}, decision.update, {
          [leg + "PaymentOutcome"]: paymentOutcome,
        });
        if (["collected", "partly_collected"].includes(paymentOutcome)) {
          patch.amountReceivedPence = Math.max(0, Math.round(Number(booking.amountReceivedPence || 0))) + amountPence;
          patch.paymentMethod = method;
        }
        replaceBooking(Hub().applyStatusUpdate(booking, patch));
      } else {
        const closeout = firebase.app().functions("us-central1").httpsCallable("familyTripAction");
        const result = (await closeout({
          bookingId: booking.id,
          leg: leg,
          action: "complete_closeout",
          paymentOutcome: paymentOutcome,
          amountPence: amountPence,
          method: method,
          at: new Date().toISOString(),
          expectedRevision: Number(booking.revision || 0),
          completionOverrideReason: overrideReason,
          requestId: (crypto.randomUUID && crypto.randomUUID()) || ("fam-" + Date.now() + "-" + Math.random().toString(16).slice(2)),
        })).data;
        if (result && result.booking) replaceBooking(Object.assign({ id: booking.id }, result.booking));
      }
      setError(errorEl, "");
      statusEl.textContent = "Marked as completed.";
      show(statusEl, true);
      closeSheet();
    } catch (error) {
      replaceBooking(booking);
      const conflict = /revision|another session|aborted|failed-precondition/i.test(String(error && error.message || ""));
      setError(err, conflict
        ? "The office saved this trip first. The status on this screen is unchanged. Reload and try again."
        : (error && error.message) || "Could not save the status. Try again.");
      if (button) button.disabled = false;
    } finally {
      saving = false;
    }
  }

  function confirmUndo(booking, job) {
    sheetCard.innerHTML =
      "<h2>Undo this completion?</h2>" +
      "<p>The trip goes back on the open list. The fare, payment, route, driver and vehicle stay as they are.</p>" +
      '<div class="actions">' +
      '<button type="button" class="btn btn-primary" id="confirm-undo">Undo completion</button>' +
      '<button type="button" class="btn" id="keep-completed">Keep it completed</button>' +
      "</div>" +
      '<p id="detail-error" class="error" hidden></p>';
    document.getElementById("keep-completed").onclick = () => openDetail(job || Hub().expandJobs(booking)[0]);
    document.getElementById("confirm-undo").onclick = () => saveLegStatus(booking, job, "undo");
  }

  async function saveLegStatus(booking, job, action) {
    if (saving) return;
    const leg = job && job.leg === "return" ? "return" : "outbound";
    const actor = auth && auth.currentUser && auth.currentUser.uid;
    const decision = action === "undo"
      ? Hub().reopenUpdate(booking, leg, actor)
      : Hub().completionUpdate(booking, leg, actor, "");
    const err = document.getElementById("detail-error");
    const button = document.getElementById(action === "undo" ? "confirm-undo" : "confirm-complete");
    if (!decision.ok) {
      setError(err, decision.error);
      return;
    }
    saving = true;
    if (button) button.disabled = true;
    try {
      if (!preview && db) {
        const payload = Object.assign({}, decision.update, {
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        if (decision.completedAtField) {
          payload[decision.completedAtField] = firebase.firestore.FieldValue.serverTimestamp();
        }
        if (action === "undo") {
          payload[leg + "CompletionUndoneAt"] = firebase.firestore.FieldValue.serverTimestamp();
          const auditId = "undo-" + leg + "-" + decision.update.revision;
          const batch = db.batch();
          batch.update(db.collection("bookings").doc(booking.id), payload);
          batch.set(db.collection("bookings").doc(booking.id).collection("audit").doc(auditId), {
            action: "leg_completion_undone",
            leg: leg,
            actorUid: actor || "",
            actorEmail: auth.currentUser && auth.currentUser.email || "",
            at: firebase.firestore.FieldValue.serverTimestamp(),
            previousStatus: decision.previousStatus,
            nextStatus: decision.nextStatus,
          });
          await batch.commit();
        } else {
          await db.collection("bookings").doc(booking.id).update(payload);
        }
      }
      replaceBooking(Hub().applyStatusUpdate(booking, decision.update));
      setError(errorEl, "");
      statusEl.textContent = action === "undo" ? "Completion undone." : "Marked as completed.";
      show(statusEl, true);
      closeSheet();
    } catch (error) {
      replaceBooking(booking);
      const conflict = /revision|another session|failed-precondition/i.test(String(error && error.message || ""));
      setError(err, conflict
        ? "The office saved this trip first. The status on this screen is unchanged. Reload and try again."
        : "Could not save the status. This trip is still " + (decision.previousLabel || "unchanged") + ". Try again.");
      if (button) button.disabled = false;
    } finally {
      saving = false;
    }
  }

  function confirmCancel(booking, job) {
    sheetCard.innerHTML =
      "<h2>Cancel this job?</h2>" +
      "<p>It stays on the record and disappears from the live list for everyone.</p>" +
      '<div class="actions">' +
      '<button type="button" class="btn btn-danger" id="confirm-cancel">Confirm cancel</button>' +
      '<button type="button" class="btn" id="keep-job">Keep job</button>' +
      "</div>" +
      '<p id="detail-error" class="error" hidden></p>';
    document.getElementById("keep-job").onclick = () => openDetail(job || expandJobs(booking)[0]);
    document.getElementById("confirm-cancel").onclick = async () => {
      if (saving) return;
      saving = true;
      const button = document.getElementById("confirm-cancel");
      if (button) button.disabled = true;
      try {
        const payload = {
          status: "cancelled",
          adminStatus: "cancelled",
          customerStatus: "cancelled",
          outboundStatus: booking.outboundStatus === "completed" ? "completed" : "cancelled",
          cancelledAt: new Date().toISOString(),
          cancelledByUid: auth.currentUser && auth.currentUser.uid,
          updatedByUid: auth.currentUser && auth.currentUser.uid,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
          revision: Number(booking.revision || 0) + 1,
          previousDriverId: booking.driverId || "",
          previousReturnDriverId: booking.returnDriverId || "",
          previousVehicleId: booking.vehicleId || "",
          previousReturnVehicleId: booking.returnVehicleId || "",
          driverId: "",
          returnDriverId: "",
          vehicleId: "",
          returnVehicleId: "",
        };
        if (booking.returnStatus) payload.returnStatus = booking.returnStatus === "completed" ? "completed" : "cancelled";
        await db.collection("bookings").doc(booking.id).update(payload);
        setError(statusEl, "");
        statusEl.textContent = "Job cancelled.";
        show(statusEl, true);
        closeSheet();
      } catch (err) {
        setError(document.getElementById("detail-error"), err.message || "Could not cancel.");
        if (button) button.disabled = false;
      } finally {
        saving = false;
      }
    };
  }

  function openForm(booking) {
    if (booking && isCompleted(booking)) {
      setError(statusEl, "Completed jobs can only be corrected by the office.");
      show(statusEl, true);
      return;
    }
    const draft = booking ? draftFromBooking(booking) : Object.assign(emptyDraft(), loadDraft());
    editingId = booking ? booking.id : null;
    const places = Array.from(
      new Set(
        bookings
          .flatMap((row) => [textOf(row, ["pickupLocation", "pickup"]), textOf(row, ["destination"])])
          .filter(Boolean)
      )
    ).slice(0, 40);
    sheetCard.innerHTML =
      "<h2>" +
      (booking ? "Edit job" : "Add job") +
      "</h2>" +
      '<form id="job-form">' +
      '<div class="row"><label>Pickup date<input type="date" name="pickupDate" required value="' +
      draft.pickupDate +
      '"></label>' +
      '<label>Pickup time<input type="time" name="pickupTime" required value="' +
      draft.pickupTime +
      '"></label></div>' +
      '<label>Pickup location<input name="pickupLocation" list="job-places" required value="' +
      escapeHtml(draft.pickupLocation) +
      '" autocomplete="street-address"></label>' +
      '<label>Drop off location<input name="destination" list="job-places" required value="' +
      escapeHtml(draft.destination) +
      '" autocomplete="street-address"></label>' +
      '<label>Customer name<input name="hirerName" required value="' +
      escapeHtml(draft.hirerName) +
      '" autocomplete="name"></label>' +
      '<label>Contact number<input name="hirerPhone" type="tel" inputmode="tel" required value="' +
      escapeHtml(draft.hirerPhone) +
      '" autocomplete="tel"></label>' +
      '<label>Amount to charge (£)<input name="actualFare" type="number" inputmode="decimal" min="0" step="0.01" value="' +
      escapeHtml(draft.actualFare || "") +
      '"' +
      (booking && !isOfficeUser() ? " readonly" : "") +
      "></label>" +
      (booking && !isOfficeUser()
        ? '<p class="muted">The agreed fare can only be corrected by the office.</p>'
        : "") +
      (booking && booking.vehicleType === "executive" && booking.executiveAvailability !== "accepted"
        ? '<p class="job-notes">Executive Car is the category requested. It is not an allocated car. This request is awaiting availability confirmation.</p>'
        : "") +
      '<fieldset class="vehicle"><legend>Vehicle</legend>' +
      (draft.vehicleType === "executive" ? VEHICLES.concat([{ value: "executive", label: "Executive Car" }]) : VEHICLES).map(
        (row) =>
          '<label><input type="radio" name="vehicleType" value="' +
          row.value +
          '"' +
          (draft.vehicleType === row.value ? " checked" : "") +
          "> " +
          row.label +
          "</label>"
      ).join("") +
      "</fieldset>" +
      '<p id="form-error" class="error" hidden></p>' +
      '<button type="submit" class="btn btn-primary">' +
      (booking ? "Save changes" : "Add job") +
      "</button>" +
      '<button type="button" class="btn" id="close-form" style="width:100%;margin-top:0.5rem">Close</button>' +
      '<p class="muted">If you close this, the details stay until you add the job.</p>' +
      '<datalist id="job-places">' +
      places.map((place) => '<option value="' + escapeHtml(place) + '"></option>').join("") +
      "</datalist></form>";
    show(sheet, true);
    const form = document.getElementById("job-form");
    document.getElementById("close-form").onclick = () => {
      if (!booking) saveDraft(readForm(form));
      closeSheet();
    };
    form.addEventListener("input", () => {
      if (!booking) saveDraft(readForm(form));
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      saveJob(readForm(form), booking);
    });
  }

  function readForm(form) {
    const data = new FormData(form);
    return {
      pickupDate: String(data.get("pickupDate") || ""),
      pickupTime: String(data.get("pickupTime") || ""),
      pickupLocation: String(data.get("pickupLocation") || "").trim(),
      destination: String(data.get("destination") || "").trim(),
      hirerName: String(data.get("hirerName") || "").trim(),
      hirerPhone: String(data.get("hirerPhone") || "").trim(),
      vehicleType: String(data.get("vehicleType") || "standard"),
      actualFare: String(data.get("actualFare") || "").trim(),
    };
  }

  async function saveJob(draft, existing) {
    if (saving) return;
    const err = document.getElementById("form-error");
    if (!draft.pickupDate || !draft.pickupTime || !draft.pickupLocation || !draft.destination || !draft.hirerName || !draft.hirerPhone) {
      setError(err, "Fill in every field.");
      return;
    }
    saving = true;
    const submit = document.querySelector("#job-form button[type='submit']");
    if (submit) submit.disabled = true;
    const pickupIso = fromDateAndTime(draft.pickupDate, draft.pickupTime);
    const actor = auth.currentUser && auth.currentUser.uid;
    const fare = money(draft.actualFare);
    const executiveHeld = draft.vehicleType === "executive" && (!existing || existing.executiveAvailability !== "accepted");
    const fareLocked = Boolean(existing && existing.id) && !isOfficeUser();
    const fareFields = fareLocked || executiveHeld || fare == null ? {} : { actualFare: fare };
    try {
      if (existing && existing.id) {
        if (isCompleted(existing)) {
          setError(err, "Completed jobs can only be corrected by the office.");
          saving = false;
          if (submit) submit.disabled = false;
          return;
        }
        const nextStatus = executiveHeld
          ? existing.status === "cancelled" || existing.status === "completed"
            ? existing.status
            : "pending"
          : existing.status === "cancelled"
            ? "cancelled"
            : existing.status === "completed"
              ? "completed"
              : existing.status === "pending"
                ? "pending"
                : "confirmed";
        await db.collection("bookings").doc(existing.id).update(
          Object.assign(
            {
              pickupTime: pickupIso,
              dateTime: pickupIso,
              pickupLocation: draft.pickupLocation,
              destination: draft.destination,
              hirerName: draft.hirerName,
              hirerPhone: draft.hirerPhone,
              vehicleType: draft.vehicleType,
              status: nextStatus,
              updatedByUid: actor,
              updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
              revision: Number(existing.revision || 0) + 1,
            },
            fareFields
          )
        );
      } else {
        await db.collection("bookings").add(
          Object.assign(
            {
              bookingNumber: bookingNumber(),
              dateTime: pickupIso,
              pickupTime: pickupIso,
              pickupLocation: draft.pickupLocation,
              destination: draft.destination,
              hirerName: draft.hirerName,
              hirerPhone: draft.hirerPhone,
              hirerAddress: "",
              bookingMethod: "telephone",
              bookingType: "one_way",
              vehicleType: draft.vehicleType,
              status: executiveHeld ? "pending" : "confirmed",
              revision: 1,
              ...(executiveHeld
                ? {
                    serviceType: "executive",
                    executiveAvailability: "awaiting_confirmation",
                    customerStatus: "awaiting_availability",
                    adminStatus: "awaiting_availability",
                  }
                : {}),
              source: "family",
              createdByUid: actor,
              updatedByUid: actor,
              createdAt: firebase.firestore.FieldValue.serverTimestamp(),
              updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
            },
            fareFields
          )
        );
        sessionStorage.removeItem(DRAFT_KEY);
      }
      statusEl.textContent = existing ? "Job updated." : "Job added.";
      show(statusEl, true);
      closeSheet();
    } catch (error) {
      setError(err, "Could not save. Your changes are still on this screen.");
      if (submit) submit.disabled = false;
    } finally {
      saving = false;
    }
  }

  function clearHubSession() {
    sessionEpoch += 1;
    if (window.SpiresPrivateDriver) window.SpiresPrivateDriver.stop();
    if (unsub) unsub();
    unsub = null;
    directoryUnsubs.forEach(function (stop) { if (typeof stop === "function") stop(); });
    directoryUnsubs = [];
    bookings = [];
    drivers = [];
    vehicles = [];
    loaded = false;
    lastUpdate = null;
    offline = false;
    hubRole = "";
    jobList.innerHTML = "";
    nextJobEl.innerHTML = "";
    sheetCard.replaceChildren();
    show(sheet, false);
    sessionStorage.removeItem(DRAFT_KEY);
    sessionStorage.removeItem("spires_driver_hub_filter");
    driverFilter = "";
    setError(errorEl, "");
    setError(statusEl, "");
    const identity = document.getElementById("hub-identity");
    if (identity) identity.textContent = "";
    const ownerEmail = document.getElementById("owner-email");
    const ownerPassword = document.getElementById("owner-password");
    if (ownerEmail) ownerEmail.value = "";
    if (ownerPassword) ownerPassword.value = "";
    if (pinInput) pinInput.value = "";
  }

  function paintIdentity(role, detail) {
    hubRole = role;
    const identity = document.getElementById("hub-identity");
    if (identity) identity.textContent = detail;
    const settlements = document.getElementById("settlements-view");
    if (settlements) settlements.hidden = role !== "driver";
    const addJob = document.getElementById("add-job");
    if (addJob) addJob.hidden = role === "driver";
  }

  async function leaveHub(switchAccount) {
    const driver = hubRole === "driver";
    if (driver && !window.confirm("Sign out of this driver session? You may need a new enrolment code from the office.")) return;
    if (!driver && switchAccount && !window.confirm("Switch account? Unsaved drafts on this phone will be cleared.")) return;
    clearHubSession();
    if (auth) await auth.signOut();
    showApp(false);
    paintSignInHelp();
  }

  function listenDirectory(name, assign) {
    const epoch = sessionEpoch;
    const stop = db.collection(name).onSnapshot(function (snap) {
      if (epoch !== sessionEpoch) return;
      assign(snap.docs.map(function (doc) { return Object.assign({ id: doc.id }, doc.data()); }));
      if (loaded) renderList();
    }, function () {
      if (epoch !== sessionEpoch) return;
      if (loaded) renderList();
    });
    directoryUnsubs.push(stop);
  }

  function listenFamilyJobs() {
    if (unsub) unsub();
    const epoch = sessionEpoch;
    const load = async function () {
      try {
        const list = firebase.app().functions("us-central1").httpsCallable("listFamilyJobs");
        const result = await list({});
        if (epoch !== sessionEpoch) return;
        bookings = (result.data && result.data.bookings) || [];
        loaded = true;
        lastUpdate = new Date();
        offline = false;
        setError(errorEl, "");
        show(retryEl, false);
        renderList();
      } catch (error) {
        const code = error && error.code;
        if (code === "permission-denied" || code === "unauthenticated") {
          setError(errorEl, "Could not load jobs. Sign in again with the PIN.");
          await auth.signOut();
          showApp(false);
          return;
        }
        offline = true;
        setError(errorEl, lastUpdate ? "Could not update. Showing the last successful load." : "Could not load jobs. Check the connection and try again.");
        show(retryEl, true);
        show(loadingEl, false);
      }
    };
    load();
    const timer = setInterval(load, 15000);
    unsub = function () { clearInterval(timer); };
  }

  function listenBookings() {
    if (unsub) unsub();
    const epoch = sessionEpoch;
    unsub = db.collection("bookings").orderBy("createdAt", "desc").onSnapshot(
      (snap) => {
        if (epoch !== sessionEpoch) return;
        bookings = snap.docs.map((doc) => Object.assign({ id: doc.id }, doc.data()));
        loaded = true;
        lastUpdate = new Date();
        offline = false;
        setError(errorEl, "");
        show(retryEl, false);
        renderList();
      },
      async (error) => {
        const code = error && error.code;
        if (code === "permission-denied" || code === "unauthenticated") {
          setError(errorEl, "Could not load jobs. Sign in again with the PIN.");
          await auth.signOut();
          showApp(false);
          return;
        }
        offline = true;
        setError(errorEl, lastUpdate ? "Could not update. Showing the last successful load." : "Could not load jobs. Check the connection and try again.");
        show(retryEl, true);
        show(loadingEl, false);
      }
    );
  }

  async function deviceStillValid(user) {
    const token = await user.getIdTokenResult();
    if (!token.claims.familyJobs) return false;
    const snap = await db.collection("familyDevices").doc(user.uid).get();
    if (!snap.exists) return false;
    const data = snap.data() || {};
    if (data.enabled === false) return false;
    const expires = toDate(data.expiresAt);
    return !expires || expires.getTime() > Date.now();
  }

  function showApp(on) {
    show(pinScreen, !on);
    show(appScreen, on);
    const attention = document.getElementById("attention-view");
    if (attention) attention.hidden = !on || !isOfficeUser();
    const settlements = document.getElementById("settlements-view");
    if (settlements && hubRole !== "driver") settlements.hidden = true;
  }

  pinForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setError(pinError, "");
    pinSubmit.disabled = true;
    try {
      await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
      if (auth.currentUser) {
        clearHubSession();
        await auth.signOut();
      }
      if (document.getElementById("access-kind").value === "owner") {
        await auth.signInWithEmailAndPassword(
          String(document.getElementById("owner-email").value || "").trim(),
          String(document.getElementById("owner-password").value || "")
        );
      } else {
        const signIn = document.getElementById("access-kind").value === "driver"
          ? firebase.app().functions("us-central1").httpsCallable("unlockDriverJobs") : unlock;
        const result = await signIn({
          pin: pinInput.value,
          userAgent: navigator.userAgent,
        });
        await auth.signInWithCustomToken(result.data.token);
        pinInput.value = "";
      }
    } catch (error) {
      setError(pinError, error.message || "Could not unlock.");
    } finally {
      pinSubmit.disabled = false;
    }
  });

  function setView(next) {
    if (next === "attention" && !isOfficeUser()) next = "upcoming";
    view = next;
    document.querySelectorAll("[data-view]").forEach((row) => {
      const active = row.getAttribute("data-view") === view;
      row.classList.toggle("is-active", active);
      row.setAttribute("aria-current", active ? "page" : "false");
    });
    renderList();
  }

  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => setView(button.getAttribute("data-view")));
  });

  retryEl.addEventListener("click", () => {
    show(retryEl, false);
    show(loadingEl, true);
    if (isOfficeUser()) listenBookings();
    else listenFamilyJobs();
  });

  document.getElementById("add-job").addEventListener("click", () => openForm(null));
  const signOutBtn = document.getElementById("sign-out");
  const switchBtn = document.getElementById("switch-account");
  if (signOutBtn) signOutBtn.addEventListener("click", function () { void leaveHub(false); });
  if (switchBtn) switchBtn.addEventListener("click", function () { void leaveHub(true); });
  if (driverFilterEl) {
    driverFilterEl.addEventListener("change", function () {
      driverFilter = driverFilterEl.value;
      sessionStorage.setItem("spires_driver_hub_filter", driverFilter);
      renderList();
    });
  }
  window.addEventListener("offline", function () {
    offline = true;
    paintConnection();
  });
  window.addEventListener("online", function () {
    offline = false;
    paintConnection();
  });

  function bootPreview() {
    const sample = Hub().previewBundle();
    bookings = sample.bookings;
    drivers = sample.drivers;
    vehicles = sample.vehicles;
    nowFn = function () { return sample.now; };
    loaded = true;
    paintIdentity("family", "Preview · Family jobs");
    showApp(true);
    setView("upcoming");
  }

  if (preview) {
    bootPreview();
  } else auth.onAuthStateChanged(async (user) => {
    const epoch = ++sessionEpoch;
    if (unsub) unsub();
    unsub = null;
    directoryUnsubs.forEach(function (stop) { if (typeof stop === "function") stop(); });
    directoryUnsubs = [];
    if (window.SpiresPrivateDriver) window.SpiresPrivateDriver.stop();
    if (!user) {
      clearHubSession();
      showApp(false);
      return;
    }
    try {
      const accessToken = await user.getIdTokenResult();
      if (epoch !== sessionEpoch) return;
      if (accessToken.claims.driverJobs === true) {
        paintIdentity("driver", "Individual driver · assigned trips");
        showApp(true);
        window.SpiresPrivateDriver.start(auth, firebase.app().functions("us-central1"));
        return;
      }
      if (isOfficeUser()) {
        paintIdentity("office", "Office quotations · " + String(user.email || "authorised office"));
        showApp(true);
        listenBookings();
        listenDirectory("drivers", function (rows) { drivers = rows; });
        listenDirectory("vehicles", function (rows) { vehicles = rows; });
        return;
      }
      const ok = await deviceStillValid(user);
      if (epoch !== sessionEpoch) return;
      if (!ok) {
        await auth.signOut();
        return;
      }
      paintIdentity("family", "Family jobs · shared PIN session");
      showApp(true);
      listenFamilyJobs();
      listenDirectory("drivers", function (rows) { drivers = rows; });
      listenDirectory("vehicles", function (rows) { vehicles = rows; });
      preparePush();
    } catch {
      await auth.signOut();
    }
  });

  function setPushNote(message) {
    if (!pushNote) return;
    pushNote.textContent = message || "";
    show(pushNote, Boolean(message));
  }

  function iosPhone() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent);
  }

  function standaloneApp() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }

  function urlBase64ToUint8Array(value) {
    const padding = "=".repeat((4 - (value.length % 4)) % 4);
    const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64);
    const output = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
    return output;
  }

  async function syncPushSubscription() {
    const result = await pushKey({});
    const publicKey = result.data && result.data.publicKey;
    if (!publicKey) {
      setPushNote("Job alerts are not ready yet.");
      return;
    }
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await savePush({ subscription: subscription.toJSON() });
    if (pushAllow) show(pushAllow, false);
    setPushNote("Job alerts are on. This phone can receive them when the app is closed.");
  }

  async function preparePush() {
    if (!pushAllow) return;
    if (iosPhone() && !standaloneApp()) {
      show(pushAllow, false);
      setPushNote("On an iPhone, add Spires Driver Hub to the home screen first. Alerts can then arrive when the app is closed.");
      return;
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
    if (Notification.permission === "denied") {
      show(pushAllow, false);
      setPushNote("Job alerts are blocked on this phone. Allow notifications for Spires Driver Hub in the phone settings.");
      savePush({ subscription: null }).catch(function () { return undefined; });
      return;
    }
    if (Notification.permission === "granted") {
      try {
        await syncPushSubscription();
      } catch (error) {
        setPushNote("Job alerts could not be turned on.");
      }
      return;
    }
    show(pushAllow, true);
    setPushNote("Allow job alerts to hear about a new job, a change, or a pickup in the next hour when the app is closed.");
  }

  if (pushAllow) {
    pushAllow.addEventListener("click", async function () {
      pushAllow.disabled = true;
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setPushNote("Job alerts stay off until this phone allows them.");
          return;
        }
        await syncPushSubscription();
      } catch (error) {
        setPushNote("Job alerts could not be turned on.");
      } finally {
        pushAllow.disabled = false;
      }
    });
  }

  if (!preview && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/office-jobs-sw.js", { scope: "/office-jobs" }).catch(() => undefined);
  }
})();
