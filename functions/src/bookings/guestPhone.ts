/** Guest booking mobile checks. UK numbers must be mobiles. International numbers are accepted when mobile and landline cannot be told apart. */

export const GUEST_PHONE_REQUIRED_MESSAGE =
  "A mobile number is required for journey coordination and driver communication. Enter a UK or international mobile number we can call.";

export const GUEST_PHONE_INVALID_MESSAGE =
  "Enter a mobile number we can call, with the country code if you are outside the UK. UK landlines cannot be used for a new website enquiry.";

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
function ukNationalDigits(digits: string): string {
  if (digits.startsWith("44") && digits.length >= 12) return `0${digits.slice(2)}`;
  return digits;
}

/** UK mobiles are 07 and 11 digits. Other UK numbers are treated as landlines. */
export function isUkMobileNumber(value: string): boolean {
  const national = ukNationalDigits(guestPhoneDigits(value));
  return /^07\d{9}$/.test(national);
}

export function isUkNumber(value: string): boolean {
  const compact = compactGuestPhone(value);
  const digits = guestPhoneDigits(compact);
  if (compact.startsWith("+") && !digits.startsWith("44")) return false;
  const national = ukNationalDigits(digits);
  return national.startsWith("0") && national.length === 11;
}

export function requireGuestPhone(value: string): string | null {
  const compact = compactGuestPhone(value);
  if (!compact) return null;
  if (!PHONE_PATTERN.test(compact)) return null;
  if (isPlaceholderGuestPhone(compact)) return null;
  if (isUkNumber(compact) && !isUkMobileNumber(compact)) return null;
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
