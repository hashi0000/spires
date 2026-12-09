/**
 * Oxford / Soho Farmhouse quote links.
 * Uses the existing contact form prefill and keeps advertising parameters
 * on the quote URL. Return fares are offered only when an airport is selected.
 */
(function () {
  var AD_KEYS = ["gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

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
      returnAirportCollection: returnJourney && isAirport(toValue)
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
    var lines;
    if (state.airportCollection) {
      lines = [
        "Hi Spires Taxis, I'm enquiring about a " + state.pickup + " to " + state.destination + " transfer.",
        "",
        "Arrival date:",
        "Flight number:",
        "Arrival terminal:",
        "Destination address:",
        "Passengers:",
        "Luggage:",
        "One way or return: " + (state.returnJourney ? "Return" : ""),
        vehicle ? "Vehicle: " + vehicle : "Vehicle:",
        "",
        "Could you please confirm availability?"
      ];
    } else if (isAirport(state.destination)) {
      lines = [
        "Hi Spires Taxis, I'm enquiring about a " + state.pickup + " to " + state.destination + " transfer.",
        "",
        "Travel date:",
        "Preferred pickup time:",
        "Pickup address:",
        "Destination / terminal:",
        "Passengers:",
        "Luggage:",
        "One way or return: " + (state.returnJourney ? "Return" : ""),
        vehicle ? "Vehicle: " + vehicle : "Vehicle:",
        "",
        "Could you please confirm availability?"
      ];
    } else {
      lines = [
        "Hi Spires Taxis, I'm enquiring about a private transfer between " + state.pickup + " and " + state.destination + ".",
        "",
        "Travel date:",
        "Preferred pickup time:",
        "Pickup:",
        "Destination:",
        "Passengers:",
        "Luggage:",
        vehicle ? "Vehicle: " + vehicle : "Vehicle:",
        "",
        "Could you please confirm availability?"
      ];
    }
    return lines.join("\n");
  }

  function whatsappHref(state) {
    return "https://wa.me/447776897772?text=" + encodeURIComponent(whatsappText(state)).replace(/'/g, "%27");
  }

  function money(amount) {
    return amount == null ? "Not available" : "£" + amount;
  }

  function fillPrices() {
    var fares = window.SPIRES_SOHO_FARES;
    if (!fares) return;
    document.querySelectorAll("[data-soho-amount='oxford-standard']").forEach(function (node) {
      node.textContent = money(fares.oxford.standard.oneWay);
    });
    document.querySelectorAll("[data-soho-amount='oxford-eight']").forEach(function (node) {
      node.textContent = money(fares.oxford.eight.oneWay);
    });
    var note = document.getElementById("soho-zone-note");
    if (note) note.textContent = fares.note;
    var body = document.getElementById("soho-airport-rows");
    if (!body) return;
    body.innerHTML = ["heathrow", "gatwick", "luton", "stansted", "birmingham", "bristol", "londonCity"].map(function (id) {
      var row = fares[id];
      return "<tr><th scope=\"row\">" + row.name + "</th><td>" + money(row.standard.oneWay) + "</td><td>" + money(row.standard.return) + "</td><td>" + money(row.eight.oneWay) + "</td><td>" + money(row.eight.return) + "</td></tr>";
    }).join("");
  }

  function boot() {
    var from = document.getElementById("soho-from");
    var to = document.getElementById("soho-to");
    var swap = document.getElementById("soho-swap");
    var returnWrap = document.getElementById("soho-return");
    var returnBox = document.getElementById("soho-return-check");
    var note = document.getElementById("soho-journey-note");
    if (!from || !to) return;

    function current(vehicle) {
      return stateFrom(from.value, to.value, vehicle, returnBox && returnBox.checked);
    }

    function paint() {
      var same = from.value === to.value;
      var base = current("");
      if (returnWrap) returnWrap.hidden = !base.airportTrip;
      if (returnBox && !base.airportTrip) returnBox.checked = false;
      if (note) {
        note.textContent = same
          ? "Choose two different places."
          : base.airportTrip
            ? "The one way airport price is the same in either direction. Tick the box if you want a return fare."
            : "Oxford City Centre, including the railway station, is priced each way. A return fare is offered on airport routes only.";
      }
      document.querySelectorAll(".js-soho-quote").forEach(function (link) {
        var journey = current(link.getAttribute("data-vehicle") || "");
        link.setAttribute("href", same ? "#soho-journey" : quoteHref(journey));
        link.setAttribute("aria-disabled", same ? "true" : "false");
      });
      var href = whatsappHref(current(""));
      document.querySelectorAll("a[href*='wa.me/447776897772'], a[href*='api.whatsapp.com/']").forEach(function (link) {
        if (link.getAttribute("data-wa-preserve") === "true") return;
        if (link.classList.contains("js-soho-whatsapp") && link.getAttribute("data-vehicle")) return;
        link.setAttribute("href", href);
      });
      document.querySelectorAll(".js-soho-whatsapp[data-vehicle]").forEach(function (link) {
        link.setAttribute("href", whatsappHref(current(link.getAttribute("data-vehicle") || "")));
      });
      var barQuote = document.querySelector(".mobile-book-bar a.btn--primary");
      if (barQuote) {
        barQuote.textContent = "Request a quote";
        barQuote.setAttribute("href", same ? "#soho-journey" : quoteHref(current("")));
        barQuote.removeAttribute("target");
      }
    }

    function setAirport(airportName, reverse) {
      if (reverse) {
        from.value = airportName;
        to.value = "Soho Farmhouse";
      } else {
        from.value = "Soho Farmhouse";
        to.value = airportName;
      }
      paint();
    }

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
    document.querySelectorAll("[data-soho-airport]").forEach(function (button) {
      button.addEventListener("click", function () {
        setAirport(button.getAttribute("data-soho-airport"), button.getAttribute("data-soho-direction") === "from-airport");
        var journey = document.getElementById("soho-journey");
        if (journey && journey.scrollIntoView) journey.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    paint();
  }

  fillPrices();
  if (document.readyState === "complete") boot();
  else document.addEventListener("DOMContentLoaded", boot);
})();
