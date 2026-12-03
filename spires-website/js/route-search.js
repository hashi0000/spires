/**
 * Homepage route search. Matches public route and destination pages.
 * Fares are the published figures already on those pages.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SpiresRouteSearch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var ROUTES = [
    { title: "Oxford to Heathrow", direction: "Oxford → Heathrow", href: "/oxford-to-heathrow-taxi", fare: "Standard Car £92 one way", order: 1, aliases: ["heathrow", "lhr", "london heathrow", "heathrow airport", "heathro"] },
    { title: "Heathrow to Oxford", direction: "Heathrow → Oxford", href: "/heathrow-to-oxford-taxi", fare: "Standard Car £92 one way", order: 2, aliases: ["heathrow", "lhr", "london heathrow", "heathrow airport", "heathrow to oxford", "heathro"] },
    { title: "Heathrow to Oxford 8 Seater", direction: "Heathrow → Oxford", href: "/heathrow-to-oxford-8-seater", fare: "8 Seater £120 one way", aliases: ["heathrow 8 seater", "lhr 8 seater", "8 seater heathrow"] },
    { title: "Oxford to Gatwick", direction: "Oxford → Gatwick", href: "/oxford-to-gatwick-taxi", fare: "Standard Car £140 one way", aliases: ["gatwick", "lgw", "gatwick airport", "gatwik", "london gatwick"] },
    { title: "Oxford to Stansted", direction: "Oxford → Stansted", href: "/oxford-to-stansted-taxi", fare: "Standard Car £150 one way", aliases: ["stansted", "stn", "stanstead", "stansted airport"] },
    { title: "Oxford to Luton", direction: "Oxford → Luton", href: "/oxford-to-luton-taxi", fare: "Standard Car £105 one way", aliases: ["luton", "ltn", "luton airport"] },
    { title: "Oxford to Birmingham Airport", direction: "Oxford → Birmingham Airport", href: "/oxford-to-birmingham-airport-taxi", fare: "Standard Car £110 one way", aliases: ["birmingham airport", "bhx", "birmingham"] },
    { title: "Oxford to London City", direction: "Oxford → London City", href: "/oxford-to-london-city-airport-taxi", fare: "Standard Car £150 one way", aliases: ["london city", "lcy", "city airport", "london city airport"] },
    { title: "Oxford to Bristol Airport", direction: "Oxford → Bristol Airport", href: "/oxford-to-bristol-airport-taxi", fare: "Standard Car £165 one way", aliases: ["bristol airport", "brs", "bristol"] },
    { title: "Oxfordshire to Heathrow", direction: "Oxfordshire → Heathrow", href: "/oxfordshire-to-heathrow-airport-transfers", fare: "Oxford fare from £92 one way", aliases: ["oxfordshire heathrow", "oxfordshire to heathrow"] },
    { title: "Soho Farmhouse", direction: "Oxford City Centre, including Railway Station → Soho Farmhouse", href: "/oxford-to-soho-farmhouse-taxi", fare: "Standard Car £55 each way", aliases: ["soho", "soho farmhouse", "soho farm house", "farmhouse", "soho house farm", "oxford station"] },
    { title: "Estelle Manor", direction: "Estelle Manor → Heathrow or Oxford", href: "/estelle-manor-taxi", fare: "Quote on request", order: 9, aliases: ["estelle", "estelle manor", "estelle mannor", "eynsham hall", "eynsham park", "north leigh"] },
    { title: "Silverstone", direction: "Oxford → Silverstone", href: "/oxford-to-silverstone-taxi", fare: "", aliases: ["silverstone", "silverston", "silverstone circuit"] },
    { title: "British Grand Prix", direction: "Oxford → Silverstone", href: "/oxford-to-silverstone-grand-prix-taxi", fare: "Three day packages from £975", aliases: ["grand prix", "british grand prix", "f1 silverstone", "formula 1"] },
    { title: "Cotswolds trips", direction: "Oxford → Cotswolds", href: "/cotswolds-tours-from-oxford", fare: "From £180 for 4 hours", aliases: ["cotswolds", "cotswold", "burford", "bibury", "bourton"] },
    { title: "St Pancras", direction: "Oxford → St Pancras", href: "/oxford-to-st-pancras-taxi", fare: "", aliases: ["st pancras", "saint pancras", "eurostar", "kings cross international"] },
    { title: "Twickenham", direction: "Oxford → Twickenham", href: "/oxford-to-twickenham-taxi", fare: "Standard Car £230 return", aliases: ["twickenham", "twickenham rugby", "allianz stadium"] },
    { title: "Student taxis", direction: "Airport → Oxford accommodation", href: "/student-taxis", fare: "", aliases: ["student", "students", "university", "college arrival"] },
    { title: "Lord's", direction: "Oxford → Lord's", href: "/oxford-to-lords-cricket-ground", fare: "", aliases: ["lords", "lord's", "lords cricket"] },
    { title: "The Oval", direction: "Oxford → The Oval", href: "/oxford-to-the-oval", fare: "", aliases: ["oval", "the oval", "kennington"] },
    { title: "Wembley", direction: "Oxford → Wembley", href: "/oxford-to-wembley-stadium", fare: "", aliases: ["wembley"] },
    { title: "The O2", direction: "Oxford → The O2", href: "/oxford-to-the-o2-arena", fare: "", aliases: ["o2", "the o2", "north greenwich"] },
    { title: "Witney airport fares", direction: "Witney → Heathrow", href: "/witney-airport-transfers#airport-fares", fare: "Standard Car £108 one way", order: 10, aliases: ["witney", "witny", "whitney", "witney airport", "witney heathrow"] },
    { title: "Witney taxis", direction: "Witney local journeys", href: "/witney-taxis", fare: "", order: 11, aliases: ["witney taxis", "witney local", "whitney taxis"] },
    { title: "Bicester airport fares", direction: "Bicester → Heathrow", href: "/bicester-airport-transfers#airport-fares", fare: "Standard Car £110 one way", order: 12, aliases: ["bicester", "bicester village", "biceister", "bicester airport", "bicester heathrow"] },
    { title: "Bicester taxis", direction: "Bicester local journeys", href: "/bicester-taxis", fare: "", order: 13, aliases: ["bicester taxis", "bicester local"] },
    { title: "Abingdon airport fares", direction: "Abingdon → Heathrow", href: "/abingdon-airport-transfers#airport-fares", fare: "Standard Car £105 one way", order: 14, aliases: ["abingdon", "abington", "abingdon airport", "abingdon heathrow"] },
    { title: "Abingdon taxis", direction: "Abingdon local journeys", href: "/abingdon-taxis", fare: "", order: 15, aliases: ["abingdon taxis", "abington taxis"] },
    { title: "Didcot airport fares", direction: "Didcot → Heathrow", href: "/didcot-airport-transfers#airport-fares", fare: "Standard Car £110 one way", order: 16, aliases: ["didcot", "didcott", "didcot airport", "didcot heathrow"] },
    { title: "Didcot taxis", direction: "Didcot local journeys", href: "/didcot-taxis", fare: "", order: 17, aliases: ["didcot taxis"] },
    { title: "Banbury airport fares", direction: "Banbury airport prices", href: "/banbury-airport-transfers", fare: "", order: 18, aliases: ["banbury", "banbury airport", "banbury heathrow"] },
    { title: "Banbury to Oxford", direction: "Banbury → Oxford", href: "/banbury-to-oxford-taxi", fare: "", order: 19, aliases: ["banbury to oxford", "banbury oxford"] },
    { title: "Kidlington airport fares", direction: "Kidlington airport prices", href: "/kidlington-airport-transfers", fare: "", order: 20, aliases: ["kidlington", "kidlington airport"] },
    { title: "Kidlington taxis", direction: "Kidlington local journeys", href: "/kidlington-taxis", fare: "", order: 21, aliases: ["kidlington taxis"] },
    { title: "Wallingford airport fares", direction: "Wallingford airport prices", href: "/wallingford-airport-transfers", fare: "", order: 22, aliases: ["wallingford", "wallingford airport"] },
    { title: "Wallingford taxis", direction: "Wallingford local journeys", href: "/wallingford-taxis", fare: "", order: 23, aliases: ["wallingford taxis"] },
    { title: "Wantage airport fares", direction: "Wantage airport prices", href: "/wantage-airport-transfers", fare: "", order: 24, aliases: ["wantage", "wantage airport"] },
    { title: "Wantage taxis", direction: "Wantage local journeys", href: "/wantage-taxis", fare: "", order: 25, aliases: ["wantage taxis"] },
    { title: "Carterton airport fares", direction: "Carterton airport prices", href: "/carterton-airport-transfers", fare: "", order: 26, aliases: ["carterton", "carterton airport"] },
    { title: "Carterton taxis", direction: "Carterton local journeys", href: "/carterton-taxis", fare: "", order: 27, aliases: ["carterton taxis"] },
    { title: "Thame airport fares", direction: "Thame airport prices", href: "/thame-airport-transfers", fare: "", order: 28, aliases: ["thame", "thame airport"] },
    { title: "Thame taxis", direction: "Thame local journeys", href: "/thame-taxis", fare: "", order: 29, aliases: ["thame taxis"] },
    { title: "Henley on Thames taxis", direction: "Henley on Thames", href: "/henley-on-thames-taxis", fare: "", order: 30, aliases: ["henley", "henley on thames", "henley thames"] },
    { title: "Grove taxis", direction: "Grove local journeys", href: "/grove-taxis", fare: "", order: 31, aliases: ["grove", "grove oxfordshire"] },
    { title: "Woodstock taxis", direction: "Woodstock local journeys", href: "/woodstock-taxis", fare: "", order: 32, aliases: ["woodstock"] },
    { title: "Chipping Norton taxis", direction: "Chipping Norton", href: "/chipping-norton-taxis", fare: "", order: 33, aliases: ["chipping norton", "chippy", "chippingnorton"] }
  ];

  function normalise(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  }

  function scoreRoute(route, query) {
    var best = 0;
    var fields = [normalise(route.title), normalise(route.direction)].concat(route.aliases.map(normalise));
    for (var i = 0; i < fields.length; i++) {
      var field = fields[i];
      if (!field) continue;
      if (field === query) best = Math.max(best, i < 2 ? 90 : 100);
      else if (field.indexOf(query) === 0) best = Math.max(best, 70);
      else if (field.indexOf(query) !== -1) best = Math.max(best, 50);
    }
    return best;
  }

  function search(raw, limit) {
    var query = normalise(raw);
    var max = limit || 5;
    if (query.length < 2) return [];
    return ROUTES
      .map(function (route) { return { route: route, score: scoreRoute(route, query) }; })
      .filter(function (row) { return row.score > 0; })
      .sort(function (a, b) {
        return b.score - a.score || (a.route.order || 50) - (b.route.order || 50) || a.route.title.localeCompare(b.route.title);
      })
      .slice(0, max)
      .map(function (row) { return row.route; });
  }

  function quoteHref(text) {
    var note = String(text || "").trim().slice(0, 180);
    if (!note) return "/contact#booking";
    return "/contact?message=" + encodeURIComponent("Journey search: " + note) + "#booking";
  }

  function whatsappHref(text) {
    var note = String(text || "").trim();
    var message = "Hi Spires Taxis, I could not find this journey on the website: " + (note || "please quote my journey") + ".\n\nTravel date:\nPickup:\nDestination:\nPassengers:\nLuggage:\n\nCould you please confirm availability?";
    return "https://wa.me/447776897772?text=" + encodeURIComponent(message);
  }

  function boot() {
    var root = document.querySelector("[data-route-search]");
    if (!root) return;
    var input = root.querySelector("input");
    var results = root.querySelector("[data-route-results]");
    var empty = root.querySelector("[data-route-empty]");
    var quote = root.querySelector("[data-route-quote]");
    var whatsapp = root.querySelector("[data-route-whatsapp]");
    if (!input || !results || !empty) return;

    function paint() {
      var value = input.value;
      var query = normalise(value);
      if (!query) {
        results.hidden = true;
        results.innerHTML = "";
        empty.hidden = true;
        return;
      }
      var matches = search(value, 5);
      if (!matches.length) {
        results.hidden = true;
        results.innerHTML = "";
        empty.hidden = false;
        if (quote) quote.setAttribute("href", quoteHref(value));
        if (whatsapp) whatsapp.setAttribute("href", whatsappHref(value));
        return;
      }
      empty.hidden = true;
      results.hidden = false;
      results.innerHTML = matches.map(function (route) {
        var fare = route.fare ? "<span class=\"route-search__fare\">" + route.fare + "</span>" : "";
        return "<li><a href=\"" + route.href + "\"><span class=\"route-search__direction\">" + route.direction + "</span>" + fare + "</a></li>";
      }).join("");
    }

    input.addEventListener("input", paint);
    paint();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }

  return { search: search, quoteHref: quoteHref, whatsappHref: whatsappHref, normalise: normalise, ROUTES: ROUTES };
});
