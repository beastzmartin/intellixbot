import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { sanitizeIntegrationError } from '../../integrations-hub/core/hub-util';
import { assertPublicDestination, guardedFetch, NetGuardError } from '../../integrations-hub/core/net-guard';

export interface WebPushVapidConfig {
  subject: string; // mailto:... or https://...
  publicKey: string; // base64url 65-byte uncompressed P-256 point
  privateKey: string; // base64url 32-byte raw P-256 scalar
}

export interface WebPushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface MobilePushConfig {
  providerType: 'FCM' | 'APNS';
  projectId?: string;
  /** SERVICE_ACCOUNT (key stored encrypted) or ADC_METADATA (Google metadata server on GCP). */
  credentialMode?: 'SERVICE_ACCOUNT' | 'ADC_METADATA';
  serviceAccountEmail?: string;
  privateKeyPem?: string;
  apnsTeamId?: string;
  apnsKeyId?: string;
  apnsBundleId?: string;
  androidChannelId?: string;
  defaultTtlSeconds?: number;
}

/** Engine V2 push message. Only string values go into `data` (FCM requirement). */
export interface MobilePushMessage {
  title: string;
  body: string;
  deepLink?: string;
  data?: Record<string, string | number | boolean | null | undefined>;
  priority?: 'HIGH' | 'NORMAL';
  ttlSeconds?: number;
  collapseKey?: string;
  androidChannelId?: string;
  sound?: string | null;
  badge?: number | null;
  threadId?: string;
  /** iOS category / Android click action naming the action buttons the app registered. */
  actionCategory?: string;
  /** Send a data-only message; the app renders it after fetching content over the authenticated API. */
  dataOnly?: boolean;
  /** Ask FCM to validate the request without sending it. */
  validateOnly?: boolean;
}

export interface PushSendResult {
  success: boolean;
  status: 'SENT' | 'ACCEPTED' | 'FAILED' | 'CONFIGURATION_ERROR' | 'UNAVAILABLE' | 'EXPIRED';
  providerMessageId?: string;
  errorCategory?: 'CONFIG' | 'AUTH' | 'NETWORK' | 'RATE_LIMIT' | 'PROVIDER_REJECTED' | 'RECIPIENT_INVALID';
  /** Provider error code, e.g. UNREGISTERED, SENDER_ID_MISMATCH, QUOTA_EXCEEDED. */
  errorCode?: string;
  errorMessage?: string;
  /** True when sending the same message again later may succeed. */
  retryable?: boolean;
  retryAfterSeconds?: number;
}

const FCM_TOKEN_ERROR_HINT = /registration token|not a valid fcm|invalid.*token/i;

