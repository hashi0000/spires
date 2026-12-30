// GENERATED from functions/src. Edit the source, then run tools/sync-document-renderer.cjs.
/** UK journey times are Europe/London wall times, not the customer's device zone. */
export function londonParts(ms) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/London",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(new Date(ms));
    const read = (type) => parts.find((part) => part.type === type)?.value || "";
    return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour"), minute: read("minute") };
}
export function londonWallTimeToUtcMs(local) {
    const match = String(local || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (!match)
        return null;
    const [, year, month, day, hour, minute] = match;
    const guessed = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
    const shown = londonParts(guessed);
    const shownMs = Date.UTC(Number(shown.year), Number(shown.month) - 1, Number(shown.day), Number(shown.hour), Number(shown.minute));
    const corrected = guessed - (shownMs - guessed);
    const check = londonParts(corrected);
    if (check.year === year && check.month === month && check.day === day && check.hour === hour && check.minute === minute)
        return corrected;
    const folded = corrected - 60 * 60 * 1000;
    const foldedCheck = londonParts(folded);
    if (foldedCheck.year === year && foldedCheck.month === month && foldedCheck.day === day && foldedCheck.hour === hour && foldedCheck.minute === minute)
        return folded;
    return corrected;
}
export function parseJourneyInstant(value) {
    if (value == null || value === "")
        return null;
    if (typeof value === "object" && value !== null && "toDate" in value && typeof value.toDate === "function") {
        return value.toDate();
    }
    if (value instanceof Date)
        return Number.isNaN(value.getTime()) ? null : value;
    const raw = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const noon = Date.parse(`${raw}T12:00:00.000Z`);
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
export function londonYmd(ms) {
    const parts = londonParts(ms);
    return `${parts.year}-${parts.month}-${parts.day}`;
}
