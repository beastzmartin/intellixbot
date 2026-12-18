import { isLocalRuntime } from '../../../config/runtime-mode';
import { assertPublicDestination } from '../core/net-guard';
/**
 * Minimal Google OAuth 2.0 and Calendar v3 client over fetch. Endpoints are fixed Google hosts; tests may point
 * them at a local server with GOOGLE_CALENDAR_API_BASE / GOOGLE_OAUTH_TOKEN_URL (never set in production).
 *
 * Scope: calendar.app.created lets the app create its own secondary calendar and manage events on calendars it
 * created. It grants no access to the person's other calendars or events. Events the person adds to that
 * calendar are read back and become tasks (see GoogleCalendarService.runImportJob).
 */
export const GOOGLE_CALENDAR_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.app.created'];
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';

const env = (k: string, d: string) => (!isLocalRuntime() ? d : process.env[k] || d);
export const googleEndpoints = () => ({
  authorize: env('GOOGLE_OAUTH_AUTHORIZE_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
  token: env('GOOGLE_OAUTH_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
  revoke: env('GOOGLE_OAUTH_REVOKE_URL', 'https://oauth2.googleapis.com/revoke'),
  userinfo: env('GOOGLE_OAUTH_USERINFO_URL', 'https://openidconnect.googleapis.com/v1/userinfo'),
  calendar: env('GOOGLE_CALENDAR_API_BASE', 'https://www.googleapis.com/calendar/v3'),
});

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message);
  }
  /** Retrying will not help: access was revoked or the request is invalid. */
  get permanent() {
    if (this.reason === 'invalid_grant') return true;
    if (this.status === 403) return !/rateLimit/i.test(this.reason);
    return this.status === 400 || this.status === 401;
  }
  get needsReauth() {
    // invalid_client / unauthorized_client: the token belongs to an OAuth client that was replaced or deleted
    return this.reason === 'invalid_grant' || this.reason === 'invalid_client' || this.reason === 'unauthorized_client' || this.status === 401;
  }
}

export interface GoogleTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  scope: string;
}

const ALLOWED_GOOGLE_HOSTS = new Set([
  'accounts.google.com',
  'oauth2.googleapis.com',
  'openidconnect.googleapis.com',
  'www.googleapis.com',
]);

async function call(url: string, init: RequestInit & { timeoutMs?: number; maxBytes?: number } = {}): Promise<{ status: number; body: any }> {
  const parsed = new URL(url);
  if (!isLocalRuntime()) {
    if (parsed.protocol !== 'https:' || !ALLOWED_GOOGLE_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new GoogleApiError(0, 'blocked_host', 'Refused non-Google outbound endpoint.');
    }
    await assertPublicDestination(url);
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new GoogleApiError(0, 'invalid_url', 'Unsupported Google endpoint protocol.');
  }

  const controller = new AbortController();
  const maxBytes = init.maxBytes ?? 2 * 1024 * 1024;
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15_000);
  try {
    const res = await fetch(url, { ...init, redirect: 'manual', signal: controller.signal });
    if (res.status >= 300 && res.status < 400) {
      throw new GoogleApiError(res.status, 'redirect_refused', 'Unexpected redirect from Google endpoint.');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new GoogleApiError(0, 'response_too_large', 'Google response exceeded size limit.');
    }
    const text = buf.toString('utf8');
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { raw: text.slice(0, 300) };
    }
    if (!res.ok) {
      const reason = body?.error?.errors?.[0]?.reason || (typeof body?.error === 'string' ? body.error : body?.error?.status) || `HTTP_${res.status}`;
      const message = body?.error_description || body?.error?.message || `Google returned ${res.status}`;
      throw new GoogleApiError(res.status, String(reason), String(message).slice(0, 300));
    }
    return { status: res.status, body };
  } catch (err: any) {
    if (err instanceof GoogleApiError) throw err;
    if (err?.name === 'AbortError') throw new GoogleApiError(0, 'timeout', 'Google did not answer in time.');
    throw new GoogleApiError(0, 'network', 'Google could not be reached.');
  } finally {
    clearTimeout(timer);
  }
}

export function buildAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string; codeChallenge: string; loginHint?: string }) {
  const q = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: 'code',
    scope: GOOGLE_CALENDAR_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state: p.state,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
  });
  if (p.loginHint) q.set('login_hint', p.loginHint);
  return `${googleEndpoints().authorize}?${q.toString()}`;
}