/** Builds the FCM HTTP v1 `message` object. Pure, exported for tests. */
export function buildFcmMessage(deviceToken: string, msg: MobilePushMessage, cfg: Pick<MobilePushConfig, 'androidChannelId' | 'defaultTtlSeconds'> = {}) {
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(msg.data || {})) {
    if (v === undefined || v === null) continue;
    data[k] = String(v);
  }
  if (msg.deepLink) data.deepLink = msg.deepLink;
  const ttl = Math.max(0, Math.min(2_419_200, Math.round(msg.ttlSeconds ?? cfg.defaultTtlSeconds ?? 86_400)));
  const high = msg.priority === 'HIGH';
  // APNs collapse ids are limited to 64 bytes.
  const collapse = msg.collapseKey ? msg.collapseKey.slice(0, 64) : undefined;
  const channelId = msg.androidChannelId || cfg.androidChannelId || 'general';

  const aps: Record<string, any> = {};
  if (msg.dataOnly) {
    aps['content-available'] = 1;
  } else {
    aps['mutable-content'] = 1;
    if (msg.sound !== null) aps.sound = msg.sound || 'default';
    if (msg.threadId) aps['thread-id'] = msg.threadId.slice(0, 64);
    if (msg.actionCategory) aps.category = msg.actionCategory;
  }
  if (typeof msg.badge === 'number' && msg.badge >= 0) aps.badge = Math.floor(msg.badge);

  const apnsHeaders: Record<string, string> = {
    // Background (data-only) pushes must use priority 5 and push type "background".
    'apns-priority': msg.dataOnly ? '5' : high ? '10' : '5',
    'apns-push-type': msg.dataOnly ? 'background' : 'alert',
    'apns-expiration': String(Math.floor(Date.now() / 1000) + ttl),
  };
  if (collapse) apnsHeaders['apns-collapse-id'] = collapse;

  const message: Record<string, any> = {
    token: deviceToken,
    data,
    android: {
      priority: high ? 'HIGH' : 'NORMAL',
      ttl: `${ttl}s`,
      ...(collapse ? { collapse_key: collapse } : {}),
      ...(msg.dataOnly
        ? {}
        : {
            notification: {
              channel_id: channelId,
              ...(msg.sound !== null ? { default_sound: true } : {}),
              ...(collapse ? { tag: collapse } : {}),
              ...(msg.actionCategory ? { click_action: msg.actionCategory } : {}),
              ...(typeof msg.badge === 'number' && msg.badge >= 0 ? { notification_count: Math.floor(msg.badge) } : {}),
            },
          }),
    },
    apns: { headers: apnsHeaders, payload: { aps } },
  };
  if (!msg.dataOnly) message.notification = { title: msg.title, body: msg.body };
  return message;
}

/** Maps an FCM HTTP v1 error response to a delivery outcome. Pure, exported for tests. */
export function classifyFcmError(httpStatus: number, body: any, retryAfterHeader?: string | null): PushSendResult {
  const err = body?.error || {};
  const details: any[] = Array.isArray(err.details) ? err.details : [];
  const fcmCode: string =
    details.find((d) => typeof d?.errorCode === 'string')?.errorCode || String(err.status || '') || `HTTP_${httpStatus}`;
  const message: string = err.message || `FCM HTTP ${httpStatus}`;
  const retryAfter = retryAfterHeader && /^\d+$/.test(retryAfterHeader) ? Number(retryAfterHeader) : undefined;

  if (fcmCode === 'UNREGISTERED' || (fcmCode === 'NOT_FOUND' && FCM_TOKEN_ERROR_HINT.test(message))) {
    return { success: false, status: 'EXPIRED', errorCategory: 'RECIPIENT_INVALID', errorCode: 'UNREGISTERED', errorMessage: message, retryable: false };
  }
  if (fcmCode === 'SENDER_ID_MISMATCH') {
    return { success: false, status: 'EXPIRED', errorCategory: 'RECIPIENT_INVALID', errorCode: fcmCode, errorMessage: message, retryable: false };
  }
  if (fcmCode === 'INVALID_ARGUMENT') {
    const tokenProblem = FCM_TOKEN_ERROR_HINT.test(message);
    return {
      success: false,
      status: tokenProblem ? 'EXPIRED' : 'FAILED',
      errorCategory: tokenProblem ? 'RECIPIENT_INVALID' : 'PROVIDER_REJECTED',
      errorCode: tokenProblem ? 'INVALID_REGISTRATION' : fcmCode,
      errorMessage: message,
      retryable: false,
    };
  }
  if (fcmCode === 'THIRD_PARTY_AUTH_ERROR') {
    return { success: false, status: 'CONFIGURATION_ERROR', errorCategory: 'CONFIG', errorCode: fcmCode, errorMessage: message, retryable: false };
  }
  if (httpStatus === 401 || httpStatus === 403 || fcmCode === 'PERMISSION_DENIED' || fcmCode === 'UNAUTHENTICATED') {
    return { success: false, status: 'CONFIGURATION_ERROR', errorCategory: 'AUTH', errorCode: fcmCode, errorMessage: message, retryable: false };
  }
  if (httpStatus === 429 || fcmCode === 'QUOTA_EXCEEDED' || fcmCode === 'RESOURCE_EXHAUSTED') {
    return { success: false, status: 'FAILED', errorCategory: 'RATE_LIMIT', errorCode: 'QUOTA_EXCEEDED', errorMessage: message, retryable: true, retryAfterSeconds: retryAfter };
  }
  if (httpStatus >= 500 || fcmCode === 'UNAVAILABLE' || fcmCode === 'INTERNAL') {
    return { success: false, status: 'FAILED', errorCategory: 'NETWORK', errorCode: fcmCode, errorMessage: message, retryable: true, retryAfterSeconds: retryAfter };
  }
  return { success: false, status: 'FAILED', errorCategory: 'PROVIDER_REJECTED', errorCode: fcmCode, errorMessage: message, retryable: false };
}

