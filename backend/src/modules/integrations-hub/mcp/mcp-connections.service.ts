import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { IntegrationConnection, McpCapability } from '@prisma/client';
import { ConnectionsService } from '../core/connections.service';
import { HubCoreService } from '../core/hub-core.service';
import { NetGuardError, assertPublicHost, parseOutboundUrl } from '../core/net-guard';
import { API_PUBLIC_URL, HubActor, WEB_URL, parseJson, pkcePair, randomToken, sanitizeIntegrationError, sha256 } from '../core/hub-util';
import { fieldIssues } from '../core/hub-util';
import { McpClientOptions, McpError, McpTransport, summarizeToolResult, withMcp } from './mcp-client';
import * as oauth from './mcp-oauth';

export type McpAuthType = 'NONE' | 'BEARER' | 'HEADER' | 'OAUTH';

export interface McpServerInput {
  name?: string;
  url?: string;
  transport?: McpTransport;
  authType?: McpAuthType;
  headerName?: string;
  /** Bearer token or custom header value. */
  secret?: string | null;
  oauthClientId?: string | null;
  oauthClientSecret?: string | null;
  oauthAuthorizationUrl?: string | null;
  oauthTokenUrl?: string | null;
  oauthScopes?: string | null;
}

export interface CapabilityUpdate {
  isEnabled?: boolean;
  accessLevel?: 'READ' | 'WRITE';
  requiresApproval?: boolean;
  allowAi?: boolean;
  allowedRoleKeys?: string[];
  rateLimitPerMinute?: number;
}

const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'cookie', 'connection', 'transfer-encoding', 'mcp-session-id', 'mcp-protocol-version']);
const MAX_ARGS_BYTES = 32 * 1024;

@Injectable()
export class McpConnectionsService implements OnModuleInit {
  constructor(
    private readonly core: HubCoreService,
    private readonly connections: ConnectionsService,
  ) {}

  onModuleInit() {
    this.connections.registerHooks('MCP_CLIENT', {
      test: (c) => this.testConnection(c),
      publicConfig: (cfg) => ({
        url: cfg.url || '',
        transport: cfg.transport || 'STREAMABLE_HTTP',
        authType: cfg.authType || 'NONE',
        headerName: cfg.headerName || '',
        oauthClientId: cfg.oauthClientId || '',
        oauthAuthorizationUrl: cfg.oauthAuthorizationUrl || '',
        oauthTokenUrl: cfg.oauthTokenUrl || '',
        oauthScopes: cfg.oauthScopes || '',
        oauthAuthorized: Boolean(cfg.oauthAuthorized),
        serverInfo: cfg.serverInfo || null,
        protocolVersion: cfg.protocolVersion || null,
        lastDiscoveryAt: cfg.lastDiscoveryAt || null,
      }),
    });
  }

  private get prisma() {
    return this.core.prisma;
  }

  // ---- configuration ----------------------------------------------------------------------------------------

  private async validateUrl(raw: string) {
    try {
      const u = parseOutboundUrl(raw);
      await assertPublicHost(u.hostname);
      return u.toString();
    } catch (err) {
      if (err instanceof NetGuardError) throw new BadRequestException({ code: err.code, message: err.message, fieldIssues: fieldIssues({ url: err.message }) });
      throw err;
    }
  }

