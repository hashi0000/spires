(function () {
  var form = document.getElementById("booking-form");
  if (!form || form.getAttribute("data-enquiry") === "business") return;

  var endpoint = (location.hostname === "127.0.0.1" || location.hostname === "localhost")
    ? "http://127.0.0.1:5001/demo-spires/us-central1/submitWebsiteQuote"
    : "https://us-central1-spires-taxis.cloudfunctions.net/submitWebsiteQuote";
  var officePhone = "07776 897772";
  var contactMessage = "Please provide a phone number or email address so we can respond to your request. You can also call us on " + officePhone + ".";
  var journey = document.getElementById("journey");
  var returnFields = document.getElementById("return-fields");
  var airport = document.getElementById("airport-collection");
  var flightFields = document.getElementById("flight-fields");
  var returnAirport = document.getElementById("return-airport");
  var returnFlight = document.getElementById("return-flight-field");
  var airportNote = document.getElementById("airport-note");
  var passengers = document.getElementById("passengers");
  var contactError = document.getElementById("contact-error");
  var status = document.getElementById("booking-status");
  var result = document.getElementById("booking-result");
  var termsError = document.getElementById("terms-agreement-error");
  var heardAbout = document.getElementById("heard-about");
  var heardAboutDetail = document.getElementById("heard-about-detail");

  function today() {
    var now = new Date();
    var month = String(now.getMonth() + 1).padStart(2, "0");
    var day = String(now.getDate()).padStart(2, "0");
    return now.getFullYear() + "-" + month + "-" + day;
  }

  function show(node, on) {
    if (node) node.hidden = !on;
  }

  function selectedVehicle() {
    var chosen = form.querySelector("input[name='vehicleType']:checked");
    return chosen ? chosen.value : "";
  }

  function leadRouteCategory() {
    var path = String(window.location.pathname || "").toLowerCase();
    var pickup = String((form.elements.pickup && form.elements.pickup.value) || "").toLowerCase();
    var destination = String((form.elements.destination && form.elements.destination.value) || "").toLowerCase();
    var text = path + " " + pickup + " " + destination;
    if (/heathrow|\blhr\b|8-seater|8_seater/.test(text)) return "heathrow";
    if (/gatwick|\blgw\b/.test(text)) return "gatwick";
    if (/stansted|\bstn\b/.test(text)) return "stansted";
    if (/luton|\bltn\b/.test(text)) return "luton";
    if (/birmingham|\bbhx\b/.test(text)) return "birmingham";
    if (/london city|\blcy\b/.test(text)) return "london_city";
    if (/bristol|\bbrs\b/.test(text)) return "bristol";
    if (/cotswolds?/.test(text)) return "cotswolds";
    if (/airport|terminal/.test(text)) return "other_airport";
    return "other";
  }

  function leadExtras() {
    var vehicle = selectedVehicle();
    var extras = {
      vehicle_type: vehicle === "standard" || vehicle === "8_seater" || vehicle === "executive" ? vehicle : undefined,
      journey_type: journey && journey.value === "return" ? "return" : "one_way",
      route_category: leadRouteCategory(),
      landing_page: String(window.location.pathname || "").slice(0, 120)
    };
    if (vehicle === "executive") {
      extras.service_type = "executive";
      extras.airport = "heathrow";
    }
    return extras;
  }

  function syncPassengers() {
    if (!passengers) return;
    var type = selectedVehicle();
    var max = type === "8_seater" || type === "executive" ? 8 : 4;
    passengers.max = String(max);
    if (Number(passengers.value) > max) passengers.value = String(max);
    var note = document.getElementById("executive-note");
    if (note) note.hidden = type !== "executive";
  }

  function mirrorReturn() {
    var pickup = document.getElementById("pickup");
    var destination = document.getElementById("destination");
    var returnPickup = document.getElementById("return-pickup");
    var returnDestination = document.getElementById("return-destination");
    if (returnPickup && returnPickup.dataset.edited !== "1" && destination) returnPickup.value = destination.value;
    if (returnDestination && returnDestination.dataset.edited !== "1" && pickup) returnDestination.value = pickup.value;
  }

  function clearCollectionFields(prefix) {
    var names = prefix
      ? ["returnFlightNumber", "returnCollectionLocationKind", "returnCollectionArrangement", "returnCollectionLocation", "returnArrivalDate"]
      : ["flightNumber", "terminal", "collectionLocationKind", "collectionArrangement", "collectionLocation", "arrivalDate"];
    names.forEach(function (name) {
      var field = form.elements[name];
      if (!field) return;
      if (field.tagName === "SELECT") {
        field.value = name.indexOf("Arrangement") >= 0 ? "flight_monitored" : name.indexOf("Kind") >= 0 ? "terminal" : field.value;
        if (name.indexOf("Kind") >= 0) field.value = "terminal";
        if (name.indexOf("Arrangement") >= 0) field.value = "flight_monitored";
      } else {
        field.value = "";
      }
    });
    var ack = form.querySelector(prefix ? "[name='returnFixedTimeAcknowledged']" : "[name='fixedTimeAcknowledged']");
    if (ack) ack.checked = false;
    ["precedingFlight", "travellingIndependently"].forEach(function (name) {
      if (prefix) return;
      if (form.elements[name]) form.elements[name].checked = false;
    });
  }

  function syncRav4Upgrade() {
    var box = document.getElementById("rav4-upgrade");
    var input = document.getElementById("rav4-upgrade-requested");
    var label = document.getElementById("rav4-upgrade-label");
    var standard = selectedVehicle() === "standard";
    show(box, standard);
    if (!standard && input) input.checked = false;
    if (label) {
      label.textContent = journey && journey.value === "return"
        ? "Reserve the RAV4 for £15 extra for both journeys"
        : "Reserve the RAV4 for £10 extra";
    }
  }

  function toggleJourney() {
    var isReturn = journey && journey.value === "return";
    show(returnFields, isReturn);
    if (isReturn) mirrorReturn();
  }

  function syncAssistance() {
    var names = ["assistanceRequested", "walkingAid", "wheelchairCarriage"];
    var note = document.getElementById("assistance-note");
    var detail = document.getElementById("assistance-detail");
    var section = document.getElementById("passenger-assistance");
    var chosen = names.some(function (name) { return form.elements[name] && form.elements[name].checked; }) || Boolean(note && String(note.value || "").trim());
    show(detail, chosen);
    if (section && chosen) section.open = true;
  }

  function collectionCheck(prefix) {
    var on = prefix ? returnAirport && returnAirport.checked && journey && journey.value === "return" : airport && airport.checked;
    if (!on) return "";
    var kindName = prefix ? "returnCollectionLocationKind" : "collectionLocationKind";
    var arrangementName = prefix ? "returnCollectionArrangement" : "collectionArrangement";
    var locationName = prefix ? "returnCollectionLocation" : "collectionLocation";
    var arrivalName = prefix ? "returnArrivalDate" : "arrivalDate";
    var ackName = prefix ? "returnFixedTimeAcknowledged" : "fixedTimeAcknowledged";
    var flightName = prefix ? "returnFlightNumber" : "flightNumber";
    var kind = String((form.elements[kindName] && form.elements[kindName].value) || "terminal");
    var arrangement = kind === "hotel" ? "fixed_time" : String((form.elements[arrangementName] && form.elements[arrangementName].value) || "flight_monitored");
    if (!String((form.elements[locationName] && form.elements[locationName].value) || "").trim()) return "Enter the exact collection location, including the terminal or hotel.";
    if (arrangement === "flight_monitored") {
      if (!String((form.elements[flightName] && form.elements[flightName].value) || "").trim()) return "Flight monitored collection needs the flight number.";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String((form.elements[arrivalName] && form.elements[arrivalName].value) || ""))) return "Flight monitored collection needs the arrival date.";
    }
    if (arrangement === "fixed_time" && !(form.elements[ackName] && form.elements[ackName].checked)) {
      return "Tick the box to confirm this collection time will not be flight monitored.";
    }
    return "";
  }

  function toggleAirport() {
    var outbound = airport && airport.checked;
    var inbound = returnAirport && returnAirport.checked && journey && journey.value === "return";
    if (airport && !outbound) clearCollectionFields("");
    if (returnAirport && !inbound) clearCollectionFields("return");
    show(flightFields, outbound);
    show(returnFlight, inbound);
    show(airportNote, outbound || inbound);
    show(document.getElementById("collection-help"), outbound || inbound);
    var fixed = document.getElementById("fixed-time-note");
    var arrangement = form.elements.collectionArrangement;
    var kind = form.elements.collectionLocationKind;
    show(fixed, outbound && ((kind && kind.value === "hotel") || (arrangement && arrangement.value === "fixed_time")));
    var flightDate = document.getElementById("arrival-date-field");
    show(flightDate, outbound && !(kind && kind.value === "hotel") && !(arrangement && arrangement.value === "fixed_time"));
    var returnKind = form.elements.returnCollectionLocationKind;
    var returnArrangement = form.elements.returnCollectionArrangement;
    var returnFixedOn = inbound && ((returnKind && returnKind.value === "hotel") || (returnArrangement && returnArrangement.value === "fixed_time"));
    show(document.getElementById("return-fixed-time-note"), returnFixedOn);
    show(document.getElementById("return-arrival-date-field"), inbound && !returnFixedOn);
  }

  var dateField = document.getElementById("date");
  var returnDate = document.getElementById("return-date");
  if (dateField) dateField.min = today();
  if (returnDate) returnDate.min = today();
  if (journey) journey.addEventListener("change", function () { toggleJourney(); toggleAirport(); syncRav4Upgrade(); showSohoFare(); });
  ["pickup", "destination"].forEach(function (id) {
    var field = document.getElementById(id);
    if (!field) return;
    field.addEventListener("change", showSohoFare);
    function followOutbound() {
      if (journey && journey.value === "return") {
        mirrorReturn();
        toggleAirport();
      }
    }
    field.addEventListener("input", function () {
      followOutbound();
      showSohoFare();
    });
    field.addEventListener("change", followOutbound);
  });
  ["return-pickup", "return-destination"].forEach(function (id) {
    var field = document.getElementById(id);
    if (!field) return;
    function markEdited() {
      field.dataset.edited = "1";
      if (id === "return-pickup") {
        mirrorReturn();
        toggleAirport();
      }
    }
    field.addEventListener("input", markEdited);
    field.addEventListener("change", markEdited);
  });
  if (airport) airport.addEventListener("change", toggleAirport);
  if (returnAirport) returnAirport.addEventListener("change", toggleAirport);
  ["assistanceRequested", "walkingAid", "wheelchairCarriage"].forEach(function (name) {
    if (form.elements[name]) form.elements[name].addEventListener("change", syncAssistance);
  });
  var assistanceNote = document.getElementById("assistance-note");
  if (assistanceNote) assistanceNote.addEventListener("input", syncAssistance);
  syncAssistance();
  ["collectionLocationKind", "collectionArrangement", "returnCollectionLocationKind", "returnCollectionArrangement"].forEach(function (name) {
    if (form.elements[name]) form.elements[name].addEventListener("change", toggleAirport);
  });
  function toggleHeardAbout() {
    show(heardAboutDetail, Boolean(heardAbout && heardAbout.value === "other"));
  }
  if (heardAbout) heardAbout.addEventListener("change", toggleHeardAbout);
  toggleHeardAbout();
  Array.prototype.forEach.call(form.querySelectorAll("input[name='vehicleType']"), function (input) {
    input.addEventListener("change", function () {
      syncPassengers();
      syncRav4Upgrade();
      if (input.checked && input.value === "executive" && window.SpiresMeasurement && window.SpiresMeasurement.engagement) {
        window.SpiresMeasurement.engagement("executive_option_selected", { service_type: "executive", airport: "heathrow" });
      }
    });
  });
  syncRav4Upgrade();
  var params = new URLSearchParams();
  try { params = new URLSearchParams(window.location.search); } catch (err) { params = new URLSearchParams(); }
  var requestedVehicle = params.get("vehicle") || "";
  var ROUTE_PRESETS = {
    "oxford-to-heathrow": { pickup: "Oxford", destination: "Heathrow Airport", airportCollection: false },
    "heathrow-to-oxford": { pickup: "Heathrow Airport", destination: "Oxford", airportCollection: true },
    "oxford-to-gatwick": { pickup: "Oxford", destination: "Gatwick Airport", airportCollection: false },
    "gatwick-to-oxford": { pickup: "Gatwick Airport", destination: "Oxford", airportCollection: true },
    "oxford-to-stansted": { pickup: "Oxford", destination: "Stansted Airport", airportCollection: false },
    "stansted-to-oxford": { pickup: "Stansted Airport", destination: "Oxford", airportCollection: true },
    "oxford-to-luton": { pickup: "Oxford", destination: "Luton Airport", airportCollection: false },
    "oxfordshire-to-heathrow": { pickup: "Oxfordshire", destination: "Heathrow Airport", airportCollection: false }
  };
  function applyRoutePrefill() {
    var preset = ROUTE_PRESETS[params.get("route") || ""] || null;
    var pickupValue = params.get("pickup") || (preset && preset.pickup) || "";
    var destinationValue = params.get("destination") || (preset && preset.destination) || "";
    var pickupField = document.getElementById("pickup");
    var destinationField = document.getElementById("destination");
    if (pickupField && pickupValue && !pickupField.value) pickupField.value = pickupValue;
    if (destinationField && destinationValue && !destinationField.value) destinationField.value = destinationValue;
    var wantAirport = params.get("airportCollection") === "1" || params.get("airportCollection") === "yes" || (preset && preset.airportCollection);
    if (wantAirport && airport && !airport.checked) {
      airport.checked = true;
    }
    var direction = params.get("direction") || "";
    if (direction === "from-airport" && airport && !airport.checked) airport.checked = true;
    if (params.get("terminal") && form.elements.terminal && !form.elements.terminal.value) {
      form.elements.terminal.value = params.get("terminal");
    }
    if (params.get("bookingType") === "return" && journey && journey.value !== "return") {
      journey.value = "return";
      if (typeof toggleJourney === "function") toggleJourney();
    }
    if ((params.get("returnAirportCollection") === "1" || params.get("returnAirportCollection") === "yes") && returnAirport && !returnAirport.checked) {
      returnAirport.checked = true;
    }
    showSohoFare();
  }
  function showSohoFare() {
    var pickupField = document.getElementById("pickup");
    var destinationField = document.getElementById("destination");
    var journeyInput = {
      pickup: pickupField && pickupField.value,
      destination: destinationField && destinationField.value,
      vehicle: selectedVehicle(),
      bookingType: journey && journey.value,
    };
    var fare = null;
    var label = "";
    if (window.SPIRES_estelleFare) {
      fare = window.SPIRES_estelleFare(journeyInput);
      label = "Estelle Manor";
    }
    if ((!fare || fare.amount == null) && window.SPIRES_sohoFare) {
      var sohoFare = window.SPIRES_sohoFare(journeyInput);
      if (sohoFare && sohoFare.amount != null) {
        fare = sohoFare;
        label = "Soho Farmhouse";
      }
    }
    var slot = document.getElementById("soho-fare-note");
    if (!slot) {
      slot = document.createElement("p");
      slot.id = "soho-fare-note";
      slot.className = "form-help";
      var submit = document.getElementById("booking-submit");
      if (submit && submit.parentNode) submit.parentNode.insertBefore(slot, submit);
    }
    if (!fare || fare.amount == null) {
      slot.hidden = true;
      return;
    }
    slot.hidden = false;
    slot.textContent = fare.kind === "return"
      ? label + " return total £" + fare.amount + ". This is the price for both journeys, not two one way fares."
      : label + " one way fare £" + fare.amount + ". The same price applies in either direction.";
  }
  function applyRequestedVehicle() {
    var allowed = { executive: true, "8_seater": true, standard: true };
    if (!allowed[requestedVehicle]) return;
    var input = form.querySelector("input[name='vehicleType'][value='" + requestedVehicle + "']");
    if (!input || input.closest("[hidden]")) return;
    if (!input.checked) {
      input.checked = true;
      syncPassengers();
      if (requestedVehicle === "executive" && window.SpiresMeasurement && window.SpiresMeasurement.engagement) {
        window.SpiresMeasurement.engagement("executive_option_selected", { service_type: "executive", airport: "heathrow" });
      }
    }
    showSohoFare();
  }
  applyRoutePrefill();
  applyRequestedVehicle();
  document.addEventListener("spires-prices-ready", function () {
    applyRequestedVehicle();
    showSohoFare();
  });
  toggleJourney();
  toggleAirport();
  syncPassengers();
  if (window.location.hash === "#booking") {
    var bookingCard = document.getElementById("booking");
    if (bookingCard && bookingCard.scrollIntoView) {
      setTimeout(function () { bookingCard.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
    }
  }

  function submissionId() {
    var key = "spires-guest-submission";
    var existing = "";
    try { existing = sessionStorage.getItem(key) || ""; } catch (err) { existing = ""; }
    if (existing.length >= 16) return existing;
    var id = ("web" + Date.now().toString(36) + Math.random().toString(36).slice(2) + "guestrequest").slice(0, 40);
    try { sessionStorage.setItem(key, id); } catch (err) { /* the request can still be sent */ }
    return id;
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char];
    });
  }

  function validEmail(value) {
    return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function validPhone(value) {
    if (!value) return true;
    return /^\+?[0-9]{8,15}$/.test(value.replace(/[\s().-]/g, ""));
  }

  function setStatus(message) {
    if (!status) return;
    status.hidden = !message;
    status.textContent = message || "";
  }

  function successHtml(body) {
    body = body || {};
    var reference = escapeHtml(body.bookingNumber);
    var parts = [
      "<div class=\"guest-success\">",
      "<h2>Your booking request has been received.</h2>",
      "<p>Your reference is <strong>" + reference + "</strong>.</p>",
      body.vehicleType === "executive"
        ? "<p>This is an Executive Car request for a Heathrow transfer. It is not a confirmed booking. No vehicle is reserved, and we will not take payment until we confirm availability. We confirm the car is suitable for your passengers and luggage before we accept it.</p>"
        : "<p>This is not a confirmed booking yet. We will review the journey and send a quote. The journey is confirmed only after that quote is accepted.</p>"
    ];
    if (body.contactBy === "phone") {
      parts.push("<p>Our team will contact you on the phone number you gave us. We do not send a text message for this request.</p>");
      parts.push("<p>An account needs an email address. You do not need one for us to deal with this request.</p>");
    } else if (body.duplicate && !body.claimUrl) {
      parts.push("<p>This request was already received. You do not need to send it again. Use the email we sent if you want to create an account.</p>");
    } else if (!body.emailSent) {
      parts.push("<p>We have saved the request. If you do not see an email, you do not need to send the form again. Call " + officePhone + " and quote your reference.</p>");
    } else {
      parts.push("<p>We have emailed this reference to you.</p>");
    }
    if (body.claimUrl) {
      parts.push("<p>Create an account to track and manage your bookings. This is optional, and your request is already saved.</p>");
      parts.push("<p><a class=\"btn btn--primary\" href=\"" + escapeHtml(body.claimUrl) + "\">Create an account</a></p>");
    }
    parts.push("<p><button type=\"button\" class=\"btn btn--outline\" id=\"booking-another\">Send another request</button></p></div>");
    return parts.join("");
  }

  var sending = false;
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (sending) return;
    setStatus("");
    if (contactError) contactError.hidden = true;
    if (termsError) termsError.hidden = true;

    var data = new FormData(form);
    var name = String(data.get("name") || "").trim();
    var email = String(data.get("email") || "").trim();
    var phone = String(data.get("phone") || "").trim();
    var agreed = form.querySelector("[name='termsAccepted']");
    if (!name) {
      setStatus("Please enter your full name.");
      return;
    }
    if (!validEmail(email)) {
      setStatus("Enter a valid email address, or leave it blank if you have given a phone number.");
      return;
    }
    if (!validPhone(phone)) {
      setStatus("Enter a phone number we can call, with country code if you are outside the UK (for example +1, +81, +86, +852 or +65). A UK number is not required.");
      return;
    }
    if (!email && !phone) {
      if (contactError) {
        contactError.hidden = false;
        contactError.textContent = contactMessage;
      }
      var phoneField = document.getElementById("phone");
      if (phoneField) phoneField.focus();
      return;
    }
    if (!selectedVehicle()) {
      setStatus("Please choose a Standard Car or an 8 Seater.");
      return;
    }
    var paymentMethod = String(data.get("paymentMethod") || "").trim();
    if (!paymentMethod) {
      setStatus("Please choose how you'd like to pay.");
      var paymentField = document.getElementById("payment");
      if (paymentField) {
        paymentField.classList.add("is-invalid");
        paymentField.focus();
        if (paymentField.scrollIntoView) paymentField.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      return;
    }
    var paymentFieldOk = document.getElementById("payment");
    if (paymentFieldOk) paymentFieldOk.classList.remove("is-invalid");
    if (selectedVehicle() === "executive") {
      var executiveCheck = window.SPIRES_classifyExecutive ? window.SPIRES_classifyExecutive({
        pickup: data.get("pickup"),
        destination: data.get("destination"),
        bookingType: data.get("bookingType"),
        journeyType: data.get("journeyType"),
        returnPickup: data.get("returnPickupLocation"),
        returnDestination: data.get("returnDestination"),
        stops: window.spiresReadJourney ? (window.spiresReadJourney(form).stops || []) : [],
        returnStops: data.get("bookingType") === "return" && window.spiresReadJourney ? (window.spiresReadJourney(form).returnStops || []) : []
      }) : { ok: true };
      if (executiveCheck && executiveCheck.ok === false) {
        setStatus(executiveCheck.error || "Executive Car is only available for Heathrow transfers.");
        return;
      }
    }
    if (!agreed || !agreed.checked) {
      if (termsError) termsError.hidden = false;
      if (agreed) agreed.focus();
      return;
    }
    var collectionProblem = collectionCheck("");
    if (collectionProblem) {
      setStatus(collectionProblem);
      return;
    }
    if (data.get("bookingType") === "return") {
      var returnProblem = collectionCheck("return");
      if (returnProblem) {
        setStatus(returnProblem);
        return;
      }
    }

    var journey = window.spiresReadJourney ? window.spiresReadJourney(form) : null;
    if (journey && journey.error) {
      setStatus(journey.error);
      return;
    }
    sending = true;
    var button = document.getElementById("booking-submit");
    if (button) {
      button.disabled = true;
      button.textContent = "Sending request...";
    }
    function placeFrom(name) {
      var field = form.querySelector("[name='" + name + "']");
      if (!field || !field.dataset.place) return null;
      try { return JSON.parse(field.dataset.place); } catch (err) { return null; }
    }
    var payload = {
      name: name,
      email: email,
      phone: phone,
      pickup: data.get("pickup"),
      destination: data.get("destination"),
      pickupPlace: placeFrom("pickup"),
      destinationPlace: placeFrom("destination"),
      date: data.get("date"),
      time: data.get("time"),
      bookingType: data.get("bookingType"),
      journeyType: data.get("journeyType"),
      hireHours: data.get("hireHours"),
      hireItinerary: data.get("hireItinerary"),
      timedHireAccepted: data.get("timedHireAccepted") === "yes",
      vehicleType: selectedVehicle(),
      passengers: data.get("passengers"),
      luggage: data.get("luggage"),
      paymentMethod: data.get("paymentMethod"),
      message: data.get("message"),
      heardAbout: data.get("heardAbout") || "",
      heardAboutDetail: heardAbout && heardAbout.value === "other" ? (data.get("heardAboutDetail") || "") : "",
      airportCollection: airport && airport.checked,
      flightNumber: airport && airport.checked ? (data.get("flightNumber") || "") : "",
      terminal: airport && airport.checked ? (data.get("terminal") || "") : "",
      waitingPolicyVersion: (airport && airport.checked) || (returnAirport && returnAirport.checked) ? (window.SpiresServicePolicy && window.SpiresServicePolicy.version) || "2026-11-19" : "",
      collectionLocationKind: airport && airport.checked ? (data.get("collectionLocationKind") || "terminal") : "",
      collectionArrangement: airport && airport.checked ? (data.get("collectionArrangement") || "flight_monitored") : "",
      collectionLocation: airport && airport.checked ? (data.get("collectionLocation") || "") : "",
      arrivalDate: airport && airport.checked ? (data.get("arrivalDate") || "") : "",
      precedingFlight: airport && airport.checked && data.get("precedingFlight") === "yes",
      travellingIndependently: airport && airport.checked && data.get("travellingIndependently") === "yes",
      assistanceRequested: data.get("assistanceRequested") === "yes",
      assistanceNote: data.get("assistanceNote") || "",
      walkingAid: data.get("walkingAid") === "yes",
      wheelchairCarriage: data.get("wheelchairCarriage") === "yes",
      fixedTimeAcknowledged: airport && airport.checked && Boolean(form.querySelector("[name='fixedTimeAcknowledged']") && form.querySelector("[name='fixedTimeAcknowledged']").checked),
      returnDate: data.get("returnDate") || "",
      returnTime: journey && journey.openReturn ? "" : (data.get("returnTime") || ""),
      stops: journey ? journey.stops : [],
      returnStops: journey ? journey.returnStops : [],
      openReturn: journey ? journey.openReturn : false,
      returnNoticeNote: journey ? journey.returnNoticeNote : "",
      returnPickupLocation: data.get("returnPickupLocation") || "",
      returnDestination: data.get("returnDestination") || "",
      returnAirportCollection: returnAirport && returnAirport.checked,
      returnFlightNumber: returnAirport && returnAirport.checked ? (data.get("returnFlightNumber") || "") : "",
      returnCollectionLocationKind: returnAirport && returnAirport.checked ? (data.get("returnCollectionLocationKind") || "terminal") : "",
      returnCollectionArrangement: returnAirport && returnAirport.checked ? (data.get("returnCollectionArrangement") || "flight_monitored") : "",
      returnCollectionLocation: returnAirport && returnAirport.checked ? (data.get("returnCollectionLocation") || "") : "",
      returnArrivalDate: returnAirport && returnAirport.checked ? (data.get("returnArrivalDate") || "") : "",
      returnFixedTimeAcknowledged: returnAirport && returnAirport.checked && Boolean(form.querySelector("[name='returnFixedTimeAcknowledged']") && form.querySelector("[name='returnFixedTimeAcknowledged']").checked),
      rav4UpgradeRequested: selectedVehicle() === "standard" && Boolean(form.querySelector("#rav4-upgrade-requested") && form.querySelector("#rav4-upgrade-requested").checked),
      termsAccepted: true,
      termsVersion: "2026-12-09",
      submissionId: submissionId(),
      _gotcha: data.get("_gotcha") || ""
    };

    Promise.resolve(window.SpiresMeasurement ? window.SpiresMeasurement.attribution().catch(function () { return null; }) : null).then(function (attribution) {
      payload.marketingAttribution = attribution;
      try {
        payload.websiteLandingPath = String(window.location.pathname || "").slice(0, 200);
        payload.websitePageUrl = String(window.location.href || "").slice(0, 500);
      } catch (err) { /* attribution still sends without page path */ }
      return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
      });
    })
      .then(function (res) {
        return res.json().then(function (body) { return { ok: res.ok, body: body || {} }; });
      })
      .then(function (response) {
        if (!response.ok || !response.body.ok || !response.body.bookingNumber) {
          throw new Error((response.body && response.body.error) || "We could not save your request.");
        }
        if (!response.body.duplicate && window.SpiresMeasurement) {
          try {
            window.SpiresMeasurement.lead(
              response.body.bookingNumber,
              "website",
              "quote",
              leadExtras()
            );
          } catch (_) { /* Saved requests must still show success. */ }
        }
        form.hidden = true;
        if (result) {
          result.hidden = false;
          result.innerHTML = successHtml(response.body);
          var another = document.getElementById("booking-another");
          if (another) {
            another.addEventListener("click", function () {
              try { sessionStorage.removeItem("spires-guest-submission"); } catch (err) { /* ignore */ }
              sending = false;
              form.hidden = false;
              result.hidden = true;
              result.innerHTML = "";
              if (button) {
                button.disabled = false;
                button.textContent = "Send booking request";
              }
            });
          }
        }
      })
      .catch(function (err) {
        sending = false;
        if (button) {
          button.disabled = false;
          button.textContent = "Send booking request";
        }
        setStatus((err && err.message) || ("We could not save your request. Your details are still on this page. Please try again, or call " + officePhone + "."));
      });
  }, true);
})();
