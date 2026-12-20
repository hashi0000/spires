/** Guest booking telephone checks. UK and international numbers are accepted. */

export const GUEST_PHONE_REQUIRED_MESSAGE =
  "A telephone number is required for journey coordination and driver communication. Enter a UK or international number we can call.";

export const GUEST_PHONE_INVALID_MESSAGE =
  "Enter a telephone number we can call, with the country code if you are outside the UK. This number is required for journey coordination and driver communication.";

const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;

export function compactGuestPhone(value: string): string {
  return value.trim().replace(/[\s().-]/g, "");
}

export function guestPhoneDigits(value: string): string {
  return compactGuestPhone(value).replace(/^\+/, "");
}

function allSameDigit(digits: string): boolean {
  return /^(\d)\1+$/.test(digits);
}

function sequentialDigits(digits: string): boolean {
  return "01234567890123456789".includes(digits) || "98765432109876543210".includes(digits);
}

/** Obvious placeholders such as repeated or sequential digits. */
export function isPlaceholderGuestPhone(value: string): boolean {
  const digits = guestPhoneDigits(value);
  if (!digits) return false;
  if (allSameDigit(digits) || sequentialDigits(digits)) return true;
  if (/^0+$/.test(digits) || /^0+1+$/.test(digits)) return true;
  const nonZero = digits.replace(/0/g, "");
  if (digits.length >= 8 && nonZero.length <= 2 && new Set(nonZero.split("")).size <= 1) return true;
  return false;
}

/**
 * Require a real telephone number.
 * Empty, invalid, and placeholder values return null.
 */
export function requireGuestPhone(value: string): string | null {
  const compact = compactGuestPhone(value);
  if (!compact) return null;
  if (!PHONE_PATTERN.test(compact)) return null;
  if (isPlaceholderGuestPhone(compact)) return null;
  return compact;
}

export function guestPhonesMatch(left: string, right: string): boolean {
  const a = guestPhoneDigits(left);
  const b = guestPhoneDigits(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const stripUk = (digits: string) => (digits.startsWith("44") && digits.length > 10 ? `0${digits.slice(2)}` : digits);
  return stripUk(a) === stripUk(b);
}
