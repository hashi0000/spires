/**
 * Estelle Manor quote links.
 * Fares come from SPIRES_estelleFare, which is derived from the Witney baseline.
 * Advertising parameters stay on the quote URL.
 */
(function () {
  var AD_KEYS = ["gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  var ESTELLE = "Estelle Manor, Eynsham Park, North Leigh, Witney, OX29 6PN";
  var OXFORD = "Oxford City Centre (including Railway Station)";
  var started = false;
  var repaint = function () {};

  function adParams() {
    var incoming = new URLSearchParams(window.location.search);
    var out = new URLSearchParams();
    AD_KEYS.forEach(function (key) {
      var value = incoming.get(key);
      if (!value) return;
      if (key.indexOf("utm_") === 0) {
        if (/^[A-Za-z0-9][A-Za-z0-9 _+.|-]{0,79}$/.test(value) && !/@|\d{6,}|https?:|www\.|[<>]/i.test(value)) out.set(key, value);
      } else if (/^[A-Za-z0-9_.~-]{1,256}$/.test(value)) {
        out.set(key, value);
      }
    });
    return out;
  }

  function isAirport(value) {
    return /Airport$/.test(String(value || ""));
  }

  function vehicleLabel(value) {
    if (value === "standard") return "Standard Car";
    if (value === "8_seater") return "8 Seater";
    return "";
  }

  function airportName(id, row) {
    var name = (row && row.name) || id;
    return /airport$/i.test(name) ? name : name + " Airport";
  }

  function stateFrom(fromValue, toValue, vehicle, wantReturn) {
    var airportTrip = isAirport(fromValue) || isAirport(toValue);
    var returnJourney = Boolean(airportTrip && wantReturn);
    return {
      pickup: fromValue,
      destination: toValue,
      vehicle: vehicle || "",
      airportTrip: airportTrip,
      airportCollection: isAirport(fromValue),
      returnJourney: returnJourney,
      returnAirportCollection: returnJourney && isAirport(toValue),
    };
  }

  function quoteHref(state) {
    var params = adParams();
    params.set("pickup", state.pickup);
    params.set("destination", state.destination);
    if (state.vehicle) params.set("vehicle", state.vehicle);
    if (state.airportCollection) params.set("airportCollection", "1");
    if (state.returnJourney) {
      params.set("bookingType", "return");
      if (state.returnAirportCollection) params.set("returnAirportCollection", "1");
    }
    return "/contact?" + params.toString() + "#booking";
  }

  function whatsappText(state) {
    var vehicle = vehicleLabel(state.vehicle);
    var lines = [
      "Hi Spires Taxis, I would like a private transfer for Estelle Manor.",
      "",
      "From: " + state.pickup,
      "To: " + state.destination,
      "One way or return: " + (state.returnJourney ? "Return" : "One way"),
      state.airportCollection ? "Flight number:" : "Date and pickup time:",
      "Passengers:",
      "Luggage:",
      vehicle ? "Vehicle: " + vehicle : "Vehicle:",
    ];
    return lines.join("\n");
  }

  function whatsappHref(state) {
    return "https://wa.me/447776897772?text=" + encodeURIComponent(whatsappText(state));
  }

  function priced(state) {
    if (!window.SPIRES_estelleFare || !state.vehicle) return null;
    return window.SPIRES_estelleFare({
      pickup: state.pickup,
      destination: state.destination,
      vehicle: state.vehicle,
      bookingType: state.returnJourney ? "return" : "one_way",
    });
  }

  function boot() {
    if (started) {
      repaint();
      return;
    }
    var from = document.getElementById("estelle-from");
    var to = document.getElementById("estelle-to");
    var fares = window.SPIRES_ESTELLE_FARES;
    if (!from || !to || !fares) return;
    started = true;

    var airports = [];
    Object.keys(fares).forEach(function (id) {
      if (!fares[id] || !fares[id].standard) return;
      airports.push(airportName(id, fares[id]));
    });
    var places = [ESTELLE, OXFORD].concat(airports);
    function fillSelect(select, selected) {
      select.innerHTML = places.map(function (place) {
        return "<option" + (place === selected ? " selected" : "") + ">" + place + "</option>";
      }).join("");
    }
    fillSelect(from, ESTELLE);
    fillSelect(to, airports[0] || ESTELLE);

    var swap = document.getElementById("estelle-swap");
    var returnWrap = document.getElementById("estelle-return");
    var returnBox = document.getElementById("estelle-return-check");
    var note = document.getElementById("estelle-journey-note");

    function current(vehicle) {
      return stateFrom(from.value, to.value, vehicle, returnBox && returnBox.checked);
    }

    function paint() {
      var same = from.value === to.value;
      var airportTrip = isAirport(from.value) || isAirport(to.value);
      if (returnWrap) returnWrap.hidden = !airportTrip;
      if (returnBox && !airportTrip) returnBox.checked = false;
      var sample = current("standard");
      var fare = same ? null : priced(sample);
      if (note) {
        if (same) note.textContent = "Choose two different places.";
        else if (!airportTrip && fare && fare.amount != null) {
          var eight = priced(current("8_seater"));
          note.textContent = "Oxford City Centre, including the railway station, is £" + fare.amount + " each way for a Standard Car" + (eight && eight.amount != null ? " and £" + eight.amount + " for an 8 Seater" : "") + ". The same fare applies in either direction. There is no separate return fare.";
        }
        else if (!fare || fare.amount == null) note.textContent = "This journey is quoted individually. Birmingham, Bristol and London City Airport are not on the fixed fare table.";
        else if (sample.returnJourney) note.textContent = "Return total £" + fare.amount + " for a Standard Car. This is the price for both journeys. The same fare applies in either direction.";
        else note.textContent = "Standard Car one way £" + fare.amount + ". The same fare applies in either direction.";
      }
      document.querySelectorAll(".js-estelle-quote").forEach(function (link) {
        var journey = current(link.getAttribute("data-vehicle") || "");
        link.setAttribute("href", same ? "#estelle-journey" : quoteHref(journey));
        link.setAttribute("aria-disabled", same ? "true" : "false");
      });
      var href = whatsappHref(current(""));
      document.querySelectorAll("a[href*='wa.me/447776897772'], a[href*='api.whatsapp.com/']").forEach(function (link) {
        if (link.getAttribute("data-wa-preserve") === "true") return;
        if (link.classList.contains("js-estelle-whatsapp") && link.getAttribute("data-vehicle")) return;
        link.setAttribute("href", href);
      });
      document.querySelectorAll(".js-estelle-whatsapp[data-vehicle]").forEach(function (link) {
        link.setAttribute("href", whatsappHref(current(link.getAttribute("data-vehicle") || "")));
      });
      var barQuote = document.querySelector(".mobile-book-bar a.btn--primary");
      if (barQuote) {
        barQuote.textContent = "Request a quote";
        barQuote.setAttribute("href", same ? "#estelle-journey" : quoteHref(current("")));
        barQuote.removeAttribute("target");
      }
    }
    repaint = paint;

    from.addEventListener("change", paint);
    to.addEventListener("change", paint);
    if (returnBox) returnBox.addEventListener("change", paint);
    if (swap) {
      swap.addEventListener("click", function () {
        var nextFrom = to.value;
        to.value = from.value;
        from.value = nextFrom;
        paint();
      });
    }
    document.querySelectorAll("[data-estelle-airport]").forEach(function (button) {
      button.addEventListener("click", function () {
        var airport = button.getAttribute("data-estelle-airport");
        if (button.getAttribute("data-estelle-direction") === "from-airport") {
          from.value = airport;
          to.value = ESTELLE;
        } else {
          from.value = ESTELLE;
          to.value = airport;
        }
        paint();
        var journey = document.getElementById("estelle-journey");
        if (journey && journey.scrollIntoView) journey.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    paint();
  }

  boot();
  document.addEventListener("DOMContentLoaded", boot);
  document.addEventListener("spires-prices-ready", boot);
})();
