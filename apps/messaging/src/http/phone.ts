/**
 * Turns an E.164-ish phone ("+55 11 90000-0000") into digits ("5511900000000").
 * Returns null when it does not look like a full number with country code.
 */
export function normalizePhone(phone: unknown): string | null {
  if (typeof phone !== 'string' || !/^\+?[\d\s().-]+$/.test(phone)) return null;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}
