import { guardedFetch, parseOutboundUrl } from '../core/net-guard';
import { McpError } from './mcp-client';

/**
 * OAuth 2.1 for MCP servers: protected resource and authorization server discovery (RFC 9728 / RFC 8414),
 * optional dynamic client registration (RFC 7591), PKCE and resource indicators (RFC 8707).
 */
export interface OAuthServerMeta {
  issuer?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopesSupported?: string[];
}

async function getJson(url: string): Promise<any | null> {
  try {
    const r = await guardedFetch(url, { headers: { Accept: 'application/json' }, timeoutMs: 10_000, maxBytes: 256 * 1024 });
    if (!r.ok) {
      await r.text().catch(() => '');
      return null;
    }
    return await r.json();
  } catch {
    return null;
  }
}

export async function discoverOAuth(serverUrl: string): Promise<OAuthServerMeta> {
  const server = parseOutboundUrl(serverUrl);
  let issuer: string | null = null;
  // 1. Protected resource metadata, path-specific first
  const prm =
    (await getJson(`${server.origin}/.well-known/oauth-protected-resource${server.pathname.replace(/\/+$/, '')}`)) ||
    (await getJson(`${server.origin}/.well-known/oauth-protected-resource`));
  if (Array.isArray(prm?.authorization_servers) && prm.authorization_servers[0]) issuer = String(prm.authorization_servers[0]);
  const base = issuer ? parseOutboundUrl(issuer) : server;
  const path = issuer ? base.pathname.replace(/\/+$/, '') : '';
  // 2. Authorization server metadata (RFC 8414), then OpenID configuration
  const meta =
    (await getJson(`${base.origin}/.well-known/oauth-authorization-server${path}`)) ||
    (await getJson(`${base.origin}/.well-known/openid-configuration${path}`)) ||
    (path ? await getJson(`${base.origin}${path}/.well-known/openid-configuration`) : null);
  if (!meta?.authorization_endpoint || !meta?.token_endpoint) {
    throw new McpError('OAUTH_DISCOVERY_FAILED', 'The server does not publish OAuth metadata. Enter the authorization and token URLs yourself.');
  }
  const out: OAuthServerMeta = {
    issuer: meta.issuer,
    authorizationEndpoint: String(meta.authorization_endpoint),
    tokenEndpoint: String(meta.token_endpoint),
    registrationEndpoint: meta.registration_endpoint ? String(meta.registration_endpoint) : undefined,
    scopesSupported: Array.isArray(meta.scopes_supported) ? meta.scopes_supported.map(String).slice(0, 50) : undefined,
  };
  // Endpoints must themselves be acceptable destinations
  parseOutboundUrl(out.authorizationEndpoint);
  parseOutboundUrl(out.tokenEndpoint);
  if (out.registrationEndpoint) parseOutboundUrl(out.registrationEndpoint);
  return out;
}

export async function registerClient(registrationEndpoint: string, redirectUri: string): Promise<{ clientId: string; clientSecret?: string }> {
  const r = await guardedFetch(registrationEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'Intellix.Bot',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    timeoutMs: 10_000,
    maxBytes: 64 * 1024,
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new McpError('OAUTH_REGISTRATION_FAILED', `Client registration was refused (${r.status})${t ? `: ${t.slice(0, 120)}` : ''}.`);
  }
  const body = await r.json();
  if (!body?.client_id) throw new McpError('OAUTH_REGISTRATION_FAILED', 'Client registration returned no client id.');
  return { clientId: String(body.client_id), clientSecret: body.client_secret ? String(body.client_secret) : undefined };
}

export function authorizeUrl(p: { endpoint: string; clientId: string; redirectUri: string; state: string; challenge: string; scope?: string; resource: string }) {
  const u = parseOutboundUrl(p.endpoint);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', p.clientId);
  u.searchParams.set('redirect_uri', p.redirectUri);
  u.searchParams.set('state', p.state);
  u.searchParams.set('code_challenge', p.challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('resource', p.resource);
  if (p.scope) u.searchParams.set('scope', p.scope);
  return u.toString();
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date | null;
}

async function tokenRequest(endpoint: string, form: Record<string, string>): Promise<OAuthTokens> {
  const r = await guardedFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    timeoutMs: 15_000,
    maxBytes: 64 * 1024,
  });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body?.access_token) {
    const reason = body?.error_description || body?.error || `HTTP ${r.status}`;
    throw new McpError(body?.error === 'invalid_grant' ? 'OAUTH_INVALID_GRANT' : 'OAUTH_TOKEN_FAILED', `The token request failed: ${String(reason).slice(0, 160)}`);
  }
  return {
    accessToken: String(body.access_token),
    refreshToken: body.refresh_token ? String(body.refresh_token) : undefined,
    expiresAt: body.expires_in ? new Date(Date.now() + Number(body.expires_in) * 1000) : null,
  };
}

export function exchangeCode(p: { tokenEndpoint: string; clientId: string; clientSecret?: string; code: string; verifier: string; redirectUri: string; resource: string }) {
  return tokenRequest(p.tokenEndpoint, {
    grant_type: 'authorization_code',
    code: p.code,
    redirect_uri: p.redirectUri,
    client_id: p.clientId,
    code_verifier: p.verifier,
    resource: p.resource,
    ...(p.clientSecret ? { client_secret: p.clientSecret } : {}),
  });
}

export async function refresh(p: { tokenEndpoint: string; clientId: string; clientSecret?: string; refreshToken: string; resource: string }) {
  const t = await tokenRequest(p.tokenEndpoint, {
    grant_type: 'refresh_token',
    refresh_token: p.refreshToken,
    client_id: p.clientId,
    resource: p.resource,
    ...(p.clientSecret ? { client_secret: p.clientSecret } : {}),
  });
  return { ...t, refreshToken: t.refreshToken || p.refreshToken };
}
