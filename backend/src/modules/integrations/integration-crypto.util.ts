import { isLocalRuntime } from '../../config/runtime-mode';
import * as crypto from 'crypto';

export function maskSecret(value?: string | null): string {
  if (!value || !value.trim()) return '';
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '••••••••';
  return `••••••••${trimmed.slice(-4)}`;
}

export function sanitizeIntegrationError(raw: unknown, secretValues: Array<string | undefined | null> = []): string {
  let msg = raw instanceof Error ? raw.message : String(raw || 'Unknown integration error');
  msg = msg
    .replace(/([?&](?:key|X-Amz-Signature|X-Amz-Credential|X-Goog-Api-Key)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+|AWS4-HMAC-SHA256\s+Credential=)[^\s,;]+/gi, '$1[REDACTED]');
  for (const secret of secretValues) {
    if (secret && secret.trim().length >= 4) {
      msg = msg.split(secret.trim()).join('[REDACTED]');
    }
  }
  return msg.slice(0, 500);
}

export function encodeS3Path(key: string): string {
  return key
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function normalizeR2Endpoint(accountId?: string | null, explicitEndpoint?: string | null): string {
  const raw = (explicitEndpoint || '').trim().replace(/\/+$/, '');
  if (raw) {
    const parsed = new URL(raw);
    const isLocalHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    if (parsed.protocol !== 'https:' && !(isLocalRuntime() && isLocalHost)) {
      throw new Error('Storage endpoint must use HTTPS.');
    }
    return raw;
  }
  const cleanAccount = (accountId || '').trim();
  if (!cleanAccount) {
    throw new Error('Cloudflare Account ID or S3-compatible endpoint is required.');
  }
  return `https://${cleanAccount}.r2.cloudflarestorage.com`;
}

function hmacSha256(key: crypto.BinaryLike, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function toAmzDates(now = new Date()): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function signingKey(secretAccessKey: string, dateStamp: string, region: string, service = 's3'): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

export interface SignedS3Request {
  url: string;
  headers: Record<string, string>;
}

export function buildSignedS3Request(params: {
  method: 'PUT' | 'GET' | 'HEAD' | 'DELETE';
  endpoint: string;
  bucket: string;
  key: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  payload?: Buffer;
  unsignedPayload?: boolean;
  contentType?: string;
  now?: Date;
}): SignedS3Request {
  const region = (params.region || 'auto').trim() || 'auto';
  const baseUrl = new URL(params.endpoint);
  const encodedBucket = encodeURIComponent(params.bucket.trim());
  const encodedKey = encodeS3Path(params.key);
  const canonicalUri = `${baseUrl.pathname.replace(/\/+$/, '')}/${encodedBucket}/${encodedKey}`;
  const fullUrl = `${baseUrl.origin}${canonicalUri}`;
  const host = baseUrl.host;

  const { amzDate, dateStamp } = toAmzDates(params.now);
  const payloadHash = params.unsignedPayload
    ? 'UNSIGNED-PAYLOAD'
    : sha256Hex(params.payload || Buffer.alloc(0));

  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    headersToSign['content-type'] = params.contentType;
  }

  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersToSign[k].trim()}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signature = crypto
    .createHmac('sha256', signingKey(params.secretAccessKey, dateStamp, region, 's3'))
    .update(stringToSign, 'utf8')
    .digest('hex');

  const outHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) {
    outHeaders['Content-Type'] = params.contentType;
  }
  return { url: fullUrl, headers: outHeaders };
}

export function generateS3PresignedUrl(params: {
  method?: 'GET' | 'PUT';
  endpoint: string;
  bucket: string;
  key: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  expiresSeconds: number;
  responseContentDisposition?: string;
  responseContentType?: string;
  now?: Date;
}): string {
  const method = params.method || 'GET';
  const region = (params.region || 'auto').trim() || 'auto';
  const expires = Math.max(1, Math.min(900, Math.round(params.expiresSeconds || 900)));
  const baseUrl = new URL(params.endpoint);
  const encodedBucket = encodeURIComponent(params.bucket.trim());
  const encodedKey = encodeS3Path(params.key);
  const canonicalUri = `${baseUrl.pathname.replace(/\/+$/, '')}/${encodedBucket}/${encodedKey}`;
  const { amzDate, dateStamp } = toAmzDates(params.now);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;

  const queryParams: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${params.accessKeyId}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  if (params.responseContentDisposition) {
    queryParams.push(['response-content-disposition', params.responseContentDisposition]);
  }
  if (params.responseContentType) {
    queryParams.push(['response-content-type', params.responseContentType]);
  }
  queryParams.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    `host:${baseUrl.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signature = crypto
    .createHmac('sha256', signingKey(params.secretAccessKey, dateStamp, region, 's3'))
    .update(stringToSign, 'utf8')
    .digest('hex');

  return `${baseUrl.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { retries?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const retries = opts.retries ?? 2;
  const baseDelayMs = opts.baseDelayMs ?? 150;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      const retryable = err?.retryable !== false && attempt < retries;
      if (!retryable) throw err;
      await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}
