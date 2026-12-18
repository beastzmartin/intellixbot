/**
 * Centralized CORS / browser Origin validation helpers shared across HTTP CORS,
 * Socket.IO realtime gateway, and the Streamable HTTP MCP server endpoint.
 */
export function normalizeOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*' || trimmed.includes('*')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function parseCorsAllowedOrigins(
  raw: string | undefined | null,
  opts: { throwOnInvalid?: boolean } = {},
): string[] {
  if (typeof raw !== 'string') return [];
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (part === '*' || part.includes('*')) {
      if (opts.throwOnInvalid) {
        throw new Error(
          'SECURITY INVARIANT VIOLATION: CORS_ALLOWED_ORIGINS must list explicit origins without wildcards because requests carry credentials.',
        );
      }
      continue;
    }
    const norm = normalizeOrigin(part);
    if (!norm) {
      if (opts.throwOnInvalid) {
        throw new Error(
          `Invalid CORS origin "${part}": must be an explicit http:// or https:// origin.`,
        );
      }
      continue;
    }
    if (!out.includes(norm)) out.push(norm);
  }
  return out;
}

export function isOriginExplicitlyAllowed(
  origin: string | undefined,
  allowedOrigins: readonly string[],
): boolean {
  const norm = normalizeOrigin(origin);
  if (!norm || allowedOrigins.length === 0) return false;
  return allowedOrigins.includes(norm);
}
