/** Removes secret-looking values before anything is stored in step outputs, attempt errors or logs. */
const SECRET_KEY =
  /(secret|token|password|passwd|authorization|signature|api[_-]?key|private[_-]?key|otp|cookie|card|cvv|iban|account[_-]?number)/i;
const SECRET_VALUE =
  /(Bearer\s+[A-Za-z0-9._-]{8,}|sk_(live|test)_[A-Za-z0-9]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g;

export function redact<T>(value: T, depth = 0): T {
  if (depth > 8) return '[TRUNCATED]' as unknown as T;
  if (typeof value === 'string')
    return value.replace(SECRET_VALUE, '[REDACTED]').slice(0, 4000) as unknown as T;
  if (Array.isArray(value))
    return value.slice(0, 200).map((v) => redact(v, depth + 1)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

export function redactError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return redact(msg).slice(0, 1000);
}
