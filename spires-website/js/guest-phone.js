(function (root) {
  var REQUIRED = "A telephone number is required for journey coordination and driver communication. Enter a UK or international number we can call.";
  var INVALID = "Enter a telephone number we can call, with the country code if you are outside the UK. This number is required for journey coordination and driver communication.";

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

  function check(value) {
    var raw = String(value || "").trim();
    if (!raw) return { ok: false, error: REQUIRED };
    var compactValue = compact(raw);
    if (!/^\+?[0-9]{8,15}$/.test(compactValue) || placeholder(compactValue)) {
      return { ok: false, error: INVALID };
    }
    return { ok: true, phone: compactValue };
  }

  root.SpiresGuestPhone = { check: check, REQUIRED: REQUIRED, INVALID: INVALID };
})(window);
