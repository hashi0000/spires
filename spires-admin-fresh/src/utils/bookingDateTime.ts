/** Journey date and time inputs are Europe/London, not the admin device zone. */

function londonParts(ms: number) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const read = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return { year: read('year'), month: read('month'), day: read('day'), hour: read('hour'), minute: read('minute') };
}

function londonWallTimeToUtcMs(local: string): number | null {
  const match = String(local || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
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

function parseJourneyInstant(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const noon = Date.parse(`${raw}T12:00:00.000Z`);
    return Number.isNaN(noon) ? null : new Date(noon);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw) && !/[zZ]|[+-]\d{2}:\d{2}$/.test(raw)) {
    const ms = londonWallTimeToUtcMs(raw);
    return ms == null ? null : new Date(ms);
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function toDatetimeLocalValue(value: string | Date | undefined | null): string {
  if (!value) return '';
  const d = parseJourneyInstant(value);
  if (!d) return '';
  const parts = londonParts(d.getTime());
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function fromDatetimeLocalValue(local: string): string {
  if (!local) return new Date().toISOString();
  const ms = londonWallTimeToUtcMs(local);
  return ms == null ? new Date().toISOString() : new Date(ms).toISOString();
}

export function toDateInputValue(value: string | Date | undefined | null): string {
  const local = toDatetimeLocalValue(value);
  return local.slice(0, 10);
}

export function toTimeInputValue(value: string | Date | undefined | null): string {
  const local = toDatetimeLocalValue(value);
  return local.slice(11, 16);
}

export function fromDateAndTime(date: string, time: string): string {
  if (!date || !time) return new Date().toISOString();
  return fromDatetimeLocalValue(`${date}T${time}`);
}

export function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addLocalDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}
