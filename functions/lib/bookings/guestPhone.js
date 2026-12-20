"use strict";
/** Guest booking telephone checks. UK and international numbers are accepted. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GUEST_PHONE_INVALID_MESSAGE = exports.GUEST_PHONE_REQUIRED_MESSAGE = void 0;
exports.compactGuestPhone = compactGuestPhone;
exports.guestPhoneDigits = guestPhoneDigits;
exports.isPlaceholderGuestPhone = isPlaceholderGuestPhone;
exports.requireGuestPhone = requireGuestPhone;
exports.guestPhonesMatch = guestPhonesMatch;
exports.GUEST_PHONE_REQUIRED_MESSAGE = "A telephone number is required for journey coordination and driver communication. Enter a UK or international number we can call.";
exports.GUEST_PHONE_INVALID_MESSAGE = "Enter a telephone number we can call, with the country code if you are outside the UK. This number is required for journey coordination and driver communication.";
const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;
function compactGuestPhone(value) {
    return value.trim().replace(/[\s().-]/g, "");
}
function guestPhoneDigits(value) {
    return compactGuestPhone(value).replace(/^\+/, "");
}
function allSameDigit(digits) {
    return /^(\d)\1+$/.test(digits);
}
function sequentialDigits(digits) {
    return "01234567890123456789".includes(digits) || "98765432109876543210".includes(digits);
}
/** Obvious placeholders such as repeated or sequential digits. */
function isPlaceholderGuestPhone(value) {
    const digits = guestPhoneDigits(value);
    if (!digits)
        return false;
    if (allSameDigit(digits) || sequentialDigits(digits))
        return true;
    if (/^0+$/.test(digits) || /^0+1+$/.test(digits))
        return true;
    const nonZero = digits.replace(/0/g, "");
    if (digits.length >= 8 && nonZero.length <= 2 && new Set(nonZero.split("")).size <= 1)
        return true;
    return false;
}
/**
 * Require a real telephone number.
 * Empty, invalid, and placeholder values return null.
 */
function requireGuestPhone(value) {
    const compact = compactGuestPhone(value);
    if (!compact)
        return null;
    if (!PHONE_PATTERN.test(compact))
        return null;
    if (isPlaceholderGuestPhone(compact))
        return null;
    return compact;
}
function guestPhonesMatch(left, right) {
    const a = guestPhoneDigits(left);
    const b = guestPhoneDigits(right);
    if (!a || !b)
        return false;
    if (a === b)
        return true;
    const stripUk = (digits) => (digits.startsWith("44") && digits.length > 10 ? `0${digits.slice(2)}` : digits);
    return stripUk(a) === stripUk(b);
}
