/**
 * Estelle Manor journey selector.
 * Fares come from SPIRES_estelleFare. Advertising parameters stay on the quote URL.
 */
(function () {
  var AD_KEYS = ["gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  var VENUE = "Estelle Manor, Eynsham Park, North Leigh, Witney, OX29 6PN";
  var OXFORD = "Oxford City Centre (including Railway Station)";
  var started = false;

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

  function selected(name) {
    var field = document.querySelector("input[name='" + name + "']:checked");
    return field ? field.value : "";
  }

  function rav4Pounds(pickup, isReturn) {
    var fromVenue = /estelle manor|eynskam hall|ox29\s*6pn/i.test(pickup);
    if (isReturn) return 25;
    return fromVenue ? 15 : 10;
  }

  function boot() {
    if (started) return;
    var place = document.getElementById("estelle-place");
    var fares = document.getElementById("estelle-fares");
    if (!place || !fares || !window.SPIRES_estelleFare) return;
    started = true;
    var returnBox = document.getElementById("estelle-return-check");
    var params = new URLSearchParams(window.location.search);
    if ((params.get("airport") || "").toLowerCase() === "heathrow" || window.location.hash === "#heathrow") {
      var airportMode = document.querySelector("input[name='estelle-mode'][value='airport']");
      var toVenue = document.querySelector("input[name='estelle-direction'][value='to-venue']");
      if (airportMode) airportMode.checked = true;
      if (toVenue) toVenue.checked = true;
      place.value = "Heathrow Airport";
    }

    function current(vehicle) {
      var mode = selected("estelle-mode") || "airport";
      var toVenue = selected("estelle-direction") === "to-venue";
      var other = mode === "oxford" ? OXFORD : place.value;
      var airportTrip = mode === "airport";
      var wantReturn = Boolean(airportTrip && returnBox && returnBox.checked);
      var pickup = toVenue ? other : VENUE;
      var destination = toVenue ? VENUE : other;
      return {
        pickup: pickup,
        destination: destination,
        vehicle: vehicle || "",
        airportTrip: airportTrip,
        airportCollection: /Airport$/.test(pickup),
        returnJourney: wantReturn,
        returnAirportCollection: wantReturn && /Airport$/.test(destination),
        other: other
      };
    }

    function quoteHref(state) {
      var query = adParams();
      query.set("pickup", state.pickup);
      query.set("destination", state.destination);
      if (state.vehicle) query.set("vehicle", state.vehicle);
      if (state.airportCollection) query.set("airportCollection", "1");
      if (state.returnJourney) {
        query.set("bookingType", "return");
        if (state.returnAirportCollection) query.set("returnAirportCollection", "1");
      }
      return "/contact?" + query.toString() + "#booking";
    }

    function fareFor(state) {
      if (!state.vehicle) return null;
      return window.SPIRES_estelleFare({
        pickup: state.pickup,
        destination: state.destination,
        vehicle: state.vehicle,
        bookingType: state.returnJourney ? "return" : "one_way"
      });
    }

    function money(fare) {
      if (!fare || fare.amount == null) return "Request a quote";
      return "£" + fare.amount;
    }

    function paint() {
      var sample = current("");
      var airport = sample.airportTrip;
      var placeField = document.getElementById("estelle-place-field");
      var returnWrap = document.getElementById("estelle-return");
      var offer = document.getElementById("estelle-return-offer");
      var compare = document.getElementById("estelle-compare");
      if (placeField) placeField.hidden = !airport;
      if (returnWrap) returnWrap.hidden = !airport;
      if (returnBox && !airport) returnBox.checked = false;
      var fromHeathrow = airport && place.value === "Heathrow Airport" && selected("estelle-direction") === "to-venue" && !(returnBox && returnBox.checked);
      if (offer) offer.hidden = !fromHeathrow;
      if (compare) compare.hidden = !airport;
      var route = document.getElementById("estelle-route");
      if (route) {
        route.textContent = sample.pickup + " to " + sample.destination + (sample.returnJourney ? ". Return total for both journeys." : airport ? ". One way." : ". Each way. The same fare applies in either direction.");
      }
      var standard = current("standard");
      var eight = current("8_seater");
      var standardFare = fareFor(standard);
      var eightFare = fareFor(eight);
      var oneWayStandard = fareFor(Object.assign({}, standard, { returnJourney: false }));
      var save = "";
      if (standard.returnJourney && standardFare && standardFare.amount != null && oneWayStandard && oneWayStandard.amount != null && oneWayStandard.amount * 2 > standardFare.amount) {
        save = "<p class=\"venue-fare__save\">Save £" + (oneWayStandard.amount * 2 - standardFare.amount) + " on the return.</p>";
      }
      var supplement = rav4Pounds(standard.pickup, standard.returnJourney);
      fares.innerHTML = [
        card("Standard Car", "Hyundai Ioniq or similar", money(standardFare), "standard", "<p class=\"venue-fare__extra\">Optional Toyota RAV4 Hybrid, if we confirm it: £" + supplement + (standard.returnJourney ? " extra for both journeys." : " extra.") + "</p>"),
        card("8 Seater", "Mercedes Vito or similar", money(eightFare), "8_seater", "")
      ].join("") + save;
      document.querySelectorAll(".js-estelle-quote").forEach(function (link) {
        link.setAttribute("href", quoteHref(current(link.getAttribute("data-vehicle") || "")));
      });
      var text = "Hi Spires Taxis, I would like a private transfer for Estelle Manor.\n\nFrom: " + sample.pickup + "\nTo: " + sample.destination + "\nOne way or return: " + (sample.returnJourney ? "Return" : "One way");
      document.querySelectorAll(".js-estelle-whatsapp").forEach(function (link) {
        if (link.getAttribute("data-wa-preserve") === "true") return;
        link.setAttribute("href", "https://wa.me/447776897772?text=" + encodeURIComponent(text));
      });
    }

    function card(title, example, amount, vehicle, extra) {
      return "<article class=\"venue-fare\"><h3>" + title + "</h3><p>" + example + "</p><p class=\"venue-fare__amount\">" + amount + "</p>" + extra + "<a class=\"btn btn--primary js-estelle-quote\" data-vehicle=\"" + vehicle + "\" href=\"#estelle-journey\">Request a quote</a></article>";
    }

    document.querySelectorAll("input[name='estelle-mode'], input[name='estelle-direction']").forEach(function (input) {
      input.addEventListener("change", paint);
    });
    place.addEventListener("change", paint);
    if (returnBox) returnBox.addEventListener("change", paint);
    var addReturn = document.getElementById("estelle-add-return");
    if (addReturn) addReturn.addEventListener("click", function () {
      if (returnBox) returnBox.checked = true;
      paint();
    });
    paint();
  }

  boot();
  document.addEventListener("DOMContentLoaded", boot);
  document.addEventListener("spires-prices-ready", boot);
})();
