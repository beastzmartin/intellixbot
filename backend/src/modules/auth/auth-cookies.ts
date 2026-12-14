import { isLocalRuntime } from '../../config/runtime-mode';
import type { CookieOptions, Request, Response } from 'express';
import * as crypto from 'crypto';
import type { RequestMeta } from './auth.constants';
import type { TokenPair } from './services/session.service';

const REFRESH_PATH = '/api/v1/auth/refresh';
const base = (): CookieOptions => ({
  httpOnly: true,
  secure: !isLocalRuntime(),
  sameSite: 'lax',
});

const DEVICE_ID = /^[\w-]{20,64}$/;

/** Native clients keep no cookies, so they send their per-install marker as a header. */
function deviceHeader(req: Request): string | undefined {
  const value = req.headers['x-device-id'];
  return typeof value === 'string' && DEVICE_ID.test(value) ? value : undefined;
}

export function requestMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip || req.socket.remoteAddress || '127.0.0.1',
    userAgent: String(req.headers['user-agent'] || 'unknown').slice(0, 400),
    requestId: String(req.headers['x-request-id'] || 'no-id'),
    deviceToken: req.cookies?.device_id || deviceHeader(req),
  };
}

/** Returns the client's device marker, issuing a browser cookie if it has none. Used only for new-device alerts. */
export function ensureDeviceCookie(req: Request, res: Response): string {
  const existing = req.cookies?.device_id as string | undefined;
  if (existing && DEVICE_ID.test(existing)) return existing;
  const fromHeader = deviceHeader(req);
  if (fromHeader) return fromHeader;
  const id = crypto.randomBytes(24).toString('base64url');
  res.cookie('device_id', id, { ...base(), maxAge: 365 * 24 * 3600 * 1000 });
  return id;
}

export function setAuthCookies(res: Response, tokens: TokenPair, rememberMe: boolean): void {
  res.cookie('access_token', tokens.accessToken, {
    ...base(),
    ...(rememberMe ? { maxAge: tokens.expiresInSeconds * 1000 } : {}),
  });
  if (tokens.refreshToken) {
    res.cookie('refresh_token', tokens.refreshToken, {
      ...base(),
      path: REFRESH_PATH,
      ...(rememberMe ? { maxAge: 30 * 24 * 3600 * 1000 } : {}),
    });
  }
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie('access_token', base());
  res.clearCookie('refresh_token', { ...base(), path: REFRESH_PATH });
}

/** Browsers get the refresh token only as an HttpOnly cookie; native clients need it in the body. */
export function publicTokens(
  tokens: TokenPair,
  clientPlatform?: string,
): Omit<TokenPair, 'refreshToken'> | TokenPair {
  if (['ANDROID', 'IOS', 'API'].includes(clientPlatform || 'WEB')) return tokens;
  return { accessToken: tokens.accessToken, expiresInSeconds: tokens.expiresInSeconds };
}