/**
 * Push Notification Transport (Web Push RFC 8291/8292 VAPID + Firebase Cloud Messaging HTTP v1).
 * Kept strictly disabled until provider credentials and active client registrations exist.
 */
@Injectable()
export class PushTransportService {
  private readonly logger = new Logger(PushTransportService.name);

  generateVapidKeys(): { publicKey: string; privateKey: string } {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    return {
      publicKey: ecdh.getPublicKey().toString('base64url'),
      privateKey: ecdh.getPrivateKey().toString('base64url'),
    };
  }

  async sendWebPush(
    vapid: WebPushVapidConfig,
    subscription: WebPushSubscriptionInput,
    payload: { title: string; body: string; deepLink?: string; icon?: string; data?: Record<string, any> },
  ): Promise<PushSendResult> {
    if (!vapid.publicKey || !vapid.privateKey || !vapid.subject) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCategory: 'CONFIG',
        errorMessage: 'Web Push VAPID configuration is incomplete.',
      };
    }

    try {
      const { url: endpointUrl } = await assertPublicDestination(subscription.endpoint);
      const audience = `${endpointUrl.protocol}//${endpointUrl.host}`;
      const jwt = this.signVapidJwt(audience, vapid.subject, vapid.publicKey, vapid.privateKey);
      const bodyJson = JSON.stringify(payload);
      const encrypted = this.encryptAes128GcmPayload(
        Buffer.from(bodyJson, 'utf8'),
        subscription.p256dh,
        subscription.auth,
      );

      const response = await guardedFetch(subscription.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '86400',
        },
        body: new Uint8Array(encrypted),
        timeoutMs: 10_000,
        maxBytes: 128 * 1024,
      });

      if (response.status === 201 || response.ok) {
        return {
          success: true,
          status: 'SENT',
          providerMessageId: response.headers.get('location') || `webpush_${Date.now()}`,
        };
      }
      if (response.status === 404 || response.status === 410) {
        return {
          success: false,
          status: 'EXPIRED',
          errorCategory: 'RECIPIENT_INVALID',
          errorMessage: `Push subscription expired (HTTP ${response.status}).`,
        };
      }
      return {
        success: false,
        status: 'FAILED',
        errorCategory: 'PROVIDER_REJECTED',
        errorMessage: `Web Push endpoint returned HTTP ${response.status}.`,
      };
    } catch (err: any) {
      if (err instanceof NetGuardError) {
        this.logger.warn(`Web Push destination blocked (${err.code})`);
        return {
          success: false,
          status: 'FAILED',
          errorCategory:
            ['BLOCKED_HOST', 'HTTPS_REQUIRED', 'INVALID_URL', 'CREDENTIALS_IN_URL', 'REDIRECT_REFUSED'].includes(err.code)
              ? 'RECIPIENT_INVALID'
              : 'NETWORK',
          errorCode: err.code,
          errorMessage: err.message,
        };
      }
      this.logger.warn(`Web Push dispatch failed: ${err?.message}`);
      return {
        success: false,
        status: 'FAILED',
        errorCategory: 'NETWORK',
        errorMessage: sanitizeIntegrationError(err, [vapid.privateKey]) || 'Web Push delivery error',
      };
    }
  }

  /**
   * Sends one message to one app instance through the FCM HTTP v1 API.
   * Android and iOS app instances both use FCM registration tokens (APNs is
   * reached through FCM using the APNs key uploaded to the Firebase project).
   */
  async sendMobilePush(cfg: MobilePushConfig, deviceToken: string, msg: MobilePushMessage): Promise<PushSendResult> {
    if (cfg.providerType !== 'FCM') {
      return {
        success: false,
        status: 'UNAVAILABLE',
        errorCategory: 'CONFIG',
        errorCode: 'APNS_DIRECT_NOT_SUPPORTED',
        errorMessage: 'Direct APNs sending is not supported; iOS devices are reached through FCM.',
        retryable: false,
      };
    }
    const mode = cfg.credentialMode || 'SERVICE_ACCOUNT';
    if (!cfg.projectId || (mode === 'SERVICE_ACCOUNT' && (!cfg.serviceAccountEmail || !cfg.privateKeyPem))) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCategory: 'CONFIG',
        errorCode: 'FCM_NOT_CONFIGURED',
        errorMessage: 'Firebase Cloud Messaging credentials are not configured.',
        retryable: false,
      };
    }
    const projectId = String(cfg.projectId || '').trim();
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/i.test(projectId)) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCategory: 'CONFIG',
        errorCode: 'FCM_INVALID_PROJECT_ID',
        errorMessage: 'Firebase projectId contains invalid characters.',
        retryable: false,
      };
    }
    let accessToken: string;
    try {
      accessToken = await this.getFcmAccessToken(cfg);
    } catch (err: any) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCategory: 'AUTH',
        errorCode: 'FCM_AUTH_FAILED',
        errorMessage: err?.message || 'Could not obtain an FCM access token.',
        retryable: false,
      };
    }
    try {
      const res = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(msg.validateOnly ? { validate_only: true } : {}),
            message: buildFcmMessage(deviceToken, msg, cfg),
          }),
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (res.status >= 300 && res.status < 400) {
        return {
          success: false,
          status: 'FAILED',
          errorCategory: 'NETWORK',
          errorCode: 'REDIRECT_REFUSED',
          errorMessage: `FCM returned unexpected redirect (${res.status}).`,
          retryable: false,
        };
      }
      const body = await res.json().catch(() => null);
      if (res.ok) {
        // FCM accepted the message. This is not proof the device received it.
        return { success: true, status: 'ACCEPTED', providerMessageId: body?.name || undefined };
      }
      if (res.status === 401) this.fcmTokenCache.delete(this.fcmCacheKey(cfg));
      return classifyFcmError(res.status, body, res.headers.get('retry-after'));
    } catch (err: any) {
      return {
        success: false,
        status: 'FAILED',
        errorCategory: 'NETWORK',
        errorCode: err?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK',
        errorMessage: err?.message || 'FCM network failure',
        retryable: true,
      };
    }
  }

  /**
   * Verifies FCM credentials and project access without notifying anyone:
   * a validate-only send to a deliberately invalid token. FCM answering
   * "invalid registration token" proves auth and project are fine.
   */
  async verifyFcmCredentials(cfg: MobilePushConfig): Promise<{ ok: boolean; message: string; latencyMs: number }> {
    const started = Date.now();
    const r = await this.sendMobilePush(cfg, 'atmp-connection-check-not-a-real-token', {
      title: 'Connection check',
      body: 'Connection check',
      validateOnly: true,
    });
    const latencyMs = Date.now() - started;
    if (r.success || r.errorCode === 'INVALID_REGISTRATION' || r.errorCode === 'UNREGISTERED') {
      return { ok: true, message: `Firebase accepted the credentials for project ${cfg.projectId}.`, latencyMs };
    }
    return { ok: false, message: r.errorMessage || 'Firebase rejected the credentials.', latencyMs };
  }

  private readonly fcmTokenCache = new Map<string, { token: string; expiresAt: number }>();

  private fcmCacheKey(cfg: MobilePushConfig): string {
    const keyHash = cfg.privateKeyPem ? crypto.createHash('sha256').update(cfg.privateKeyPem).digest('hex').slice(0, 16) : 'adc';
    return `${cfg.credentialMode || 'SERVICE_ACCOUNT'}:${cfg.serviceAccountEmail || ''}:${keyHash}`;
  }

  private async getFcmAccessToken(cfg: MobilePushConfig): Promise<string> {
    const key = this.fcmCacheKey(cfg);
    const cached = this.fcmTokenCache.get(key);
    if (cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;
    const minted =
      cfg.credentialMode === 'ADC_METADATA'
        ? await this.mintAdcAccessToken()
        : await this.mintFcmAccessToken(cfg.serviceAccountEmail as string, cfg.privateKeyPem as string);
    this.fcmTokenCache.set(key, { token: minted.token, expiresAt: Date.now() + minted.expiresInSec * 1000 });
    return minted.token;
  }

  /** Application Default Credentials via the Google Compute metadata server (GCE, Cloud Run, GKE). */
  private async mintAdcAccessToken(): Promise<{ token: string; expiresInSec: number }> {
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token?scopes=https://www.googleapis.com/auth/firebase.messaging',
      { headers: { 'Metadata-Flavor': 'Google' }, redirect: 'manual', signal: AbortSignal.timeout(3_000) },
    );
    const data = res.status >= 300 && res.status < 400 ? null : await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) {
      throw new Error('Application Default Credentials are not available on this server.');
    }
    return { token: data.access_token, expiresInSec: Number(data.expires_in || 3000) };
  }

  private signVapidJwt(
    audience: string,
    subject: string,
    publicKeyB64Url: string,
    privateKeyB64Url: string,
  ): string {
    const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
    const claims = Buffer.from(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: subject,
      }),
    ).toString('base64url');

    const pubBuf = Buffer.from(publicKeyB64Url, 'base64url');
    const privBuf = Buffer.from(privateKeyB64Url, 'base64url');
    if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
      throw new Error('Invalid VAPID public key format');
    }
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: pubBuf.subarray(1, 33).toString('base64url'),
      y: pubBuf.subarray(33, 65).toString('base64url'),
      d: privBuf.toString('base64url'),
    };
    const keyObj = crypto.createPrivateKey({ key: jwk as any, format: 'jwk' });
    const sig = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), {
      key: keyObj,
      dsaEncoding: 'ieee-p1363',
    });
    return `${header}.${claims}.${sig.toString('base64url')}`;
  }

  private encryptAes128GcmPayload(
    plaintext: Buffer,
    userPublicKeyB64: string,
    userAuthB64: string,
  ): Buffer {
    const userPub = Buffer.from(userPublicKeyB64, 'base64url');
    const userAuth = Buffer.from(userAuthB64, 'base64url');
    const serverEcdh = crypto.createECDH('prime256v1');
    serverEcdh.generateKeys();
    const serverPub = serverEcdh.getPublicKey();
    const sharedSecret = serverEcdh.computeSecret(userPub);
    const salt = crypto.randomBytes(16);

    const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), userPub, serverPub]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, userAuth, keyInfo, 32));
    const cek = Buffer.from(
      crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
    );
    const nonce = Buffer.from(
      crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
    );

    const padded = Buffer.concat([plaintext, Buffer.from([0x02])]);
    const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

    const rs = Buffer.alloc(4);
    rs.writeUInt32BE(4096, 0);
    return Buffer.concat([salt, rs, Buffer.from([serverPub.length]), serverPub, ciphertext]);
  }

  private async mintFcmAccessToken(serviceAccountEmail: string, privateKeyPem: string): Promise<{ token: string; expiresInSec: number }> {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(
      JSON.stringify({
        iss: serviceAccountEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    ).toString('base64url');
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${claim}`);
    const assertion = `${header}.${claim}.${signer.sign(privateKeyPem).toString('base64url')}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    const data = res.status >= 300 && res.status < 400 ? null : await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) {
      throw new Error(data?.error_description || 'Failed to obtain FCM OAuth token');
    }
    return { token: data.access_token, expiresInSec: Number(data.expires_in || 3600) };
  }
}