  async save(actor: HubActor & { userId: string }, workspaceId: string, input: McpServerInput, connectionId?: string) {
    await this.core.assert(actor.userId, workspaceId, 'integrations.manage');
    await this.core.assertAvailable('MCP_CLIENT', workspaceId);
    let existing: IntegrationConnection | null = null;
    if (connectionId) {
      existing = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
      if (existing.providerKey !== 'MCP_CLIENT') throw new BadRequestException({ code: 'WRONG_PROVIDER', message: 'Not an MCP connection.' });
    } else {
      await this.connections.assertCapacity(workspaceId, 'MCP_CLIENT');
    }
    const cur = existing ? parseJson<Record<string, any>>(existing.configJson, {}) : {};
    const url = input.url !== undefined ? await this.validateUrl(input.url) : cur.url;
    if (!url) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Enter the server URL.', fieldIssues: fieldIssues({ url: 'Enter the server URL.' }) });
    const transport: McpTransport = input.transport || cur.transport || 'STREAMABLE_HTTP';
    if (!['STREAMABLE_HTTP', 'SSE'].includes(transport)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Unknown transport.' });
    const authType: McpAuthType = input.authType || cur.authType || 'NONE';
    if (!['NONE', 'BEARER', 'HEADER', 'OAUTH'].includes(authType)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Unknown authentication type.' });
    const headerName = String(input.headerName ?? cur.headerName ?? '').trim();
    if (authType === 'HEADER' && (!/^[A-Za-z0-9-]{1,64}$/.test(headerName) || FORBIDDEN_HEADERS.has(headerName.toLowerCase()))) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Enter a valid header name, for example X-API-Key.', fieldIssues: fieldIssues({ headerName: 'Enter a valid header name.' }) });
    }
    const oauthUrls: Record<string, string> = {};
    for (const k of ['oauthAuthorizationUrl', 'oauthTokenUrl'] as const) {
      const v = input[k] === undefined ? cur[k] : input[k];
      if (v) oauthUrls[k] = await this.validateUrl(String(v));
    }
    const next = {
      ...cur,
      url,
      transport,
      authType,
      headerName: authType === 'HEADER' ? headerName : '',
      oauthClientId: String(input.oauthClientId ?? cur.oauthClientId ?? '').trim(),
      oauthAuthorizationUrl: oauthUrls.oauthAuthorizationUrl || '',
      oauthTokenUrl: oauthUrls.oauthTokenUrl || '',
      oauthScopes: String(input.oauthScopes ?? cur.oauthScopes ?? '').trim().slice(0, 500),
      oauthAuthorized: url === cur.url && authType === 'OAUTH' ? Boolean(cur.oauthAuthorized) : false,
    };
    const row =
      existing ||
      (await this.prisma.integrationConnection.create({
        data: { scope: 'WORKSPACE', providerKey: 'MCP_CLIENT', workspaceId, name: input.name?.trim() || new URL(url).host, status: 'PENDING', createdBy: actor.userId },
      }));
    let creds = this.core.mergeCredentials(existing ? this.core.open(existing) : {}, { secret: input.secret, oauthClientSecret: input.oauthClientSecret });
    if (authType !== 'BEARER' && authType !== 'HEADER') delete creds.secret;
    if (authType !== 'OAUTH' || url !== cur.url) {
      creds = { ...creds };
      delete creds.oauthAccessToken;
      delete creds.oauthRefreshToken;
    }
    if ((authType === 'BEARER' || authType === 'HEADER') && !creds.secret) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Enter the token or header value.', fieldIssues: fieldIssues({ secret: 'Required for this authentication type.' }) });
    }
    const { sealed, hints } = this.core.seal(row.id, creds);
    const updated = await this.prisma.integrationConnection.update({
      where: { id: row.id },
      data: {
        name: input.name?.trim() || row.name,
        configJson: JSON.stringify(next),
        credentialsEncrypted: sealed,
        credentialHintsJson: hints,
        externalAccount: new URL(url).host,
        status: authType === 'OAUTH' && !next.oauthAuthorized ? 'NEEDS_REAUTH' : 'PENDING',
        updatedBy: actor.userId,
      },
    });
    await this.core.log({ connection: updated, actor, action: existing ? 'CONFIG_UPDATED' : 'CREATED', summary: existing ? `MCP server ${updated.name} changed` : `MCP server ${updated.name} added`, detail: { url, transport, authType } });
    return this.connections.toSafe(updated);
  }

  // ---- OAuth -----------------------------------------------------------------------------------------------------

  private redirectUri() {
    return `${API_PUBLIC_URL()}/integrations/oauth/mcp/callback`;
  }

