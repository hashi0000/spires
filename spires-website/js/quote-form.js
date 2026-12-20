(function () {
  var form = document.getElementById("booking-form");
  if (!form) return;
  var journey = document.getElementById("journey");
  var returnFields = document.getElementById("return-fields");
  function toggleReturn() {
    if (!returnFields) return;
    var isReturn = journey && journey.value === "return";
    returnFields.hidden = !isReturn;
  }
  if (journey) journey.addEventListener("change", toggleReturn);
  toggleReturn();

  var agreedBox = form.querySelector("[name='termsAccepted']");
  var termsError = document.getElementById("terms-agreement-error");
  if (agreedBox) {
    agreedBox.addEventListener("invalid", function (event) {
      event.preventDefault();
      if (termsError) termsError.hidden = false;
    });
    agreedBox.addEventListener("change", function () {
      if (agreedBox.checked && termsError) termsError.hidden = true;
    });
  }

  var sending = false;
  form.addEventListener("submit", function (event) {
    if (sending) {
      event.preventDefault();
      return;
    }
    var agreed = form.querySelector("[name='termsAccepted']");
    var termsError = document.getElementById("terms-agreement-error");
    if (!agreed || !agreed.checked) {
      event.preventDefault();
      if (termsError) termsError.hidden = false;
      if (agreed) agreed.focus();
      return;
    }
    if (termsError) termsError.hidden = true;
    event.preventDefault();
    sending = true;
    var data = new FormData(form);
    var phoneCheck = window.SpiresGuestPhone ? window.SpiresGuestPhone.check(data.get("phone")) : { ok: Boolean(String(data.get("phone") || "").trim()), error: "A telephone number is required for journey coordination and driver communication." };
    if (!phoneCheck.ok) {
      sending = false;
      window.alert(phoneCheck.error);
      return;
    }
    var payload = {
      name: data.get("name"),
      email: data.get("email"),
      phone: data.get("phone"),
      service: data.get("service"),
      pickup: data.get("pickup"),
      destination: data.get("destination"),
      date: data.get("date"),
      time: data.get("time"),
      bookingType: data.get("bookingType"),
      vehicleType: data.get("vehicleType"),
      passengers: data.get("passengers"),
      message: data.get("message"),
      termsAccepted: true,
      termsVersion: "2026-12-09",
      returnDateTime: data.get("bookingType") === "return" && data.get("returnDate") && data.get("returnTime")
        ? String(data.get("returnDate")) + "T" + String(data.get("returnTime"))
        : "",
      returnPickupLocation: data.get("returnPickupLocation") || "",
      returnDestination: data.get("returnDestination") || "",
      _gotcha: data.get("_gotcha") || "",
    };
    var button = form.querySelector("button[type='submit']");
    if (button) button.disabled = true;
    Promise.resolve(window.SpiresMeasurement ? window.SpiresMeasurement.attribution().catch(function () { return null; }) : null).then(function (attribution) {
      payload.marketingAttribution = attribution;
      var quoteEndpoint = (location.hostname === "127.0.0.1" || location.hostname === "localhost")
        ? "http://127.0.0.1:5001/demo-spires/us-central1/submitWebsiteQuote"
        : "https://us-central1-spires-taxis.cloudfunctions.net/submitWebsiteQuote";
      return fetch(quoteEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      });
    })
      .then(function (res) {
        return res.json().then(function (body) {
          return { ok: res.ok, body: body };
        });
      })
      .then(function (result) {
        if (!result.ok || !result.body.ok || !result.body.bookingNumber) {
          throw new Error((result.body && result.body.error) || "We could not save your quote request.");
        }
        if (!result.body.duplicate && window.SpiresMeasurement) {
          try { window.SpiresMeasurement.lead(result.body.bookingNumber, "website", "quote"); } catch (err) { /* A saved quote must still show success. */ }
        }
        window.location.href = "/thank-you";
      })
      .catch(function (err) {
        sending = false;
        if (button) button.disabled = false;
        window.alert(err.message || "We could not save your quote request. Please call or WhatsApp us.");
      });
  });
})();
