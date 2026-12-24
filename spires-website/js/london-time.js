(function (root) {
  function londonParts(ms) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(ms));
    const read = function (type) {
      return (parts.find(function (part) { return part.type === type; }) || {}).value || "";
    };
    return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour"), minute: read("minute") };
  }

  function londonWallTimeToUtcMs(local) {
    const match = String(local || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (!match) return null;
    const year = match[1];
    const month = match[2];
    const day = match[3];
    const hour = match[4];
    const minute = match[5];
    const guessed = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
    const shown = londonParts(guessed);
    const shownMs = Date.UTC(Number(shown.year), Number(shown.month) - 1, Number(shown.day), Number(shown.hour), Number(shown.minute));
    const corrected = guessed - (shownMs - guessed);
    const check = londonParts(corrected);
    if (check.year === year && check.month === month && check.day === day && check.hour === hour && check.minute === minute) return corrected;
    const folded = corrected - 60 * 60 * 1000;
    const foldedCheck = londonParts(folded);
    if (foldedCheck.year === year && foldedCheck.month === month && foldedCheck.day === day && foldedCheck.hour === hour && foldedCheck.minute === minute) return folded;
    return corrected;
  }

  function parseJourneyInstant(value) {
    if (value == null || value === "") return null;
    if (typeof value.toDate === "function") return value.toDate();
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    const raw = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const noon = Date.parse(raw + "T12:00:00.000Z");
      return Number.isNaN(noon) ? null : new Date(noon);
    }
    const naive = raw.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2})?$/);
    if (naive) {
      const ms = londonWallTimeToUtcMs(naive[1]);
      return ms == null ? null : new Date(ms);
    }
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function formatLondon(value, options) {
    const date = parseJourneyInstant(value);
    if (!date) return "";
    return date.toLocaleString("en-GB", Object.assign({
      timeZone: "Europe/London",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }, options || {}));
  }

  function londonInputValue(value) {
    const date = parseJourneyInstant(value);
    if (!date) return "";
    const parts = londonParts(date.getTime());
    return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
  }

  function londonIso(date, time) {
    const ms = londonWallTimeToUtcMs(String(date || "") + "T" + String(time || ""));
    return ms == null ? "" : new Date(ms).toISOString();
  }

  const api = {
    londonWallTimeToUtcMs: londonWallTimeToUtcMs,
    parseJourneyInstant: parseJourneyInstant,
    formatLondon: formatLondon,
    londonInputValue: londonInputValue,
    londonIso: londonIso,
  };
  root.SpiresLondonTime = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
