(function (root) {
  var REQUIRED = "A mobile number is required for journey coordination and driver communication. Enter a UK or international mobile number we can call.";
  var INVALID = "Enter a mobile number we can call, with the country code if you are outside the UK. UK landlines cannot be used for a new website enquiry.";

  function compact(value) {
    return String(value || "").trim().replace(/[\s().-]/g, "");
  }

  function digits(value) {
    return compact(value).replace(/^\+/, "");
  }

  function placeholder(value) {
    var d = digits(value);
    if (!d) return false;
    if (/^(\d)\1+$/.test(d)) return true;
    if ("01234567890123456789".indexOf(d) >= 0 || "98765432109876543210".indexOf(d) >= 0) return true;
    var nonZero = d.replace(/0/g, "");
    if (d.length >= 8 && nonZero.length <= 2 && uniqueChars(nonZero) <= 1) return true;
    return false;
  }

  function uniqueChars(value) {
    var seen = {};
    var count = 0;
    for (var i = 0; i < value.length; i += 1) {
      if (!seen[value.charAt(i)]) {
        seen[value.charAt(i)] = true;
        count += 1;
      }
    }
    return count;
  }

  function ukNational(d) {
    if (d.indexOf("44") === 0 && d.length >= 12) return "0" + d.slice(2);
    return d;
  }

  function isUk(compactValue) {
    var d = digits(compactValue);
    if (compactValue.charAt(0) === "+" && d.indexOf("44") !== 0) return false;
    var national = ukNational(d);
    return national.charAt(0) === "0" && national.length === 11;
  }

  function isUkMobile(compactValue) {
    return /^07\d{9}$/.test(ukNational(digits(compactValue)));
  }

  function check(value) {
    var raw = String(value || "").trim();
    if (!raw) return { ok: false, error: REQUIRED };
    var compactValue = compact(raw);
    if (!/^\+?[0-9]{8,15}$/.test(compactValue) || placeholder(compactValue)) {
      return { ok: false, error: INVALID };
    }
    if (isUk(compactValue) && !isUkMobile(compactValue)) {
      return { ok: false, error: INVALID };
    }
    return { ok: true, phone: compactValue };
  }

  root.SpiresGuestPhone = { check: check, REQUIRED: REQUIRED, INVALID: INVALID };
})(window);
