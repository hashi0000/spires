(function () {
  var WORDING = "Please note that additional charges apply to journeys taking place on Christmas Day, Boxing Day, New Year's Eve and New Year's Day. Any applicable seasonal surcharge will be included in your quotation before your booking is confirmed.";
  var DATES = {
    "2026-12-25": true,
    "2026-12-26": true,
    "2026-12-31": true,
    "2027-01-01": true
  };

  function londonDate(now) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(now || new Date());
  }

  function seasonOpen(now) {
    return londonDate(now) <= "2027-01-01";
  }

  function isSeasonalDate(value) {
    var day = String(value || "").slice(0, 10);
    return Boolean(DATES[day]);
  }

  function fieldValue(id) {
    var field = document.getElementById(id);
    return field ? field.value : "";
  }

  function fieldVisible(id) {
    var field = document.getElementById(id);
    if (!field) return false;
    if (field.closest("[hidden]")) return false;
    return true;
  }

  function bookingNoticeText() {
    if (!seasonOpen()) return "";
    var outbound = isSeasonalDate(fieldValue("date")) || (fieldVisible("arrival-date") && isSeasonalDate(fieldValue("arrival-date")));
    var returning = fieldVisible("return-date") && (
      isSeasonalDate(fieldValue("return-date")) ||
      (fieldVisible("return-arrival-date") && isSeasonalDate(fieldValue("return-arrival-date")))
    );
    if (!outbound && !returning) return "";
    return WORDING;
  }

  function refreshBookingNotice() {
    var notice = document.getElementById("seasonal-booking-notice");
    if (!notice) return;
    var text = bookingNoticeText();
    notice.hidden = !text;
    notice.textContent = text;
  }

  function revealStaticNotices() {
    var notices = document.querySelectorAll("[data-seasonal-notice]");
    var open = seasonOpen();
    for (var i = 0; i < notices.length; i += 1) {
      notices[i].hidden = !open;
    }
  }

  function start() {
    revealStaticNotices();
    var form = document.getElementById("booking-form");
    if (!form) return;
    refreshBookingNotice();
    form.addEventListener("change", refreshBookingNotice);
    form.addEventListener("input", refreshBookingNotice);
  }

  window.SpiresSeasonalNotice = {
    wording: WORDING,
    londonDate: londonDate,
    seasonOpen: seasonOpen,
    isSeasonalDate: isSeasonalDate,
    bookingNoticeText: bookingNoticeText
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