  async startOAuth(actor: HubActor & { userId: string }, workspaceId: string, connectionId: string) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    if (cfg.authType !== 'OAUTH') throw new BadRequestException({ code: 'NOT_OAUTH', message: 'This server is not set up for OAuth.' });
    let creds = this.core.open(c);
    let authorizationEndpoint = cfg.oauthAuthorizationUrl;
    let tokenEndpoint = cfg.oauthTokenUrl;
    let clientId = cfg.oauthClientId;
    try {
      if (!authorizationEndpoint || !tokenEndpoint) {
        const meta = await oauth.discoverOAuth(cfg.url);
        authorizationEndpoint = meta.authorizationEndpoint;
        tokenEndpoint = meta.tokenEndpoint;
        if (!clientId) {
          if (!meta.registrationEndpoint) {
            throw new McpError('OAUTH_CLIENT_REQUIRED', 'The server does not support automatic registration. Enter a client ID.');
          }
          const reg = await oauth.registerClient(meta.registrationEndpoint, this.redirectUri());
          clientId = reg.clientId;
          if (reg.clientSecret) creds = { ...creds, oauthClientSecret: reg.clientSecret };
        }
      }
    } catch (err: any) {
      throw new BadRequestException({ code: err.code || 'OAUTH_FAILED', message: err.message });
    }
    if (!clientId) throw new BadRequestException({ code: 'OAUTH_CLIENT_REQUIRED', message: 'Enter the OAuth client ID.' });
    const nextCfg = { ...cfg, oauthAuthorizationUrl: authorizationEndpoint, oauthTokenUrl: tokenEndpoint, oauthClientId: clientId };
    const { sealed, hints } = this.core.seal(c.id, creds);
    await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { configJson: JSON.stringify(nextCfg), credentialsEncrypted: sealed, credentialHintsJson: hints } });
    const state = randomToken(32);
    const { verifier, challenge } = pkcePair();
    await this.prisma.integrationOAuthState.create({
      data: {
        stateHash: sha256(state),
        providerKey: 'MCP_CLIENT',
        userId: actor.userId,
        workspaceId,
        connectionId: c.id,
        verifierEncrypted: this.core.sealString(verifier, `oauth-state:${sha256(state)}`),
        returnPath: '/integrations/connected',
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    return {
      authorizeUrl: oauth.authorizeUrl({ endpoint: authorizationEndpoint, clientId, redirectUri: this.redirectUri(), state, challenge, scope: cfg.oauthScopes || undefined, resource: cfg.url }),
    };
  }

  async completeOAuth(params: { code?: string; state?: string; error?: string }): Promise<string> {
    const back = (q: Record<string, string>) => `${WEB_URL()}/integrations/connected?${new URLSearchParams({ provider: 'mcp', ...q }).toString()}`;
    if (!params.state) return back({ result: 'error', reason: 'missing_state' });
    const stateHash = sha256(params.state);
    const row = await this.prisma.integrationOAuthState.findUnique({ where: { stateHash } });
    if (!row || row.providerKey !== 'MCP_CLIENT' || row.usedAt || row.expiresAt < new Date() || !row.connectionId) return back({ result: 'error', reason: 'expired' });
    const used = await this.prisma.integrationOAuthState.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (used.count === 0) return back({ result: 'error', reason: 'expired' });
    if (params.error || !params.code) return back({ result: 'error', reason: params.error === 'access_denied' ? 'denied' : 'failed' });
    const c = await this.prisma.integrationConnection.findUnique({ where: { id: row.connectionId } });
    if (!c || c.status === 'DISCONNECTED') return back({ result: 'error', reason: 'failed' });
    // The person who started the consent must still be allowed to manage integrations here
    if (!(await this.core.can(row.userId, c.workspaceId!, 'integrations.manage'))) return back({ result: 'error', reason: 'forbidden' });
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const creds = this.core.open(c);
    try {
      const verifier = this.core.openString(row.verifierEncrypted || '', `oauth-state:${stateHash}`);
      const t = await oauth.exchangeCode({
        tokenEndpoint: cfg.oauthTokenUrl,
        clientId: cfg.oauthClientId,
        clientSecret: creds.oauthClientSecret,
        code: params.code,
        verifier,
        redirectUri: this.redirectUri(),
        resource: cfg.url,
      });
      const { sealed, hints } = this.core.seal(c.id, { ...creds, oauthAccessToken: t.accessToken, oauthRefreshToken: t.refreshToken });
      await this.prisma.integrationConnection.update({
        where: { id: c.id },
        data: { credentialsEncrypted: sealed, credentialHintsJson: hints, tokenExpiresAt: t.expiresAt, status: 'PENDING', configJson: JSON.stringify({ ...cfg, oauthAuthorized: true }) },
      });
      await this.core.log({ connection: c, actor: { userId: row.userId, label: 'OAuth consent' }, action: 'OAUTH_AUTHORIZED', summary: `Authorized access to ${c.name}` });
      return back({ result: 'connected', connectionId: c.id });
    } catch (err: any) {
      await this.core.log({ connection: c, actor: { userId: row.userId, label: 'OAuth consent' }, action: 'OAUTH_FAILED', status: 'FAILED', summary: sanitizeIntegrationError(err) });
      return back({ result: 'error', reason: 'failed' });
    }
  }

  /** Request headers for the server, refreshing an OAuth token when needed. */
  private async headersFor(c: IntegrationConnection): Promise<Record<string, string>> {
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const creds = this.core.open(c);
    const h: Record<string, string> = { 'User-Agent': 'Intellix.Bot-MCP/1.0' };
    if (cfg.authType === 'BEARER' && creds.secret) h.Authorization = `Bearer ${creds.secret}`;
    if (cfg.authType === 'HEADER' && creds.secret && cfg.headerName) h[cfg.headerName] = creds.secret;
    if (cfg.authType === 'OAUTH') {
      if (!creds.oauthAccessToken) throw new McpError('OAUTH_REQUIRED', 'Authorize access to this server first.');
      let token = creds.oauthAccessToken;
      if (c.tokenExpiresAt && c.tokenExpiresAt.getTime() - Date.now() < 60_000 && creds.oauthRefreshToken) {
        try {
          const t = await oauth.refresh({ tokenEndpoint: cfg.oauthTokenUrl, clientId: cfg.oauthClientId, clientSecret: creds.oauthClientSecret, refreshToken: creds.oauthRefreshToken, resource: cfg.url });
          const { sealed, hints } = this.core.seal(c.id, { ...creds, oauthAccessToken: t.accessToken, oauthRefreshToken: t.refreshToken });
          await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { credentialsEncrypted: sealed, credentialHintsJson: hints, tokenExpiresAt: t.expiresAt } });
          token = t.accessToken;
        } catch (err: any) {
          if (err.code === 'OAUTH_INVALID_GRANT') {
            await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { status: 'NEEDS_REAUTH', configJson: JSON.stringify({ ...cfg, oauthAuthorized: false }) } });
          }
          throw err;
        }
      }
      h.Authorization = `Bearer ${token}`;
    }
    return h;
  }

  private async clientOptions(c: IntegrationConnection): Promise<McpClientOptions> {
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    return { url: cfg.url, transport: cfg.transport || 'STREAMABLE_HTTP', headers: await this.headersFor(c) };
  }

  // ---- test and discovery -------------------------------------------------------------------------------------------

  async testConnection(c: IntegrationConnection) {
    try {
      const info = await withMcp(await this.clientOptions(c), async (client) => client.info!);
      await this.core.countUsage(c, 'API_CALL');
      const cfg = parseJson<Record<string, any>>(c.configJson, {});
      await this.prisma.integrationConnection.update({
        where: { id: c.id },
        data: { configJson: JSON.stringify({ ...cfg, serverInfo: info.serverInfo, protocolVersion: info.protocolVersion }), status: c.isEnabled ? 'CONNECTED' : 'DISABLED' },
      });
      const name = info.serverInfo?.title || info.serverInfo?.name || 'the server';
      return { ok: true, message: `Connected to ${name}${info.serverInfo?.version ? ` ${info.serverInfo.version}` : ''} (MCP ${info.protocolVersion}).`, detail: { capabilities: Object.keys(info.capabilities || {}) } };
    } catch (err: any) {
      await this.core.countUsage(c, 'API_CALL', false);
      if (err?.code === 'UNAUTHORIZED' && parseJson<any>(c.configJson, {}).authType === 'OAUTH') {
        await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { status: 'NEEDS_REAUTH' } });
      }
      return { ok: false, message: sanitizeIntegrationError(err) };
    }
  }

  async discover(actor: HubActor & { userId: string }, workspaceId: string, connectionId: string) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
    await this.core.assertAvailable('MCP_CLIENT', workspaceId);
    const started = Date.now();
    let found: { info: any; tools: any[]; resources: any[]; prompts: any[] };
    try {
      found = await withMcp(await this.clientOptions(c), async (client) => {
        const caps = client.info?.capabilities || {};
        return {
          info: client.info,
          tools: caps.tools ? await client.listAll('tools/list', 'tools') : [],
          resources: caps.resources ? await client.listAll('resources/list', 'resources').catch(() => []) : [],
          prompts: caps.prompts ? await client.listAll('prompts/list', 'prompts').catch(() => []) : [],
        };
      });
    } catch (err: any) {
      const message = sanitizeIntegrationError(err);
      await this.core.markHealth(c.id, false, message);
      await this.core.log({ connection: c, actor, action: 'DISCOVERY', status: 'FAILED', summary: `Discovery failed: ${message}` });
      throw new BadRequestException({ code: err.code || 'DISCOVERY_FAILED', message });
    }
    await this.core.countUsage(c, 'API_CALL', true, 1 + (found.tools.length ? 1 : 0) + (found.resources.length ? 1 : 0) + (found.prompts.length ? 1 : 0));
    const seen: string[] = [];
    const upsert = async (kind: 'TOOL' | 'RESOURCE' | 'PROMPT', name: string, title: string | null, description: string | null, schema: unknown, readOnly: boolean) => {
      if (!name || name.length > 200) return;
      seen.push(`${kind}:${name}`);
      const schemaJson = JSON.stringify(schema ?? {}).slice(0, 20000);
      await this.prisma.mcpCapability.upsert({
        where: { connectionId_kind_name: { connectionId: c.id, kind, name } },
        // New capabilities start switched off; read-only ones need no approval, everything else does
        create: {
          connectionId: c.id,
          workspaceId,
          kind,
          name,
          title: title?.slice(0, 200) || null,
          description: description?.slice(0, 2000) || null,
          schemaJson,
          isEnabled: false,
          accessLevel: readOnly ? 'READ' : 'WRITE',
          requiresApproval: !readOnly,
        },
        update: { title: title?.slice(0, 200) || null, description: description?.slice(0, 2000) || null, schemaJson, isPresent: true, discoveredAt: new Date() },
      });
    };
    for (const t of found.tools) {
      const readOnly = Boolean(t?.annotations?.readOnlyHint) && !t?.annotations?.destructiveHint;
      await upsert('TOOL', String(t?.name || ''), t?.title || t?.annotations?.title || null, t?.description || null, { inputSchema: t?.inputSchema || {}, annotations: t?.annotations || {} }, readOnly);
    }
    for (const r of found.resources) await upsert('RESOURCE', String(r?.uri || r?.name || ''), r?.name || null, r?.description || null, { uri: r?.uri, mimeType: r?.mimeType }, true);
    for (const p of found.prompts) await upsert('PROMPT', String(p?.name || ''), p?.title || null, p?.description || null, { arguments: p?.arguments || [] }, true);
    const existing = await this.prisma.mcpCapability.findMany({ where: { connectionId: c.id }, select: { id: true, kind: true, name: true } });
    const missing = existing.filter((e) => !seen.includes(`${e.kind}:${e.name}`)).map((e) => e.id);
    // Capabilities the server stopped listing are disabled, not deleted, so their history stays readable
    if (missing.length) await this.prisma.mcpCapability.updateMany({ where: { id: { in: missing } }, data: { isPresent: false, isEnabled: false } });
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    await this.prisma.integrationConnection.update({
      where: { id: c.id },
      data: {
        configJson: JSON.stringify({ ...cfg, serverInfo: found.info?.serverInfo, protocolVersion: found.info?.protocolVersion, lastDiscoveryAt: new Date().toISOString() }),
        status: c.isEnabled ? 'CONNECTED' : 'DISABLED',
        lastSyncAt: new Date(),
      },
    });
    await this.core.markHealth(c.id, true);
    await this.core.log({
      connection: c,
      actor,
      action: 'DISCOVERY',
      summary: `Found ${found.tools.length} tools, ${found.resources.length} resources and ${found.prompts.length} prompts${missing.length ? `; ${missing.length} no longer offered` : ''}`,
      durationMs: Date.now() - started,
    });
    return { tools: found.tools.length, resources: found.resources.length, prompts: found.prompts.length, removed: missing.length };
  }

  async capabilities(actorId: string, workspaceId: string, connectionId: string) {
    const c = await this.connections.loadInWorkspace(actorId, workspaceId, connectionId, 'read');
    const rows = await this.prisma.mcpCapability.findMany({ where: { connectionId: c.id }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
    return rows.map((r) => this.safeCapability(r));
  }

  private safeCapability(r: McpCapability) {
    return { ...r, schema: parseJson(r.schemaJson, {}), schemaJson: undefined, allowedRoleKeys: parseJson<string[]>(r.allowedRoleKeys, []) };
  }

  async updateCapability(actor: HubActor & { userId: string }, workspaceId: string, connectionId: string, capabilityId: string, input: CapabilityUpdate) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
    const cap = await this.prisma.mcpCapability.findFirst({ where: { id: capabilityId, connectionId: c.id } });
    if (!cap) throw new NotFoundException({ code: 'CAPABILITY_NOT_FOUND', message: 'Capability not found.' });
    if (input.isEnabled && !cap.isPresent) throw new BadRequestException({ code: 'CAPABILITY_GONE', message: 'The server no longer offers this capability.' });
    const roleKeys = input.allowedRoleKeys?.map((r) => String(r).toUpperCase().trim()).filter((r) => /^[A-Z_]{2,40}$/.test(r)).slice(0, 20);
    const accessLevel = input.accessLevel ?? (cap.accessLevel as 'READ' | 'WRITE');
    const updated = await this.prisma.mcpCapability.update({
      where: { id: cap.id },
      data: {
        isEnabled: input.isEnabled ?? undefined,
        accessLevel,
        // Write tools that AI may call always need a person to approve each call
        requiresApproval: accessLevel === 'WRITE' && (input.allowAi ?? cap.allowAi) ? true : input.requiresApproval ?? undefined,
        allowAi: input.allowAi ?? undefined,
        allowedRoleKeys: roleKeys ? JSON.stringify(roleKeys) : undefined,
        rateLimitPerMinute: input.rateLimitPerMinute !== undefined ? Math.min(600, Math.max(1, Math.round(input.rateLimitPerMinute))) : undefined,
      },
    });
    await this.core.log({ connection: c, actor, action: 'CAPABILITY_UPDATED', summary: `${cap.kind === 'TOOL' ? 'Tool' : cap.kind === 'RESOURCE' ? 'Resource' : 'Prompt'} ${cap.name}: ${updated.isEnabled ? 'on' : 'off'}, ${updated.accessLevel.toLowerCase()}${updated.requiresApproval ? ', approval required' : ''}${updated.allowAi ? ', AI allowed' : ''}`, detail: input });
    return this.safeCapability(updated);
  }

  // ---- execution -------------------------------------------------------------------------------------------------

  private async mayRun(userId: string, workspaceId: string, cap: McpCapability): Promise<boolean> {
    if (!(await this.core.can(userId, workspaceId, 'integrations.read'))) return false;
    const roles = parseJson<string[]>(cap.allowedRoleKeys, []);
    if (roles.length) {
      const role = await this.core.roleKey(userId, workspaceId);
      if (role && roles.includes(role)) return true;
      return this.core.can(userId, workspaceId, 'integrations.manage');
    }
    // Write tools without an explicit role list are for integration managers
    return cap.accessLevel === 'READ' || this.core.can(userId, workspaceId, 'integrations.manage');
  }

  /** Top-level JSON Schema checks: object shape, required properties, primitive types and enums. */
  validateArguments(schema: any, args: unknown): string | null {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return 'Arguments must be an object.';
    if (Buffer.byteLength(JSON.stringify(args)) > MAX_ARGS_BYTES) return 'Arguments are too large.';
    const s = schema?.inputSchema || {};
    const props = s.properties || {};
    for (const req of Array.isArray(s.required) ? s.required : []) {
      if ((args as any)[req] === undefined || (args as any)[req] === null || (args as any)[req] === '') return `${req} is required.`;
    }
    if (s.additionalProperties === false) {
      const extra = Object.keys(args as object).filter((k) => !(k in props));
      if (extra.length) return `Unknown argument: ${extra[0]}.`;
    }
    for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
      const p = props[k];
      if (!p || v === undefined || v === null) continue;
      const types = Array.isArray(p.type) ? p.type : p.type ? [p.type] : [];
      const actual = Array.isArray(v) ? 'array' : typeof v === 'number' && Number.isInteger(v) ? 'integer' : typeof v;
      if (types.length && !types.some((t: string) => t === actual || (t === 'number' && actual === 'integer'))) return `${k} must be ${types.join(' or ')}.`;
      if (Array.isArray(p.enum) && !p.enum.includes(v)) return `${k} must be one of ${p.enum.join(', ')}.`;
    }
    return null;
  }

  async execute(
    actor: HubActor & { userId: string },
    workspaceId: string,
    connectionId: string,
    toolName: string,
    args: Record<string, unknown>,
    via: 'USER' | 'AI' = 'USER',
  ) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'read');
    await this.core.assertAvailable('MCP_CLIENT', workspaceId);
    if (c.status !== 'CONNECTED' || !c.isEnabled) throw new BadRequestException({ code: 'CONNECTION_NOT_ACTIVE', message: 'Test or resume this server before running tools.' });
    const cap = await this.prisma.mcpCapability.findFirst({ where: { connectionId: c.id, kind: 'TOOL', name: toolName } });
    const block = async (message: string, code: string, status = HttpStatus.FORBIDDEN) => {
      await this.prisma.mcpToolExecution.create({
        data: { direction: 'OUTBOUND', workspaceId, connectionId: c.id, capabilityId: cap?.id || null, toolName, requestedBy: actor.userId, requestedVia: via, argumentsJson: JSON.stringify(args ?? {}).slice(0, MAX_ARGS_BYTES), status: 'BLOCKED', errorMessage: message },
      });
      await this.core.log({ connection: c, actor, action: 'TOOL_BLOCKED', status: 'FAILED', summary: `${toolName} blocked: ${message}` });
      throw new HttpException({ code, message }, status);
    };
    if (!cap || !cap.isPresent) return block('This tool is not offered by the server.', 'TOOL_NOT_FOUND', HttpStatus.NOT_FOUND);
    if (!cap.isEnabled) return block('This tool is switched off for the workspace.', 'TOOL_DISABLED');
    if (via === 'AI' && !cap.allowAi) return block('AI features may not use this tool.', 'TOOL_NOT_ALLOWED_FOR_AI');
    if (!(await this.mayRun(actor.userId, workspaceId, cap))) return block('Your role may not run this tool.', 'TOOL_PERMISSION_DENIED');
    const invalid = this.validateArguments(parseJson(cap.schemaJson, {}), args);
    if (invalid) throw new BadRequestException({ code: 'INVALID_ARGUMENTS', message: invalid });
    const recent = await this.prisma.mcpToolExecution.count({ where: { capabilityId: cap.id, createdAt: { gte: new Date(Date.now() - 60_000) }, status: { notIn: ['BLOCKED'] } } });
    if (recent >= cap.rateLimitPerMinute) return block(`The limit of ${cap.rateLimitPerMinute} calls per minute was reached.`, 'TOOL_RATE_LIMITED', HttpStatus.TOO_MANY_REQUESTS);
    await this.core.assertWithinMonthlyLimit('MCP_CLIENT', { workspaceId });

    const needsApproval = cap.requiresApproval || (via === 'AI' && cap.accessLevel === 'WRITE');
    const exec = await this.prisma.mcpToolExecution.create({
      data: {
        direction: 'OUTBOUND',
        workspaceId,
        connectionId: c.id,
        capabilityId: cap.id,
        toolName,
        requestedBy: actor.userId,
        requestedVia: via,
        argumentsJson: JSON.stringify(args ?? {}),
        status: needsApproval ? 'PENDING_APPROVAL' : 'RUNNING',
      },
    });
    if (needsApproval) {
      await this.core.log({ connection: c, actor, action: 'TOOL_APPROVAL_REQUESTED', status: 'INFO', summary: `${toolName} is waiting for approval` });
      return this.safeExecution(exec);
    }
    return this.run(c, exec.id, actor);
  }

  async decide(actor: HubActor & { userId: string }, workspaceId: string, executionId: string, approve: boolean, note?: string) {
    await this.core.assert(actor.userId, workspaceId, 'integrations.manage');
    const exec = await this.prisma.mcpToolExecution.findFirst({ where: { id: executionId, workspaceId, direction: 'OUTBOUND' } });
    if (!exec) throw new NotFoundException({ code: 'EXECUTION_NOT_FOUND', message: 'Request not found.' });
    if (exec.status !== 'PENDING_APPROVAL') throw new BadRequestException({ code: 'ALREADY_DECIDED', message: 'This request was already decided.' });
    if (exec.requestedVia === 'USER' && exec.requestedBy === actor.userId) {
      const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
      if (ws?.ownerId !== actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL', message: 'Someone else must approve a tool call you requested.' });
    }
    const claimed = await this.prisma.mcpToolExecution.updateMany({
      where: { id: exec.id, status: 'PENDING_APPROVAL' },
      data: { status: approve ? 'RUNNING' : 'REJECTED', approvedBy: actor.userId, decidedAt: new Date(), errorMessage: approve ? null : (note || 'Rejected').slice(0, 300) },
    });
    if (claimed.count === 0) throw new BadRequestException({ code: 'ALREADY_DECIDED', message: 'This request was already decided.' });
    const c = await this.prisma.integrationConnection.findUnique({ where: { id: exec.connectionId || '' } });
    await this.core.log({ connection: c, providerKey: 'MCP_CLIENT', workspaceId, actor, action: approve ? 'TOOL_APPROVED' : 'TOOL_REJECTED', summary: `${exec.toolName} ${approve ? 'approved' : 'rejected'}` });
    if (!approve) return this.safeExecution((await this.prisma.mcpToolExecution.findUniqueOrThrow({ where: { id: exec.id } })));
    if (!c || c.status !== 'CONNECTED' || !c.isEnabled) {
      const failed = await this.prisma.mcpToolExecution.update({ where: { id: exec.id }, data: { status: 'FAILED', errorMessage: 'The server is no longer connected.' } });
      return this.safeExecution(failed);
    }
    // Re-check the tool: it may have been switched off while waiting
    const cap = await this.prisma.mcpCapability.findUnique({ where: { id: exec.capabilityId || '' } });
    if (!cap?.isEnabled || !cap.isPresent) {
      const failed = await this.prisma.mcpToolExecution.update({ where: { id: exec.id }, data: { status: 'BLOCKED', errorMessage: 'The tool was switched off before approval.' } });
      return this.safeExecution(failed);
    }
    return this.run(c, exec.id, actor);
  }

  private async run(c: IntegrationConnection, executionId: string, actor: HubActor) {
    const exec = await this.prisma.mcpToolExecution.findUniqueOrThrow({ where: { id: executionId } });
    const started = Date.now();
    try {
      const result = await withMcp(await this.clientOptions(c), (client) => client.callTool(exec.toolName, parseJson(exec.argumentsJson, {})));
      const summary = summarizeToolResult(result);
      await this.core.countUsage(c, 'TOOL_CALL', !summary.isError);
      const done = await this.prisma.mcpToolExecution.update({
        where: { id: exec.id },
        data: {
          status: summary.isError ? 'FAILED' : 'SUCCEEDED',
          // Stored as inert data for people to read; never executed or fed into automatic actions
          resultJson: JSON.stringify({ text: summary.text, structured: result?.structuredContent ?? null }).slice(0, 16000),
          errorMessage: summary.isError ? summary.text.slice(0, 300) || 'The tool reported an error.' : null,
          durationMs: Date.now() - started,
        },
      });
      await this.core.markHealth(c.id, true);
      await this.core.log({ connection: c, actor, action: 'TOOL_EXECUTED', status: summary.isError ? 'FAILED' : 'SUCCESS', summary: `${exec.toolName} ${summary.isError ? 'returned an error' : 'ran'} (${exec.requestedVia.toLowerCase()})`, durationMs: Date.now() - started });
      return this.safeExecution(done);
    } catch (err: any) {
      const message = sanitizeIntegrationError(err);
      await this.core.countUsage(c, 'TOOL_CALL', false);
      await this.core.markHealth(c.id, false, message);
      const failed = await this.prisma.mcpToolExecution.update({ where: { id: exec.id }, data: { status: 'FAILED', errorMessage: message, durationMs: Date.now() - started } });
      await this.core.log({ connection: c, actor, action: 'TOOL_EXECUTED', status: 'FAILED', summary: `${exec.toolName} failed: ${message}` });
      return this.safeExecution(failed);
    }
  }

  private safeExecution(e: any) {
    return { ...e, arguments: parseJson(e.argumentsJson, {}), result: parseJson(e.resultJson, null), argumentsJson: undefined, resultJson: undefined };
  }

  async executions(actorId: string, workspaceId: string, q: { connectionId?: string; status?: string; direction?: string; page?: number; pageSize?: number }) {
    await this.core.assert(actorId, workspaceId, 'integrations.read');
    const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 25));
    const page = Math.max(1, Number(q.page) || 1);
    const where: any = { workspaceId };
    if (q.connectionId) where.connectionId = q.connectionId;
    if (q.status) where.status = q.status;
    if (q.direction) where.direction = q.direction;
    const [items, total] = await Promise.all([
      this.prisma.mcpToolExecution.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.mcpToolExecution.count({ where }),
    ]);
    const userIds = [...new Set(items.flatMap((i) => [i.requestedBy, i.approvedBy]).filter(Boolean) as string[])];
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } });
    const name = new Map(users.map((u) => [u.id, u.displayName || 'Member']));
    return {
      items: items.map((i) => ({ ...this.safeExecution(i), requestedByName: i.requestedBy ? name.get(i.requestedBy) : null, approvedByName: i.approvedBy ? name.get(i.approvedBy) : null })),
      total,
      page,
      pageSize,
    };
  }

  /**
   * Tools an AI feature may offer to this person: enabled, marked for AI and runnable by them. Their results are
   * returned as data; a write tool called by AI always waits for a person to approve it.
   */
  async toolsForAi(userId: string, workspaceId: string) {
    await this.core.assert(userId, workspaceId, 'integrations.read');
    const caps = await this.prisma.mcpCapability.findMany({
      where: { workspaceId, kind: 'TOOL', isEnabled: true, isPresent: true, allowAi: true, connection: { status: 'CONNECTED', isEnabled: true } },
      include: { connection: { select: { id: true, name: true } } },
    });
    const out = [];
    for (const cap of caps) {
      if (!(await this.mayRun(userId, workspaceId, cap))) continue;
      const schema = parseJson<any>(cap.schemaJson, {});
      out.push({
        connectionId: cap.connectionId,
        server: (cap as any).connection.name,
        name: cap.name,
        description: cap.description,
        inputSchema: schema.inputSchema || {},
        accessLevel: cap.accessLevel,
        requiresApproval: cap.requiresApproval || cap.accessLevel === 'WRITE',
      });
    }
    return out;
  }
}
