/** Completion timing in Europe/London. A future date cannot be completed. */

export type CompletionDecision =
  | { ok: true; early: false }
  | { ok: true; early: true }
  | { ok: false; early?: boolean; error: string };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function londonParts(now: Date): { ymd: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const read = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return {
    ymd: `${read("year")}-${read("month")}-${read("day")}`,
    minutes: Number(read("hour")) * 60 + Number(read("minute")),
  };
}

export function journeyInstant(value: unknown): Date | null {
  if (!value) return null;
  if (typeof (value as { toDate?: () => Date }).toDate === "function") {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function completionTimingDecision(input: {
  when?: unknown;
  now?: Date;
  overrideReason?: unknown;
}): CompletionDecision {
  const instant = journeyInstant(input.when);
  if (!instant) return { ok: false, error: "A pickup time is required before this journey can be marked completed." };
  const now = londonParts(input.now || new Date());
  const pickup = londonParts(instant);
  if (pickup.ymd > now.ymd) {
    return { ok: false, error: "This journey is scheduled for a future date and cannot be marked completed." };
  }
  if (pickup.ymd === now.ymd && pickup.minutes > now.minutes) {
    if (text(input.overrideReason).length < 3) {
      return { ok: false, early: true, error: "The pickup time has not arrived. Record a reason before completing this journey." };
    }
    return { ok: true, early: true };
  }
  return { ok: true, early: false };
}

export function legPickup(
  booking: { pickupTime?: unknown; dateTime?: unknown; returnPickupTime?: unknown; returnDateTime?: unknown },
  leg: "outbound" | "return"
): unknown {
  if (leg === "return") return booking.returnPickupTime || booking.returnDateTime || "";
  return booking.pickupTime || booking.dateTime || "";
}

export function completionPrompt(booking: {
  pickupTime?: unknown;
  dateTime?: unknown;
  returnPickupTime?: unknown;
  returnDateTime?: unknown;
}, leg: "outbound" | "return"): { ok: true; reason: string } | { ok: false; error: string } {
  const first = completionTimingDecision({ when: legPickup(booking, leg) });
  if (first.ok) return { ok: true, reason: "" };
  if (!first.early) return { ok: false, error: first.error };
  const reason = window.prompt("The pickup time has not arrived. Record why this journey is being completed now.") || "";
  const second = completionTimingDecision({ when: legPickup(booking, leg), overrideReason: reason });
  if (!second.ok) return { ok: false, error: second.error };
  return { ok: true, reason: reason.trim() };
}
