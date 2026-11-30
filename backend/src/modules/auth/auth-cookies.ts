import type { CookieOptions, Request, Response } from 'express';
import * as crypto from 'crypto';
import type { RequestMeta } from './auth.constants';
import type { TokenPair } from './services/session.service';

const REFRESH_PATH = '/api/v1/auth/refresh';
const base = (): CookieOptions => ({
  httpOnly: true,
  secure: !['development', 'test'].includes(process.env.NODE_ENV || 'development'),
  sameSite: 'lax',
});

export function requestMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip || req.socket.remoteAddress || '127.0.0.1',
    userAgent: String(req.headers['user-agent'] || 'unknown').slice(0, 400),
    requestId: String(req.headers['x-request-id'] || 'no-id'),
    deviceToken: req.cookies?.device_id,
  };
}

/** Ensures the browser carries a random device marker, used only for new-device alerts. */
export function ensureDeviceCookie(req: Request, res: Response): string {
  const existing = req.cookies?.device_id as string | undefined;
  if (existing && /^[\w-]{20,64}$/.test(existing)) return existing;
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
