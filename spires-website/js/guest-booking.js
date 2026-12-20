(function () {
  var form = document.getElementById("booking-form");
  if (!form || form.getAttribute("data-enquiry") === "business") return;

  var endpoint = (location.hostname === "127.0.0.1" || location.hostname === "localhost")
    ? "http://127.0.0.1:5001/demo-spires/us-central1/submitWebsiteQuote"
    : "https://us-central1-spires-taxis.cloudfunctions.net/submitWebsiteQuote";
  var officePhone = "07776 897772";
  var contactMessage = "A mobile number is required for journey coordination and driver communication. Enter a UK or international mobile number we can call. You can also call us on " + officePhone + ".";
  var journey = document.getElementById("journey");
  var returnFields = document.getElementById("return-fields");
  var airport = document.getElementById("airport-collection");
  var returnAirport = document.getElementById("return-airport");
  var returnFlight = document.getElementById("return-flight-field");
  var airportDetails = document.getElementById("airport-details");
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

  function looksLikeAirport(value) {
    return /heathrow|gatwick|stansted|luton|birmingham airport|bristol airport|\bairport\b/i.test(String(value || ""));
  }

  function mirrorReturn() {
    var pickup = document.getElementById("pickup");
    var destination = document.getElementById("destination");
    var returnPickup = document.getElementById("return-pickup");
    var returnDestination = document.getElementById("return-destination");
    if (returnPickup && returnPickup.dataset.edited !== "1" && destination) returnPickup.value = destination.value;
    if (returnDestination && returnDestination.dataset.edited !== "1" && pickup) returnDestination.value = pickup.value;
    if (returnAirport && returnAirport.dataset.edited !== "1" && returnPickup && looksLikeAirport(returnPickup.value)) {
      returnAirport.checked = true;
    }
  }

  function syncAirportInputs() {
    [airportDetails, returnFlight].forEach(function (root) {
      if (!root) return;
      Array.prototype.forEach.call(root.querySelectorAll("input, select, textarea"), function (field) {
        field.disabled = Boolean(field.closest("[hidden]"));
      });
    });
  }

  function clearChecks(names) {
    names.forEach(function (name) {
      if (form.elements[name]) form.elements[name].checked = false;
    });
  }

  function oneHotelChoice(chosen, other) {
    var current = form.elements[chosen];
    var alternate = form.elements[other];
    if (current && alternate && current.checked) alternate.checked = false;
  }

  function legMode(kindName, arrangementName) {
    var kind = form.elements[kindName] && form.elements[kindName].value === "hotel" ? "hotel" : "terminal";
    var requested = form.elements[arrangementName] && form.elements[arrangementName].value === "fixed_time" ? "fixed_time" : "flight_monitored";
    var arrangement = kind === "hotel" ? "fixed_time" : requested;
    return { hotel: kind === "hotel", fixed: arrangement === "fixed_time", monitored: arrangement !== "fixed_time" };
  }

  function allowanceText(mode) {
    if (mode.hotel) return "A hotel collection stays at the booked time. The included wait is 15 minutes from that time.";
    if (mode.fixed) return "Fixed time collection includes 15 minutes from the booked collection time.";
    return "Flight monitored collection includes 50 minutes from the verified actual landing.";
  }

  function toggleJourney() {
    var isReturn = journey && journey.value === "return";
    show(returnFields, isReturn);
    if (isReturn) mirrorReturn();
  }

  function rav4Pounds() {
    var pickup = String((document.getElementById("pickup") && document.getElementById("pickup").value) || "");
    var destination = String((document.getElementById("destination") && document.getElementById("destination").value) || "");
    var venue = /estelle manor|eynskam hall|ox29\s*6pn|soho farmhouse/i;
    var fromVenue = venue.test(pickup);
    var involves = fromVenue || venue.test(destination);
    var isReturn = Boolean(journey && journey.value === "return");
    if (isReturn) return involves ? 25 : 15;
    return fromVenue ? 15 : 10;
  }

  function syncRav4Upgrade() {
    var box = document.getElementById("rav4-upgrade");
    var oneWay = document.getElementById("rav4-upgrade-one-way");
    var ret = document.getElementById("rav4-upgrade-return");
    var standard = selectedVehicle() === "standard";
    var isReturn = Boolean(journey && journey.value === "return");
    var pounds = rav4Pounds();
    var oneText = document.querySelector("#rav4-upgrade-one-way-line span");
    var returnText = document.querySelector("#rav4-upgrade-return-line span");
    if (oneText) oneText.textContent = "Request the RAV4 for £" + pounds + " extra";
    if (returnText) returnText.textContent = "Request the RAV4 for £" + pounds + " extra for both journeys";
    var requested = standard && ((oneWay && oneWay.checked) || (ret && ret.checked));
    show(box, standard);
    show(document.getElementById("rav4-upgrade-one-way-line"), standard && !isReturn);
    show(document.getElementById("rav4-upgrade-return-line"), standard && isReturn);
    if (oneWay) {
      oneWay.checked = requested && !isReturn;
      oneWay.disabled = !standard || isReturn;
    }
    if (ret) {
      ret.checked = requested && isReturn;
      ret.disabled = !standard || !isReturn;
    }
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
    var ackName = prefix ? "returnFixedTimeAcknowledged" : "fixedTimeAcknowledged";
    var kind = String((form.elements[kindName] && form.elements[kindName].value) || "terminal");
    var arrangement = kind === "hotel" ? "fixed_time" : String((form.elements[arrangementName] && form.elements[arrangementName].value) || "flight_monitored");
    var location = String((form.elements[locationName] && form.elements[locationName].value) || "").trim();
    var fallback = prefix ? String((form.elements.returnPickupLocation && form.elements.returnPickupLocation.value) || "") : String((form.elements.pickup && form.elements.pickup.value) || "");
    if (!location && !fallback.trim()) return "Enter the exact collection location, including the terminal or hotel.";
    var clock = prefix ? String((form.elements.returnTime && form.elements.returnTime.value) || "") : String((form.elements.time && form.elements.time.value) || "");
    if (arrangement === "fixed_time" && clock && !(form.elements[ackName] && form.elements[ackName].checked)) {
      return "Tick the box to confirm this collection time will not be flight monitored.";
    }
    return "";
  }

  function fieldValue(name) {
    var field = form.elements[name];
    return field ? String(field.value || "") : "";
  }

  function boxChecked(name) {
    return Boolean(form.elements[name] && form.elements[name].checked);
  }

  function collectionState(on, prefix) {
    var named = function (name) {
      return prefix ? prefix + name.charAt(0).toUpperCase() + name.slice(1) : name;
    };
    if (!on) {
      return { kind: "", arrangement: "", location: "", arrival: "", landing: "", flight: "", ack: false, preceding: false, independent: false };
    }
    var kind = fieldValue(named("collectionLocationKind")) === "hotel" ? "hotel" : "terminal";
    var arrangement = kind === "hotel" || fieldValue(named("collectionArrangement")) === "fixed_time" ? "fixed_time" : "flight_monitored";
    var precedingName = prefix ? "returnPrecedingFlight" : "precedingFlight";
    var independentName = prefix ? "returnTravellingIndependently" : "travellingIndependently";
    var preceding = kind === "hotel" && boxChecked(precedingName);
    var independent = kind === "hotel" && boxChecked(independentName) && !preceding;
    return {
      kind: kind,
      arrangement: arrangement,
      location: fieldValue(named("collectionLocation")),
      arrival: arrangement === "flight_monitored" ? fieldValue(named("arrivalDate")) : "",
      landing: arrangement === "flight_monitored" ? fieldValue(prefix ? "returnLandingTime" : "landingTime") : "",
      flight: fieldValue(prefix ? "returnFlightNumber" : "flightNumber"),
      ack: arrangement === "fixed_time" && boxChecked(named("fixedTimeAcknowledged")),
      preceding: preceding,
      independent: independent
    };
  }

  function toggleAirport() {
    var outbound = Boolean(airport && airport.checked);
    var inbound = Boolean(returnAirport && returnAirport.checked && journey && journey.value === "return");
    var outMode = legMode("collectionLocationKind", "collectionArrangement");
    var returnMode = legMode("returnCollectionLocationKind", "returnCollectionArrangement");
    show(airportDetails, outbound);
    show(returnFlight, inbound);
    show(document.getElementById("terminal-field"), outbound && !outMode.hotel);
    show(document.getElementById("collection-arrangement-field"), outbound && !outMode.hotel);
    show(document.getElementById("arrival-date-field"), outbound && outMode.monitored);
    show(document.getElementById("landing-time-field"), outbound && outMode.monitored);
    show(document.getElementById("flight-follow-field"), outbound && outMode.monitored);
    show(document.getElementById("fixed-time-note"), outbound && outMode.fixed);
    show(document.getElementById("collection-help"), outbound && outMode.hotel);
    var allowance = document.getElementById("airport-allowance");
    if (allowance) allowance.textContent = outbound ? allowanceText(outMode) : "";
    if (!outMode.hotel) clearChecks(["precedingFlight", "travellingIndependently"]);
    show(document.getElementById("return-collection-arrangement-field"), inbound && !returnMode.hotel);
    show(document.getElementById("return-arrival-date-field"), inbound && returnMode.monitored);
    show(document.getElementById("return-landing-time-field"), inbound && returnMode.monitored);
    show(document.getElementById("return-flight-follow-field"), inbound && returnMode.monitored);
    show(document.getElementById("return-fixed-time-note"), inbound && returnMode.fixed);
    show(document.getElementById("return-collection-help"), inbound && returnMode.hotel);
    var returnAllowance = document.getElementById("return-airport-allowance");
    if (returnAllowance) returnAllowance.textContent = inbound ? allowanceText(returnMode) : "";
    if (!returnMode.hotel) clearChecks(["returnPrecedingFlight", "returnTravellingIndependently"]);
    if (!outMode.fixed) clearChecks(["fixedTimeAcknowledged"]);
    if (!returnMode.fixed) clearChecks(["returnFixedTimeAcknowledged"]);
    syncAirportInputs();
  }

  var dateField = document.getElementById("date");
  var returnDate = document.getElementById("return-date");
  if (dateField) dateField.min = today();
  if (returnDate) returnDate.min = today();
  if (journey) journey.addEventListener("change", function () { toggleJourney(); toggleAirport(); syncRav4Upgrade(); showSohoFare(); refreshSummary(); });
  ["pickup", "destination"].forEach(function (id) {
    var field = document.getElementById(id);
    if (!field) return;
    field.addEventListener("change", function () { showSohoFare(); syncRav4Upgrade(); });
    function followOutbound() {
      if (journey && journey.value === "return") {
        mirrorReturn();
        toggleAirport();
      }
    }
    field.addEventListener("input", function () {
      followOutbound();
      showSohoFare();
      syncRav4Upgrade();
      refreshSummary();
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
  [["precedingFlight", "travellingIndependently"], ["returnPrecedingFlight", "returnTravellingIndependently"]].forEach(function (pair) {
    pair.forEach(function (name) {
      if (!form.elements[name]) return;
      form.elements[name].addEventListener("change", function () {
        oneHotelChoice(name, pair[0] === name ? pair[1] : pair[0]);
      });
    });
  });
  var paymentSelect = document.getElementById("payment");
  if (paymentSelect) paymentSelect.addEventListener("change", validatePayment);
  if (returnAirport) returnAirport.addEventListener("change", function () {
    returnAirport.dataset.edited = "1";
    toggleAirport();
  });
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
      ? "Estimated fare £" + fare.amount + " for both journeys. We confirm this before you commit."
      : "Estimated fare £" + fare.amount + ". We confirm this before you commit.";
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
    syncRav4Upgrade();
  }
  applyRoutePrefill();
  applyRequestedVehicle();
  document.addEventListener("spires-prices-ready", function () {
    applyRequestedVehicle();
    showSohoFare();
  });
  toggleJourney();
  toggleAirport();
  syncRav4Upgrade();
  syncPassengers();
  syncReturnCounts();
  form.addEventListener("input", refreshSummary);
  form.addEventListener("change", refreshSummary);
  refreshSummary();
  ["passengers", "luggage", "return-passengers", "return-luggage"].forEach(function (id) {
    var field = document.getElementById(id);
    if (!field) return;
    field.addEventListener("change", function () {
      if (id.indexOf("return-") === 0) {
        var reuse = document.getElementById("reuse-outbound-counts");
        if (reuse) reuse.checked = false;
      }
      syncReturnCounts();
      validateCounts();
    });
  });
  var reuseCounts = document.getElementById("reuse-outbound-counts");
  if (reuseCounts) reuseCounts.addEventListener("change", function () {
    syncReturnCounts();
    validateCounts();
  });
  if (window.location.hash === "#booking") {
    var bookingCard = document.getElementById("booking");
    if (bookingCard && bookingCard.scrollIntoView) {
      setTimeout(function () { bookingCard.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
    }
  }

  function submissionFingerprint(payload) {
    return [
      payload.phone, payload.email, payload.pickup, payload.destination, payload.date, payload.time,
      payload.bookingType, payload.returnDate, payload.returnTime, payload.vehicleType, payload.passengers
    ].join("|");
  }

  function submissionId(fingerprint) {
    var key = "spires-guest-submission";
    var stored = null;
    try { stored = JSON.parse(sessionStorage.getItem(key) || "null"); } catch (err) { stored = null; }
    if (typeof stored === "string" && stored.length >= 16) stored = { id: stored, fingerprint: fingerprint, completed: false };
    if (stored && stored.id && String(stored.id).length >= 16 && stored.completed !== true && stored.fingerprint === fingerprint) {
      return stored.id;
    }
    var id = ("web" + Date.now().toString(36) + Math.random().toString(36).slice(2) + "guestrequest").slice(0, 40);
    try { sessionStorage.setItem(key, JSON.stringify({ id: id, fingerprint: fingerprint, completed: false })); } catch (err) { /* the request can still be sent */ }
    return id;
  }

  function clearSubmissionId() {
    try { sessionStorage.removeItem("spires-guest-submission"); } catch (err) { /* ignore */ }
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
    if (window.SpiresGuestPhone) return window.SpiresGuestPhone.check(value).ok;
    if (!value) return false;
    return /^\+?[0-9]{8,15}$/.test(value.replace(/[\s().-]/g, ""));
  }

  function setStatus(message) {
    if (!status) return;
    status.hidden = !message;
    status.textContent = message || "";
  }

  function fieldError(id, message) {
    var el = document.getElementById(id);
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || "";
  }

  function countValue(id) {
    var field = document.getElementById(id);
    return field ? String(field.value || "").trim() : "";
  }

  function validateCounts() {
    var type = selectedVehicle();
    var max = type === "8_seater" || type === "executive" ? 8 : 4;
    var passengersValue = countValue("passengers");
    var luggageValue = countValue("luggage");
    var passengerMessage = "";
    var luggageMessage = "";
    if (!/^\d+$/.test(passengersValue) || Number(passengersValue) < 1 || Number(passengersValue) > max) {
      passengerMessage = type === "8_seater"
        ? "An 8 Seater can take up to 8 passengers."
        : type === "executive"
          ? "Enter the number of passengers travelling, from 1 to 8."
          : "A Standard Car can take up to 4 passengers. Please choose the 8 Seater for larger groups.";
      if (!passengersValue) passengerMessage = "Enter the number of passengers.";
    }
    if (!/^\d+$/.test(luggageValue) || Number(luggageValue) > 10) {
      luggageMessage = luggageValue ? "Enter the number of luggage pieces, from 0 to 10." : "Enter the luggage count. Choose 0 if there is no luggage.";
    }
    fieldError("passengers-error", passengerMessage);
    fieldError("luggage-error", luggageMessage);
    markInvalid("passengers", Boolean(passengerMessage));
    markInvalid("luggage", Boolean(luggageMessage));
    var returnPassengerMessage = "";
    var returnLuggageMessage = "";
    var isReturn = journey && journey.value === "return";
    var reuse = document.getElementById("reuse-outbound-counts");
    if (isReturn && !(reuse && reuse.checked)) {
      var returnPassengers = countValue("return-passengers");
      var returnLuggage = countValue("return-luggage");
      if (!/^\d+$/.test(returnPassengers) || Number(returnPassengers) < 1 || Number(returnPassengers) > max) {
        returnPassengerMessage = returnPassengers ? passengerMessage || "Enter the return passenger count." : "Enter the return passenger count, or choose to use the outward counts.";
      }
      if (!/^\d+$/.test(returnLuggage) || Number(returnLuggage) > 10) {
        returnLuggageMessage = returnLuggage ? "Enter the number of luggage pieces, from 0 to 10." : "Enter the return luggage count, or choose to use the outward counts.";
      }
    }
    fieldError("return-passengers-error", returnPassengerMessage);
    fieldError("return-luggage-error", returnLuggageMessage);
    markInvalid("return-passengers", Boolean(returnPassengerMessage));
    markInvalid("return-luggage", Boolean(returnLuggageMessage));
    return !passengerMessage && !luggageMessage && !returnPassengerMessage && !returnLuggageMessage;
  }

  function markInvalid(id, invalid) {
    var field = document.getElementById(id);
    if (!field) return;
    field.classList.toggle("is-invalid", invalid);
    if (invalid) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  }

  function validatePayment() {
    var paymentField = document.getElementById("payment");
    var paymentError = document.getElementById("payment-error");
    var paymentMethod = paymentField ? String(paymentField.value || "").trim().toLowerCase() : "";
    var allowed = { cash: true, card: true, "bank transfer": true, undecided: true };
    var message = allowed[paymentMethod] ? "" : "Please choose how you'd like to pay.";
    if (paymentError) {
      paymentError.hidden = !message;
      paymentError.textContent = message;
    }
    markInvalid("payment", Boolean(message));
    return !message;
  }

  function syncReturnCounts() {
    var reuse = document.getElementById("reuse-outbound-counts");
    var returnPassengers = document.getElementById("return-passengers");
    var returnLuggage = document.getElementById("return-luggage");
    var box = document.getElementById("return-counts");
    var copied = !reuse || reuse.checked;
    if (box) box.hidden = copied;
    if (returnPassengers) returnPassengers.disabled = copied;
    if (returnLuggage) returnLuggage.disabled = copied;
    if (!copied) return;
    if (returnPassengers) returnPassengers.value = countValue("passengers");
    if (returnLuggage) returnLuggage.value = countValue("luggage");
  }

  function ukDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    if (!match) return value || "";
    var months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return Number(match[3]) + " " + months[Number(match[2]) - 1] + " " + match[1];
  }

  function refreshSummary() {
    var slot = document.getElementById("booking-summary");
    if (!slot) return;
    var pickup = String((document.getElementById("pickup") && document.getElementById("pickup").value) || "").trim();
    var destination = String((document.getElementById("destination") && document.getElementById("destination").value) || "").trim();
    var date = ukDate(String((document.getElementById("date") && document.getElementById("date").value) || ""));
    var time = String((document.getElementById("time") && document.getElementById("time").value) || "");
    var parts = [];
    if (pickup && destination) parts.push(pickup + " to " + destination);
    if (date || time) parts.push([date, time].filter(Boolean).join(" at "));
    if (journey && journey.value === "return") {
      var returnDate = ukDate(String((document.getElementById("return-date") && document.getElementById("return-date").value) || ""));
      parts.push(returnDate ? "Return " + returnDate : "Return");
    }
    slot.textContent = parts.join(" · ");
  }

  function firstName() {
    var name = String((document.getElementById("name") && document.getElementById("name").value) || "").trim();
    return escapeHtml(name.split(/\s+/)[0] || "there");
  }

  function outstandingNote() {
    var notes = [];
    var open = document.querySelector("input[name='returnTimeChoice'][value='open']");
    var monitored = document.getElementById("return-airport") && document.getElementById("return-airport").checked;
    var flight = String((document.getElementById("return-flight") && document.getElementById("return-flight").value) || "").trim();
    var landing = String((document.getElementById("return-landing-time") && document.getElementById("return-landing-time").value) || "").trim();
    if (open && open.checked && !landing) notes.push("Return time to be confirmed.");
    if (monitored && !flight) notes.push("Flight details to follow.");
    if (!notes.length) return "";
    return "<p><strong>Still to send us:</strong> " + escapeHtml(notes.join(" ")) + " You can reply when we contact you. You do not need to send this request again.</p>";
  }

  function queueBlock(count) {
    if (typeof count !== "number" || count < 0 || !isFinite(count)) return "";
    var line = count === 0
      ? "Your request is currently the only enquiry awaiting review."
      : count === 1
        ? "There is currently 1 other enquiry awaiting a response."
        : count < 10
          ? "There are currently " + count + " other enquiries awaiting a response."
          : "We're currently working through " + count + " other enquiries. Thank you for your patience.";
    var note = count < 10
      ? "<p>We personally review every enquiry and prioritise journeys approaching their travel date.</p>"
      : "";
    return "<div id=\"enquiry-queue\"><p><strong>Your request is in our queue</strong></p><p>" + line + "</p>" + note + "</div>";
  }

  function successHtml(body) {
    body = body || {};
    var reference = escapeHtml(body.bookingNumber);
    var summary = escapeHtml((document.getElementById("booking-summary") && document.getElementById("booking-summary").textContent) || "");
    var view = body.claimUrl
      ? "<a class=\"btn btn--primary\" href=\"" + escapeHtml(body.claimUrl) + "\">View my request</a> "
      : "";
    return [
      "<div class=\"guest-success\">",
      "<p style=\"color:#b8956a;font-weight:700;margin:0 0 0.25rem;\">Request received</p>",
      "<h2>Thank you, " + firstName() + "</h2>",
      "<p>We've successfully received your journey request. This is an enquiry awaiting review, not a confirmed booking. Reference <strong>" + reference + "</strong>.</p>",
      summary ? "<p>" + summary + "</p>" : "",
      outstandingNote(),
      "<h3>What happens next?</h3>",
      "<p>We'll personally review your journey, check availability and contact you with a quotation. In most cases, your quotation will match our advertised website prices unless additional requirements affect your journey.</p>",
      "<p><strong>There's nothing else you need to do</strong></p>",
      "<p>We're a small, family-run team working hard to provide every customer with the best possible service. We may currently be on the road assisting other passengers, so we appreciate your patience while we review your request.</p>",
      "<p>Please rest assured that we've received your enquiry. Unless your journey is urgent, there's no need to submit another request or contact us separately by WhatsApp or email. We'll be in touch as soon as possible.</p>",
      queueBlock(body.otherEnquiries),
      "<p>Thank you for choosing Spires Taxis.</p>",
      "<p><button type=\"button\" class=\"btn btn--primary\" id=\"booking-another\">Make another request</button></p>",
      "<p>" + view + "<a class=\"btn btn--outline\" href=\"/\">Return home</a></p>",
      "<p class=\"form-help\">Urgent journey? Call <a href=\"tel:+447776897772\">" + officePhone + "</a>.</p>",
      "</div>"
    ].join("");
  }

  var sending = false;
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (sending) return;
    setStatus("");
    if (contactError) contactError.hidden = true;
    if (termsError) termsError.hidden = true;
    var answersReady = validateCounts();
    var paymentReady = validatePayment();
    if (!answersReady || !paymentReady) {
      var firstAnswer = document.getElementById(
        !countValue("passengers") ? "passengers"
          : !countValue("luggage") ? "luggage"
            : !paymentReady ? "payment"
              : "return-passengers"
      );
      if (firstAnswer) firstAnswer.focus();
      return;
    }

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
    var phoneCheck = window.SpiresGuestPhone ? window.SpiresGuestPhone.check(phone) : { ok: validPhone(phone), error: contactMessage };
    if (!phoneCheck.ok) {
      setStatus(phoneCheck.error || contactMessage);
      if (contactError) {
        contactError.hidden = false;
        contactError.textContent = phoneCheck.error || contactMessage;
      }
      var phoneField = document.getElementById("phone");
      if (phoneField) phoneField.focus();
      return;
    }
    if (!selectedVehicle()) {
      setStatus("Please choose a Standard Car or an 8 Seater.");
      return;
    }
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
    var airportOn = Boolean(airport && airport.checked);
    var returnOn = Boolean(returnAirport && returnAirport.checked && data.get("bookingType") === "return");
    var outboundCollection = collectionState(airportOn, "");
    var returnCollection = collectionState(returnOn, "return");
    var rav4Choice = document.getElementById(data.get("bookingType") === "return" ? "rav4-upgrade-return" : "rav4-upgrade-one-way");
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
      passengers: countValue("passengers"),
      luggage: countValue("luggage"),
      luggageNote: data.get("luggageNote") || "",
      reuseOutboundCounts: data.get("bookingType") === "return" && Boolean(document.getElementById("reuse-outbound-counts") && document.getElementById("reuse-outbound-counts").checked),
      returnPassengers: data.get("bookingType") === "return" ? (document.getElementById("reuse-outbound-counts") && document.getElementById("reuse-outbound-counts").checked ? countValue("passengers") : countValue("return-passengers")) : "",
      returnLuggage: data.get("bookingType") === "return" ? (document.getElementById("reuse-outbound-counts") && document.getElementById("reuse-outbound-counts").checked ? countValue("luggage") : countValue("return-luggage")) : "",
      paymentMethod: data.get("paymentMethod"),
      message: data.get("message"),
      heardAbout: data.get("heardAbout") || "",
      heardAboutDetail: heardAbout && heardAbout.value === "other" ? (data.get("heardAboutDetail") || "") : "",
      airportCollection: airportOn,
      flightNumber: outboundCollection.flight,
      landingTime: outboundCollection.landing || "",
      terminal: airportOn && outboundCollection.kind === "terminal" ? (data.get("terminal") || "") : "",
      waitingPolicyVersion: airportOn || returnOn ? (window.SpiresServicePolicy && window.SpiresServicePolicy.version) || "2026-11-19" : "",
      collectionLocationKind: outboundCollection.kind,
      collectionArrangement: outboundCollection.arrangement,
      collectionLocation: outboundCollection.location,
      arrivalDate: outboundCollection.arrival,
      precedingFlight: outboundCollection.preceding,
      travellingIndependently: outboundCollection.independent,
      assistanceRequested: data.get("assistanceRequested") === "yes",
      assistanceNote: data.get("assistanceNote") || "",
      walkingAid: data.get("walkingAid") === "yes",
      wheelchairCarriage: data.get("wheelchairCarriage") === "yes",
      fixedTimeAcknowledged: outboundCollection.ack,
      returnDate: data.get("returnDate") || "",
      returnTime: (function () {
        var time = journey && journey.openReturn ? "" : (data.get("returnTime") || "");
        if (returnOn && returnCollection.arrangement === "flight_monitored" && !returnCollection.landing && time) return "";
        return time;
      })(),
      returnLandingTime: returnOn && returnCollection.arrangement === "flight_monitored"
        ? (returnCollection.landing || (journey && journey.openReturn ? "" : String(data.get("returnTime") || "").slice(0, 5)))
        : "",
      stops: journey ? journey.stops : [],
      returnStops: journey ? journey.returnStops : [],
      openReturn: journey ? journey.openReturn : false,
      returnNoticeNote: journey ? journey.returnNoticeNote : "",
      returnPickupLocation: data.get("returnPickupLocation") || "",
      returnDestination: data.get("returnDestination") || "",
      returnAirportCollection: returnOn,
      returnFlightNumber: returnCollection.flight,
      returnCollectionLocationKind: returnCollection.kind,
      returnCollectionArrangement: returnCollection.arrangement,
      returnCollectionLocation: returnCollection.location,
      returnArrivalDate: returnCollection.arrival,
      returnPrecedingFlight: returnCollection.preceding,
      returnTravellingIndependently: returnCollection.independent,
      returnFixedTimeAcknowledged: returnCollection.ack,
      rav4UpgradeRequested: selectedVehicle() === "standard" && Boolean(rav4Choice && rav4Choice.checked && !rav4Choice.disabled),
      termsAccepted: true,
      termsVersion: "2026-12-09",
      submissionId: "",
      _gotcha: data.get("_gotcha") || ""
    };
    payload.submissionId = submissionId(submissionFingerprint(payload));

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
        clearSubmissionId();
        form.hidden = true;
        ["booking-heading", "booking-privacy", "booking-reassurance", "contact-aside", "contact-faq"].forEach(function (id) {
          var el = document.getElementById(id);
          if (el) el.hidden = true;
        });
        var hero = document.querySelector(".hero");
        if (hero) hero.hidden = true;
        if (button) button.disabled = false;
        if (result) {
          result.hidden = false;
          result.innerHTML = successHtml(response.body);
          var another = document.getElementById("booking-another");
          if (another) {
            another.addEventListener("click", function () {
              clearSubmissionId();
              sending = false;
              form.reset();
              var summarySlot = document.getElementById("booking-summary");
              if (summarySlot) summarySlot.textContent = "";
              form.hidden = false;
              result.hidden = true;
              result.innerHTML = "";
              ["booking-heading", "booking-privacy", "booking-reassurance", "contact-aside", "contact-faq"].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.hidden = false;
              });
              var hero = document.querySelector(".hero");
              if (hero) hero.hidden = false;
              if (button) {
                button.disabled = false;
                button.textContent = "Submit journey request";
              }
            });
          }
        }
      })
      .catch(function (err) {
        sending = false;
        if (button) {
          button.disabled = false;
          button.textContent = "Submit journey request";
        }
        setStatus((err && err.message) || ("We could not save your request. Your details are still on this page. Please try again, or call " + officePhone + "."));
      });
  }, true);
})();
