import * as crypto from 'crypto';

/**
 * Constant-time comparison of a shared secret such as a webhook verify token. Never throws: a missing,
 * non-string, empty or different-length value is a mismatch. (crypto.timingSafeEqual throws RangeError on
 * buffers of unequal byte length, and equal JS string lengths do not mean equal UTF-8 byte lengths.)
 * Both sides are hashed first, so the comparison always runs on 32-byte buffers and leaks no length.
 */
export function secretsMatch(supplied: unknown, expected: unknown): boolean {
  if (typeof supplied !== 'string' || typeof expected !== 'string') return false;
  if (!supplied || !expected || supplied.length > 1024) return false;
  const a = crypto.createHash('sha256').update(supplied, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

/** Checks an `sha256=<hex>` HMAC signature header against a body. Never throws on malformed input. */
export function hmacSha256Matches(secret: string, body: Buffer | string, signatureHeader: unknown): boolean {
  if (!secret || typeof signatureHeader !== 'string') return false;
  const hex = signatureHeader.replace(/^sha256=/i, '').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  return crypto.timingSafeEqual(Buffer.from(hex, 'hex'), expected);
}
