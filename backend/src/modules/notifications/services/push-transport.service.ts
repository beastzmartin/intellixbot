import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';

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
  serviceAccountEmail?: string;
  privateKeyPem?: string;
  apnsTeamId?: string;
  apnsKeyId?: string;
  apnsBundleId?: string;
}

export interface PushSendResult {
  success: boolean;
  status: 'SENT' | 'ACCEPTED' | 'FAILED' | 'CONFIGURATION_ERROR' | 'UNAVAILABLE' | 'EXPIRED';
  providerMessageId?: string;
  errorCategory?: 'CONFIG' | 'NETWORK' | 'PROVIDER_REJECTED' | 'RECIPIENT_INVALID';
  errorMessage?: string;
}

/**
 * Push Notification Transport (Web Push RFC 8291/8292 VAPID + Mobile Push FCM/APNs).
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
      const endpointUrl = new URL(subscription.endpoint);
      const audience = `${endpointUrl.protocol}//${endpointUrl.host}`;
      const jwt = this.signVapidJwt(audience, vapid.subject, vapid.publicKey, vapid.privateKey);
      const bodyJson = JSON.stringify(payload);
      const encrypted = this.encryptAes128GcmPayload(
        Buffer.from(bodyJson, 'utf8'),
        subscription.p256dh,
        subscription.auth,
      );

      const response = await fetch(subscription.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '86400',
        },
        body: new Uint8Array(encrypted),
        signal: AbortSignal.timeout(10_000),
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
      this.logger.warn(`Web Push dispatch failed: ${err?.message}`);
      return {
        success: false,
        status: 'FAILED',
        errorCategory: 'NETWORK',
        errorMessage: err?.message || 'Web Push delivery error',
      };
    }
  }

  async sendMobilePush(
    cfg: MobilePushConfig,
    deviceToken: string,
    payload: { title: string; body: string; deepLink?: string; data?: Record<string, any> },
  ): Promise<PushSendResult> {
    if (cfg.providerType === 'FCM') {
      if (!cfg.projectId || !cfg.serviceAccountEmail || !cfg.privateKeyPem) {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCategory: 'CONFIG',
          errorMessage: 'Mobile Push (FCM) credentials are not configured.',
        };
      }
      try {
        const accessToken = await this.mintFcmAccessToken(cfg.serviceAccountEmail, cfg.privateKeyPem);
        const res = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/messages:send`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: deviceToken,
                notification: {
                  title: payload.title,
                  body: payload.body,
                },
                data: {
                  ...(payload.data || {}),
                  ...(payload.deepLink ? { deepLink: payload.deepLink } : {}),
                },
              },
            }),
            signal: AbortSignal.timeout(10_000),
          },
        );
        const body = await res.json().catch(() => null);
        if (res.ok) {
          return {
            success: true,
            status: 'ACCEPTED',
            providerMessageId: body?.name || `fcm_${Date.now()}`,
          };
        }
        const statusErr = body?.error?.status || '';
        if (statusErr === 'NOT_FOUND' || statusErr === 'UNREGISTERED') {
          return {
            success: false,
            status: 'EXPIRED',
            errorCategory: 'RECIPIENT_INVALID',
            errorMessage: body?.error?.message || 'Device token unregistered',
          };
        }
        return {
          success: false,
          status: 'FAILED',
          errorCategory: 'PROVIDER_REJECTED',
          errorMessage: body?.error?.message || `FCM HTTP ${res.status}`,
        };
      } catch (err: any) {
        return {
          success: false,
          status: 'FAILED',
          errorCategory: 'NETWORK',
          errorMessage: err?.message || 'FCM network failure',
        };
      }
    }

    return {
      success: false,
      status: 'UNAVAILABLE',
      errorCategory: 'CONFIG',
      errorMessage: 'Mobile push provider requires active credentials and mobile client registration.',
    };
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

  private async mintFcmAccessToken(serviceAccountEmail: string, privateKeyPem: string): Promise<string> {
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
    });
    const data = await res.json();
    if (!res.ok || !data?.access_token) {
      throw new Error(data?.error_description || 'Failed to obtain FCM OAuth token');
    }
    return data.access_token;
  }
}
