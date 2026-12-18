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

  const pinScreen = document.getElementById("pin-screen");
  const appScreen = document.getElementById("app-screen");
  const pinForm = document.getElementById("pin-form");
  pinForm.insertAdjacentHTML("afterbegin", '<label for="access-kind">Sign in as</label><select id="access-kind"><option value="driver">Driver, assigned trips only</option><option value="office">Office / existing family access</option></select>');
  const pinInput = document.getElementById("pin-input");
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
    return Boolean(booking.returnPickupTime || booking.returnDateTime);
  }

  function returnPickupDate(booking) {
    return toDate(booking.returnPickupTime || booking.returnDateTime);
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
    const pad = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function hm(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function fromDateAndTime(date, time) {
    const parsed = new Date(date + "T" + time);
    return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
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
    const set = job.pickup ? " Pickup time now set." : " Return time to be confirmed.";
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

  function paymentMarkup(collect) {
    const lines = collect && collect.lines;
    if (!lines || !lines.length) {
      return '<p class="pay-line">' + escapeHtml((collect && (collect.title || collect.text)) || "") + "</p>";
    }
    return '<div class="pay-block">' + lines.map(function (line) {
      return '<p class="pay-line' + (line.prominent ? " pay-prominent" : "") + '"><span>' + escapeHtml(line.label) + "</span> " + escapeHtml(line.value) + "</p>";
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
    return (
      (prominent ? '<p class="next-kicker">' + escapeHtml(Hub().nextTitle(driverFilter)) + "</p>" : "") +
      '<p class="job-date">' + escapeHtml(viewModel.date) + "</p>" +
      (viewModel.legLabel ? '<p class="leg-label">' + escapeHtml(viewModel.legLabel) + "</p>" : "") +
      '<p class="' + (prominent ? "next-time" : "job-time") + '"><strong>' + escapeHtml(viewModel.time) + "</strong></p>" +
      (viewModel.timeNote ? '<p class="time-note">' + escapeHtml(viewModel.timeNote) + "</p>" : "") +
      '<p class="next-remain' + (viewModel.overdue ? " is-overdue" : "") + '">' + escapeHtml(viewModel.remaining) + "</p>" +
      '<p class="place place-pickup"><span>Pickup</span><span class="place-address">' + escapeHtml(viewModel.pickup) + "</span></p>" +
      '<p class="place place-dropoff"><span>Drop-off</span><span class="place-address">' + escapeHtml(viewModel.destination) + "</span></p>" +
      (viewModel.meetingInstructions ? '<p class="meta">Meeting: ' + escapeHtml(viewModel.meetingInstructions) + "</p>" : "") +
      '<p class="who"><strong>' + escapeHtml(viewModel.customer) + "</strong>" +
      (viewModel.billingAccount ? '<br><span class="meta">Bill to: ' + escapeHtml(viewModel.billingAccount) + "</span>" : "") +
      "</p>" +
      '<p class="who"><strong>' + escapeHtml(viewModel.driverName) + "</strong> · " + escapeHtml(viewModel.registration) + "</p>" +
      '<p class="meta">' + escapeHtml(viewModel.passengers) + " · " + escapeHtml(viewModel.luggage) +
      (viewModel.extraStops ? " · " + escapeHtml(viewModel.extraStops) : "") + "</p>" +
      identityMarkup(viewModel) +
      paymentMarkup(viewModel.collect) +
      '<p class="meta">' + escapeHtml(viewModel.allocation.label) + "</p>" +
      badgeMarkup(viewModel.badges) +
      (viewModel.warning ? '<p class="warning">' + escapeHtml(viewModel.warning) + "</p>" : "") +
      (viewModel.summary ? '<p class="summary">' + escapeHtml(viewModel.summary) + "</p>" : "") +
      (viewModel.mapLink ? '<p class="meta"><a href="' + escapeHtml(viewModel.mapLink) + '" target="_blank" rel="noreferrer">Open map</a></p>' : "") +
      (prominent ? "" : '<p class="job-open">Open job</p>')
    );
  }

  function renderList() {
    paintConnection();
    paintDriverFilter();
    const now = nowFn();
    const upcoming = loaded ? Hub().nextJourney(bookings, now, driverFilter) : null;
    const rows = loaded
      ? Hub().selectJobs(bookings, view, now, driverFilter).filter(function (job) {
        return !(upcoming && job.booking.id === upcoming.booking.id && job.leg === upcoming.leg);
      })
      : [];
    nextJobEl.hidden = false;
    nextJobEl.innerHTML = "";
    if (!loaded) {
      nextJobEl.innerHTML = "";
    } else if (!upcoming) {
      nextJobEl.innerHTML = '<div class="empty"><strong>' + escapeHtml(Hub().nextTitle(driverFilter)) + '</strong><p>No unfinished journey matches this driver.</p></div>';
    } else {
      const heroModel = Hub().presentJob(upcoming, lists(), now);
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
    const groups = Hub().groupJobs(rows, now);
    jobList.innerHTML = "";
    groups.forEach(function (group) {
      const section = document.createElement("section");
      const heading = document.createElement("h2");
      heading.className = "day-label";
      heading.textContent = group.label;
      section.appendChild(heading);
      group.jobs.forEach(function (job) {
        const model = Hub().presentJob(job, lists(), now);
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
    };
    emptyEl.textContent = !upcoming && rows.length === 0 ? "No jobs in this view." : (emptyCopy[view] || "No jobs in this view.");
    show(loadingEl, !loaded);
    show(emptyEl, loaded && rows.length === 0);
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
    return (location ? "<p>Collection point: " + escapeHtml(location) + "</p>" : "") +
      (assistance ? "<p>Assistance requested, subject to confirmation: " + escapeHtml(assistance) + "</p>" : "") +
      "<p>" + escapeHtml(proposal.preview) + "</p>" +
      (hire ? "<p" + (hire.warning ? ' class="warning"' : "") + ">" + escapeHtml(hire.preview) + "</p>" : "") +
      '<div class="actions">' + marks.map(function (row) {
        if (booking[row[0]]) {
          return '<p class="action-done">' + escapeHtml(row[1]) + " recorded</p>";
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

  async function saveWaitingMark(booking, job, field, button) {
    if (saving || !field) return;
    const err = document.getElementById("detail-error");
    if (booking[field]) {
      setError(err, waitingLabel(field) + " is already recorded. Ask the office to correct the time.");
      return;
    }
    saving = true;
    const buttons = sheetCard.querySelectorAll("[data-waiting]");
    const previous = button ? button.textContent : "";
    buttons.forEach(function (row) { row.disabled = true; });
    if (button) button.textContent = "Saving…";
    try {
      const revision = Number(booking.revision || 0) + 1;
      const when = new Date().toISOString();
      if (!preview && db) {
        await db.collection("bookings").doc(booking.id).update({
          [field]: firebase.firestore.FieldValue.serverTimestamp(),
          revision: revision,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      }
      const next = Object.assign({}, booking, { revision: revision });
      next[field] = when;
      replaceBooking(next);
      statusEl.textContent = waitingLabel(field) + " recorded. No customer message is sent from this action.";
      statusEl.className = "ok";
      show(statusEl, true);
      openDetail(Object.assign({}, job, { booking: next }));
    } catch (error) {
      setError(err, "Could not save this time. The trip is unchanged. Try again.");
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
    const navigate = viewModel.mapLink || mapsHref(job.pickupRecorded ? job.pickupLocation : "", place);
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
      (viewModel.canComplete
        ? '<div class="actions"><button type="button" class="btn btn-primary" id="mark-complete">Mark job completed</button></div>'
        : "") +
      (viewModel.statusLabel === "Completed" && isOfficeUser()
        ? '<div class="actions"><button type="button" class="btn" id="undo-complete">Undo completion</button></div>'
        : "") +
      '<div class="actions">' +
      (navigate ? '<a class="btn btn-primary" href="' + navigate + '" target="_blank" rel="noreferrer">Navigate</a>' : "") +
      (call ? '<a class="btn" href="' + call + '">Call</a>' : "") +
      (wa ? '<a class="btn" href="' + wa + '" target="_blank" rel="noreferrer">WhatsApp</a>' : "") +
      '<button type="button" class="btn" id="close-detail">Close</button>' +
      "</div>" +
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
      waitingMarkup(booking, job) +
      "</section>" +
      '<section class="detail-block"><h3>Driver notes</h3>' +
      (viewModel.summary ? "<p>" + escapeHtml(viewModel.summary) + "</p>" : "") +
      notes + "</section>" +
      '<details class="more-actions"><summary>More actions</summary><div class="actions">' +
      '<button type="button" class="btn" id="edit-job">Edit</button>' +
      '<button type="button" class="btn btn-danger" id="cancel-job">Cancel job</button>' +
      "</div></details>" +
      '<p id="detail-error" class="error" hidden></p>';
    show(sheet, true);
    document.getElementById("close-detail").onclick = closeSheet;
    document.getElementById("edit-job").onclick = () => openForm(booking);
    document.getElementById("cancel-job").onclick = () => confirmCancel(booking, job);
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

  function isOfficeUser() {
    const email = auth && auth.currentUser && String(auth.currentUser.email || "").toLowerCase();
    return email === "hashim@spires.com" || email === "spirestaxis24@gmail.com";
  }

  function replaceBooking(next) {
    bookings = bookings.map(function (row) { return row.id === next.id ? next : row; });
    renderList();
  }

  function confirmComplete(booking, job) {
    const leg = job && job.leg === "return" ? "return" : "outbound";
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
    if (["collected", "partly_collected"].includes(paymentOutcome) && !(amountPence > 0)) {
      setError(err, "Enter the amount collected.");
      return;
    }
    saving = true;
    if (button) button.disabled = true;
    try {
      if (preview) {
        const decision = Hub().completionUpdate(booking, leg, "preview");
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
      : Hub().completionUpdate(booking, leg, actor);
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
          cancelledAt: new Date().toISOString(),
          cancelledByUid: auth.currentUser && auth.currentUser.uid,
          updatedByUid: auth.currentUser && auth.currentUser.uid,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
          revision: Number(booking.revision || 0) + 1,
        };
        if (booking.uid) payload.customerStatus = "cancelled";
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
      '"></label>' +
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
    const fareFields = executiveHeld || fare == null ? {} : { actualFare: fare };
    try {
      if (existing && existing.id) {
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

  function listenDirectory(name, assign) {
    db.collection(name).onSnapshot(function (snap) {
      assign(snap.docs.map(function (doc) { return Object.assign({ id: doc.id }, doc.data()); }));
      if (loaded) renderList();
    }, function () {
      if (loaded) renderList();
    });
  }

  function listenBookings() {
    if (unsub) unsub();
    unsub = db.collection("bookings").orderBy("createdAt", "desc").onSnapshot(
      (snap) => {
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
  }

  pinForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setError(pinError, "");
    pinSubmit.disabled = true;
    try {
      const signIn = document.getElementById("access-kind").value === "driver"
        ? firebase.app().functions("us-central1").httpsCallable("unlockDriverJobs") : unlock;
      const result = await signIn({
        pin: pinInput.value,
        userAgent: navigator.userAgent,
      });
      await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
      await auth.signInWithCustomToken(result.data.token);
      pinInput.value = "";
    } catch (error) {
      setError(pinError, error.message || "Could not unlock.");
    } finally {
      pinSubmit.disabled = false;
    }
  });

  function setView(next) {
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
    listenBookings();
  });

  document.getElementById("add-job").addEventListener("click", () => openForm(null));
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
    showApp(true);
    setView("upcoming");
  }

  if (preview) {
    bootPreview();
  } else auth.onAuthStateChanged(async (user) => {
    if (!user) {
      if (window.SpiresPrivateDriver) window.SpiresPrivateDriver.stop();
      if (unsub) unsub();
      showApp(false);
      return;
    }
    try {
      const accessToken = await user.getIdTokenResult();
      if (accessToken.claims.driverJobs === true) {
        showApp(true);
        window.SpiresPrivateDriver.start(auth, firebase.app().functions("us-central1"));
        return;
      }
      const ok = await deviceStillValid(user);
      if (!ok) {
        await auth.signOut();
        return;
      }
      showApp(true);
      listenBookings();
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