function toTokens(body: any, previousRefresh?: string): GoogleTokens {
  return {
    accessToken: String(body.access_token || ''),
    refreshToken: body.refresh_token ? String(body.refresh_token) : previousRefresh,
    expiresAt: new Date(Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000),
    scope: String(body.scope || ''),
  };
}

export async function exchangeCode(p: { clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string }) {
  const { body } = await call(googleEndpoints().token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: p.code,
      client_id: p.clientId,
      client_secret: p.clientSecret,
      redirect_uri: p.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: p.verifier,
    }).toString(),
  });
  return toTokens(body);
}

export async function refreshTokens(p: { clientId: string; clientSecret: string; refreshToken: string }) {
  const { body } = await call(googleEndpoints().token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: p.clientId,
      client_secret: p.clientSecret,
      refresh_token: p.refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  return toTokens(body, p.refreshToken);
}

export async function revokeToken(token: string) {
  await call(googleEndpoints().revoke, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
  });
}

export async function fetchUserEmail(accessToken: string): Promise<string | null> {
  const { body } = await call(googleEndpoints().userinfo, { headers: { Authorization: `Bearer ${accessToken}` } });
  return body?.email ? String(body.email) : null;
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
const cal = (path: string) => `${googleEndpoints().calendar}${path}`;

export async function createCalendar(accessToken: string, p: { summary: string; timeZone: string; description: string }) {
  const { body } = await call(cal('/calendars'), { method: 'POST', headers: auth(accessToken), body: JSON.stringify(p) });
  return { id: String(body.id), summary: String(body.summary || p.summary) };
}

export async function getCalendar(accessToken: string, calendarId: string) {
  const { body } = await call(cal(`/calendars/${encodeURIComponent(calendarId)}`), { headers: auth(accessToken) });
  return body;
}

export async function patchCalendar(accessToken: string, calendarId: string, p: { timeZone?: string; summary?: string }) {
  await call(cal(`/calendars/${encodeURIComponent(calendarId)}`), { method: 'PATCH', headers: auth(accessToken), body: JSON.stringify(p) });
}

export async function deleteCalendar(accessToken: string, calendarId: string) {
  await call(cal(`/calendars/${encodeURIComponent(calendarId)}`), { method: 'DELETE', headers: auth(accessToken) });
}

export async function insertEvent(accessToken: string, calendarId: string, event: Record<string, unknown>) {
  const { body } = await call(cal(`/calendars/${encodeURIComponent(calendarId)}/events`), {
    method: 'POST',
    headers: auth(accessToken),
    body: JSON.stringify(event),
  });
  return String(body.id);
}

export async function updateEvent(accessToken: string, calendarId: string, eventId: string, event: Record<string, unknown>) {
  const { body } = await call(cal(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`), {
    method: 'PUT',
    headers: auth(accessToken),
    body: JSON.stringify(event),
  });
  return String(body.id);
}

export interface GoogleEventPage {
  items: any[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

/**
 * One page of events on a calendar the app created. Without a sync token it lists everything (and the last page
 * carries a sync token); with one it lists only what changed since, deletions included. A 410 means the token
 * expired and a full listing is needed.
 */
export async function listEvents(accessToken: string, calendarId: string, p: { syncToken?: string; pageToken?: string }): Promise<GoogleEventPage> {
  const q = new URLSearchParams({ maxResults: '250', showDeleted: 'true' });
  if (p.syncToken) q.set('syncToken', p.syncToken);
  if (p.pageToken) q.set('pageToken', p.pageToken);
  const { body } = await call(cal(`/calendars/${encodeURIComponent(calendarId)}/events?${q.toString()}`), { headers: auth(accessToken) });
  return {
    items: Array.isArray(body?.items) ? body.items : [],
    nextPageToken: body?.nextPageToken ? String(body.nextPageToken) : undefined,
    nextSyncToken: body?.nextSyncToken ? String(body.nextSyncToken) : undefined,
  };
}

export async function deleteEvent(accessToken: string, calendarId: string, eventId: string) {
  try {
    await call(cal(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`), {
      method: 'DELETE',
      headers: auth(accessToken),
    });
  } catch (err) {
    // Already gone: removed by the person in Google Calendar, or deleted earlier
    if (err instanceof GoogleApiError && (err.status === 404 || err.status === 410)) return;
    throw err;
  }
}
