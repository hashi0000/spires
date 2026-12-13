/**
 * Soho Farmhouse journey selector.
 * Fares come from SPIRES_sohoFare. Advertising parameters stay on the quote URL.
 */
(function () {
  var AD_KEYS = ["gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  var VENUE = "Soho Farmhouse";
  var OXFORD = "Oxford City Centre (including Railway Station)";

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

  function money(amount) {
    return amount == null ? "Request a quote" : "£" + amount;
  }

  function cell(label, amount, note) {
    return "<td data-label=\"" + label + "\"><span class=\"fare-amount\">" + money(amount) + "</span>" + (note || "") + "</td>";
  }

  function saveNote(oneWay, ret) {
    if (oneWay == null || ret == null) return "";
    var save = oneWay * 2 - ret;
    if (save <= 0) return "";
    return "<span class=\"fare-save\">Save £" + save + " on a return</span>";
  }

  function fillPrices() {
    var fares = window.SPIRES_SOHO_FARES;
    var body = document.getElementById("soho-airport-rows");
    if (!fares || !body) return;
    body.innerHTML = ["heathrow", "gatwick", "luton", "stansted", "birmingham", "bristol", "londonCity"].map(function (id) {
      var row = fares[id];
      return "<tr" + (id === "heathrow" ? " class=\"airport-fare-table__row--featured\"" : "") + "><th scope=\"row\">" + row.name + "</th>" + cell("Standard Car one way", row.standard.oneWay) + cell("Standard Car return", row.standard.return, saveNote(row.standard.oneWay, row.standard.return)) + cell("8 Seater one way", row.eight.oneWay) + cell("8 Seater return", row.eight.return, saveNote(row.eight.oneWay, row.eight.return)) + "</tr>";
    }).join("");
  }

  function boot() {
    fillPrices();
    var place = document.getElementById("soho-place");
    var fares = document.getElementById("soho-fares");
    if (!place || !fares || !window.SPIRES_sohoFare) return;
    var returnBox = document.getElementById("soho-return-check");
    var params = new URLSearchParams(window.location.search);
    if ((params.get("airport") || "").toLowerCase() === "heathrow" || window.location.hash === "#heathrow") {
      var airportMode = document.querySelector("input[name='soho-mode'][value='airport']");
      var toVenue = document.querySelector("input[name='soho-direction'][value='to-venue']");
      if (airportMode) airportMode.checked = true;
      if (toVenue) toVenue.checked = true;
      place.value = "Heathrow Airport";
    }

    function current(vehicle) {
      var mode = selected("soho-mode") || "oxford";
      var toVenue = selected("soho-direction") === "to-venue";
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
        returnAirportCollection: wantReturn && /Airport$/.test(destination)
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
      return window.SPIRES_sohoFare({
        pickup: state.pickup,
        destination: state.destination,
        vehicle: state.vehicle,
        bookingType: state.returnJourney ? "return" : "one_way"
      });
    }

    function paint() {
      var sample = current("");
      var airport = sample.airportTrip;
      var placeField = document.getElementById("soho-place-field");
      var returnWrap = document.getElementById("soho-return");
      var offer = document.getElementById("soho-return-offer");
      var compare = document.getElementById("soho-compare");
      if (placeField) placeField.hidden = !airport;
      if (returnWrap) returnWrap.hidden = !airport;
      if (returnBox && !airport) returnBox.checked = false;
      var fromHeathrow = airport && place.value === "Heathrow Airport" && selected("soho-direction") === "to-venue" && !(returnBox && returnBox.checked);
      if (offer) offer.hidden = !fromHeathrow;
      if (compare) compare.hidden = !airport;
      var route = document.getElementById("soho-route");
      if (route) route.textContent = sample.pickup + " to " + sample.destination + (sample.returnJourney ? ". Return total for both journeys." : airport ? ". One way." : ". Each way. The same fare applies in either direction.");
      var standard = current("standard");
      var eight = current("8_seater");
      var standardFare = fareFor(standard);
      var eightFare = fareFor(eight);
      var oneWayStandard = fareFor(Object.assign({}, standard, { returnJourney: false }));
      var save = "";
      if (standard.returnJourney && standardFare && standardFare.amount != null && oneWayStandard && oneWayStandard.amount != null && oneWayStandard.amount * 2 > standardFare.amount) {
        save = "<p class=\"venue-fare__save\">Save £" + (oneWayStandard.amount * 2 - standardFare.amount) + " on the return.</p>";
      }
      var fromVenue = /soho farmhouse/i.test(standard.pickup);
      var supplement = standard.returnJourney ? 25 : (fromVenue ? 15 : 10);
      fares.innerHTML = [
        card("Standard Car", "Hyundai Ioniq or similar", standardFare && standardFare.amount != null ? "£" + standardFare.amount : "Request a quote", "standard", "<p class=\"venue-fare__extra\">Optional Toyota RAV4 Hybrid, if we confirm it: £" + supplement + (standard.returnJourney ? " extra for both journeys." : " extra.") + "</p>"),
        card("8 Seater", "Mercedes Vito or similar", eightFare && eightFare.amount != null ? "£" + eightFare.amount : "Request a quote", "8_seater", "")
      ].join("") + save;
      document.querySelectorAll(".js-soho-quote").forEach(function (link) {
        link.setAttribute("href", quoteHref(current(link.getAttribute("data-vehicle") || "")));
      });
      var text = "Hi Spires Taxis, I would like a private transfer for Soho Farmhouse.\n\nFrom: " + sample.pickup + "\nTo: " + sample.destination + "\nOne way or return: " + (sample.returnJourney ? "Return" : "One way");
      document.querySelectorAll(".js-soho-whatsapp").forEach(function (link) {
        if (link.getAttribute("data-wa-preserve") === "true") return;
        link.setAttribute("href", "https://wa.me/447776897772?text=" + encodeURIComponent(text));
      });
    }

    function card(title, example, amount, vehicle, extra) {
      return "<article class=\"venue-fare\"><h3>" + title + "</h3><p>" + example + "</p><p class=\"venue-fare__amount\">" + amount + "</p>" + extra + "<a class=\"btn btn--primary js-soho-quote\" data-vehicle=\"" + vehicle + "\" href=\"#soho-journey\">Request a quote</a></article>";
    }

    document.querySelectorAll("input[name='soho-mode'], input[name='soho-direction']").forEach(function (input) {
      input.addEventListener("change", paint);
    });
    place.addEventListener("change", paint);
    if (returnBox) returnBox.addEventListener("change", paint);
    var addReturn = document.getElementById("soho-add-return");
    if (addReturn) addReturn.addEventListener("click", function () {
      if (returnBox) returnBox.checked = true;
      paint();
    });
    paint();
  }

  fillPrices();
  if (document.readyState === "complete") boot();
  else document.addEventListener("DOMContentLoaded", boot);
})();
