import * as crypto from 'crypto';

export interface ConfiguredEmailWebhookSecret {
  key: string;
  providerType: string;
  secret: string;
}

export interface EmailWebhookAuthResult {
  valid: boolean;
  reason?: string;
  matchedProviderKey?: string;
  scheme?: 'TIMESTAMP_HMAC' | 'SVIX';
  occurredAt?: Date;
}

export const DEFAULT_EMAIL_WEBHOOK_REPLAY_WINDOW_SEC = 300;

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() !== target) continue;
    if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0] : undefined;
    return typeof v === 'string' ? v : undefined;
  }
  return undefined;
}

function timingSafeHexMatch(expectedBuf: Buffer, hexCandidate: string): boolean {
  const trimmed = hexCandidate.trim();
  if (!/^[0-9a-f]{64}$/i.test(trimmed)) return false;
  const supplied = Buffer.from(trimmed, 'hex');
  return supplied.length === expectedBuf.length && crypto.timingSafeEqual(supplied, expectedBuf);
}

function timingSafeBase64Match(expectedBuf: Buffer, b64Candidate: string): boolean {
  const trimmed = b64Candidate.trim();
  if (!trimmed || trimmed.length > 128) return false;
  let supplied: Buffer;
  try {
    supplied = Buffer.from(trimmed, 'base64');
  } catch {
    return false;
  }
  return supplied.length === expectedBuf.length && crypto.timingSafeEqual(supplied, expectedBuf);
}

function parseUnixTimestampSec(raw: string | undefined): number | null {
  if (!raw || !/^\d{9,13}$/.test(raw.trim())) return null;
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num <= 0) return null;
  // Require Unix seconds (normalize ms only if invalid future check fails cleanly -> expect seconds)
  return num > 1e12 ? Math.floor(num / 1000) : num;
}

/**
 * Authenticates an inbound email webhook strictly from the raw request Buffer.
 * Supports:
 * 1) Replay-protected HMAC-SHA256 (`x-email-timestamp` + `x-email-signature: sha256=<hex>`
 *    or combined `x-email-signature: t=<unix_sec>,v1=<hex>`) signed over `${ts}.${rawBody}`.
 * 2) Svix / Resend webhooks (`svix-id` + `svix-timestamp` + `svix-signature`) signed over
 *    `${svixId}.${svixTimestamp}.${rawBody}` using `whsec_<base64>` or UTF-8 secret.
 *
 * Fails closed when rawBody is missing, no signing secret is configured, timestamp is outside the
 * replay tolerance window, or no constant-time signature matches.
 */
export function verifyEmailWebhookRequest(params: {
  rawBody?: Buffer;
  headers?: Record<string, string | string[] | undefined>;
  signatureHeader?: string;
  secrets: ConfiguredEmailWebhookSecret[];
  replayWindowSec?: number;
  nowMs?: number;
}): EmailWebhookAuthResult {
  const { rawBody, headers = {}, secrets } = params;
  const toleranceSec = params.replayWindowSec ?? DEFAULT_EMAIL_WEBHOOK_REPLAY_WINDOW_SEC;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);

  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    return { valid: false, reason: 'RAW_BODY_REQUIRED' };
  }

  const activeSecrets = secrets.filter(
    (s) => typeof s.secret === 'string' && s.secret.trim().length >= 16,
  );
  if (activeSecrets.length === 0) {
    return { valid: false, reason: 'EMAIL_WEBHOOK_SECRET_NOT_CONFIGURED' };
  }

  // 1. Svix / Resend signature headers
  const svixId = readHeader(headers, 'svix-id');
  const svixTsRaw = readHeader(headers, 'svix-timestamp');
  const svixSigRaw = readHeader(headers, 'svix-signature');
  if (svixId || svixTsRaw || svixSigRaw) {
    const ts = parseUnixTimestampSec(svixTsRaw);
    if (!svixId || !svixSigRaw || ts === null) {
      return { valid: false, reason: 'MALFORMED_SVIX_HEADERS' };
    }
    if (Math.abs(nowSec - ts) > toleranceSec) {
      return { valid: false, reason: 'WEBHOOK_TIMESTAMP_EXPIRED' };
    }
    const signedContent = Buffer.concat([Buffer.from(`${svixId}.${ts}.`, 'utf8'), rawBody]);
    const candidates = svixSigRaw
      .split(/\s+/)
      .map((part) => part.split(','))
      .filter(([ver, val]) => ver === 'v1' && Boolean(val))
      .map(([, val]) => val);

    if (candidates.length === 0) {
      return { valid: false, reason: 'MISSING_SVIX_V1_SIGNATURE' };
    }
    for (const entry of activeSecrets) {
      const key = entry.secret.startsWith('whsec_')
        ? Buffer.from(entry.secret.slice(6), 'base64')
        : Buffer.from(entry.secret, 'utf8');
      if (key.length === 0) continue;
      const expected = crypto.createHmac('sha256', key).update(signedContent).digest();
      if (candidates.some((cand) => timingSafeBase64Match(expected, cand))) {
        return {
          valid: true,
          matchedProviderKey: entry.key,
          scheme: 'SVIX',
          occurredAt: new Date(ts * 1000),
        };
      }
    }
    return { valid: false, reason: 'INVALID_WEBHOOK_SIGNATURE' };
  }

  // 2. Timestamped IntellixBot / Stripe-style HMAC headers:
  //    a) `x-email-signature: t=<unix>,v1=<hex>` (or `sha256=<hex>`) + `x-email-timestamp: <unix>`
  const sigHeader = (
    params.signatureHeader ??
    readHeader(headers, 'x-email-signature') ??
    ''
  ).trim();
  const tsHeader =
    readHeader(headers, 'x-email-timestamp') ?? readHeader(headers, 'x-webhook-timestamp');
  if (!sigHeader) {
    return { valid: false, reason: 'MISSING_SIGNATURE_HEADER' };
  }

  let ts: number | null = parseUnixTimestampSec(tsHeader);
  const v1Pairs: string[] = [];

  if (sigHeader.includes('t=') && sigHeader.includes('v1=')) {
    for (const part of sigHeader.split(',')) {
      const [k, v] = part.trim().split('=', 2);
      if (k === 't' && ts === null) ts = parseUnixTimestampSec(v);
      else if (k === 'v1' && v) v1Pairs.push(v);
    }
  } else {
    const hex = sigHeader.replace(/^sha256=/i, '').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) v1Pairs.push(hex);
  }

  if (ts === null) {
    return { valid: false, reason: 'MISSING_REPLAY_TIMESTAMP' };
  }
  if (Math.abs(nowSec - ts) > toleranceSec) {
    return { valid: false, reason: 'WEBHOOK_TIMESTAMP_EXPIRED' };
  }
  if (v1Pairs.length === 0) {
    return { valid: false, reason: 'MALFORMED_SIGNATURE_HEADER' };
  }

  const signedBytes = Buffer.concat([Buffer.from(`${ts}.`, 'utf8'), rawBody]);
  for (const entry of activeSecrets) {
    const expected = crypto.createHmac('sha256', entry.secret).update(signedBytes).digest();
    if (v1Pairs.some((hex) => timingSafeHexMatch(expected, hex))) {
      return {
        valid: true,
        matchedProviderKey: entry.key,
        scheme: 'TIMESTAMP_HMAC',
        occurredAt: new Date(ts * 1000),
      };
    }
  }

  return { valid: false, reason: 'INVALID_WEBHOOK_SIGNATURE' };
}
