import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { IntegrationConnection } from '@prisma/client';
import { CATALOG_MAP, INTEGRATION_CATALOG, IntegrationProviderKey } from '../catalog';
import { HubCoreService } from './hub-core.service';
import { HubJobsService } from './hub-jobs.service';
import { HubActor, parseJson } from './hub-util';

export type ConnectionHealth = 'HEALTHY' | 'DEGRADED' | 'FAILING' | 'NEEDS_ATTENTION' | 'PAUSED' | 'UNKNOWN';

/** Provider modules register what happens on test and disconnect. */
export interface ProviderHooks {
  test?: (connection: IntegrationConnection, actor: HubActor) => Promise<{ ok: boolean; message: string; detail?: unknown }>;
  disconnect?: (connection: IntegrationConnection, actor: HubActor) => Promise<void>;
  /** Fields from configJson that are safe to show; secrets never live in configJson. */
  publicConfig?: (config: Record<string, any>, connection: IntegrationConnection) => Record<string, any>;
}

export function healthOf(c: Pick<IntegrationConnection, 'status' | 'isEnabled' | 'consecutiveFailures' | 'lastSuccessAt' | 'lastErrorAt'>): ConnectionHealth {
  if (!c.isEnabled || c.status === 'DISABLED') return 'PAUSED';
  if (c.status === 'NEEDS_REAUTH' || c.status === 'PENDING') return 'NEEDS_ATTENTION';
  if (c.status === 'ERROR' || c.consecutiveFailures >= 3) return 'FAILING';
  if (c.consecutiveFailures > 0) return 'DEGRADED';
  if (c.status === 'CONNECTED') return c.lastSuccessAt || !c.lastErrorAt ? 'HEALTHY' : 'DEGRADED';
  return 'UNKNOWN';
}

@Injectable()
export class ConnectionsService {
  private readonly hooks = new Map<string, ProviderHooks>();

  constructor(
    private readonly core: HubCoreService,
    private readonly jobs: HubJobsService,
  ) {}

  registerHooks(key: IntegrationProviderKey, hooks: ProviderHooks) {
    this.hooks.set(key, hooks);
  }

  get prisma() {
    return this.core.prisma;
  }

  toSafe(c: IntegrationConnection) {
    const def = CATALOG_MAP.get(c.providerKey as IntegrationProviderKey);
    const config = parseJson<Record<string, any>>(c.configJson, {});
    const publicConfig = this.hooks.get(c.providerKey)?.publicConfig?.(config, c) ?? config;
    return {
      id: c.id,
      scope: c.scope,
      providerKey: c.providerKey,
      providerName: def?.name || c.providerKey,
      category: def?.category,
      workspaceId: c.workspaceId,
      userId: c.userId,
      name: c.name,
      status: c.status,
      health: healthOf(c),
      isEnabled: c.isEnabled,
      externalAccount: c.externalAccount,
      config: publicConfig,
      credentialHints: parseJson<Record<string, string>>(c.credentialHintsJson, {}),
      hasCredentials: Boolean(c.credentialsEncrypted),
      tokenExpiresAt: c.tokenExpiresAt,
      lastCheckedAt: c.lastCheckedAt,
      lastSuccessAt: c.lastSuccessAt,
      lastSyncAt: c.lastSyncAt,
      lastError: c.lastError,
      lastErrorAt: c.lastErrorAt,
      consecutiveFailures: c.consecutiveFailures,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  /** Loads a connection the actor may see. Personal connections are visible to their owner only. */
  async load(actorId: string, connectionId: string, need: 'read' | 'manage'): Promise<IntegrationConnection> {
    const c = await this.prisma.integrationConnection.findUnique({ where: { id: connectionId } });
    if (!c || c.status === 'DISCONNECTED') {
      throw new NotFoundException({ code: 'CONNECTION_NOT_FOUND', message: 'This connection does not exist or was disconnected.' });
    }
    if (c.scope === 'PERSONAL') {
      if (c.userId !== actorId) throw new NotFoundException({ code: 'CONNECTION_NOT_FOUND', message: 'This connection does not exist or was disconnected.' });
      return c;
    }
    await this.core.assert(actorId, c.workspaceId!, need === 'manage' ? 'integrations.manage' : 'integrations.read');
    return c;
  }

  /** Same as load() but also checks that the connection belongs to the workspace in the URL. */
  async loadInWorkspace(actorId: string, workspaceId: string, connectionId: string, need: 'read' | 'manage') {
    const c = await this.load(actorId, connectionId, need);
    if (c.scope === 'WORKSPACE' && c.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'CONNECTION_NOT_FOUND', message: 'This connection does not exist or was disconnected.' });
    }
    return c;
  }

  async listForWorkspace(actorId: string, workspaceId: string) {
    await this.core.assertMember(actorId, workspaceId);
    const canRead = await this.core.can(actorId, workspaceId, 'integrations.read');
    const [workspaceRows, personalRows] = await Promise.all([
      canRead
        ? this.prisma.integrationConnection.findMany({
            where: { scope: 'WORKSPACE', workspaceId, status: { not: 'DISCONNECTED' } },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([] as IntegrationConnection[]),
      this.prisma.integrationConnection.findMany({
        where: { scope: 'PERSONAL', userId: actorId, status: { not: 'DISCONNECTED' } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return [...personalRows, ...workspaceRows].map((c) => this.toSafe(c));
  }

  /** The catalog with availability, the actor's rights and connection counts for this workspace. */
  async catalog(actorId: string, workspaceId: string) {
    await this.core.assertMember(actorId, workspaceId);
    const [canRead, canManage, rows] = await Promise.all([
      this.core.can(actorId, workspaceId, 'integrations.read'),
      this.core.can(actorId, workspaceId, 'integrations.manage'),
      this.prisma.integrationConnection.findMany({
        where: {
          status: { not: 'DISCONNECTED' },
          OR: [{ scope: 'WORKSPACE', workspaceId }, { scope: 'PERSONAL', userId: actorId }],
        },
      }),
    ]);
    const out = [];
    for (const def of INTEGRATION_CATALOG) {
      const availability = await this.core.availability(def.key, def.scope === 'WORKSPACE' ? workspaceId : null);
      const policy = await this.core.policy(def.key);
      const mine = rows.filter((r) => r.providerKey === def.key);
      const canConfigure = def.scope === 'PERSONAL' ? true : canManage;
      out.push({
        ...def,
        availability,
        fallbackPolicy: policy.fallbackPolicy,
        requireOwnCredentials: policy.requireOwnCredentials,
        connectionCount: mine.length,
        connectedCount: mine.filter((r) => r.status === 'CONNECTED' && r.isEnabled).length,
        health: mine.length ? mine.map((m) => healthOf(m)).sort((a, b) => rank(a) - rank(b))[0] : null,
        canView: def.scope === 'PERSONAL' ? true : canRead,
        canConfigure,
      });
    }
    return out;
  }

  async setEnabled(actor: HubActor & { userId: string }, connectionId: string, enabled: boolean) {
    const c = await this.load(actor.userId, connectionId, 'manage');
    if (enabled) await this.core.assertAvailable(c.providerKey as IntegrationProviderKey, c.scope === 'WORKSPACE' ? c.workspaceId : null);
    const updated = await this.prisma.integrationConnection.update({
      where: { id: c.id },
      data: {
        isEnabled: enabled,
        status: enabled ? (c.status === 'DISABLED' ? (c.lastSuccessAt ? 'CONNECTED' : 'PENDING') : c.status) : 'DISABLED',
        updatedBy: actor.userId,
      },
    });
    if (!enabled) await this.jobs.cancelForConnection(c.id);
    await this.core.log({ connection: c, actor, action: enabled ? 'ENABLED' : 'DISABLED', summary: `${c.name} ${enabled ? 'enabled' : 'paused'}` });
    return this.toSafe(updated);
  }

  async test(actor: HubActor & { userId: string }, connectionId: string) {
    const c = await this.load(actor.userId, connectionId, 'manage');
    const hook = this.hooks.get(c.providerKey)?.test;
    if (!hook) throw new BadRequestException({ code: 'TEST_NOT_SUPPORTED', message: 'This integration has no connection test.' });
    const started = Date.now();
    const res = await hook(c, actor);
    await this.core.markHealth(c.id, res.ok, res.ok ? null : res.message, res.ok ? { status: c.isEnabled ? 'CONNECTED' : 'DISABLED' } : {});
    await this.core.log({
      connection: c,
      actor,
      action: 'TESTED',
      status: res.ok ? 'SUCCESS' : 'FAILED',
      summary: res.message,
      detail: res.detail,
      durationMs: Date.now() - started,
    });
    const fresh = await this.prisma.integrationConnection.findUniqueOrThrow({ where: { id: c.id } });
    return { ok: res.ok, message: res.message, detail: res.detail ?? null, connection: this.toSafe(fresh) };
  }

  async disconnect(actor: HubActor & { userId: string }, connectionId: string) {
    const c = await this.load(actor.userId, connectionId, 'manage');
    const hook = this.hooks.get(c.providerKey)?.disconnect;
    let cleanupError: string | null = null;
    if (hook) {
      try {
        await hook(c, actor);
      } catch (err: any) {
        // Disconnecting must always succeed locally; the remote clean-up result is reported
        cleanupError = err?.message || 'Remote clean-up failed';
      }
    }
    await this.jobs.cancelForConnection(c.id);
    await this.prisma.integrationConnection.update({
      where: { id: c.id },
      data: {
        status: 'DISCONNECTED',
        isEnabled: false,
        credentialsEncrypted: null,
        credentialHintsJson: '{}',
        disconnectedAt: new Date(),
        updatedBy: actor.userId,
      },
    });
    await this.core.log({
      connection: c,
      actor,
      action: 'DISCONNECTED',
      status: cleanupError ? 'FAILED' : 'SUCCESS',
      summary: cleanupError ? `${c.name} disconnected; remote clean-up failed: ${cleanupError}` : `${c.name} disconnected and credentials erased`,
    });
    return { disconnected: true, cleanupError };
  }

  async assertCapacity(workspaceId: string, key: IntegrationProviderKey) {
    const policy = await this.core.policy(key);
    const count = await this.prisma.integrationConnection.count({
      where: { workspaceId, providerKey: key, scope: 'WORKSPACE', status: { not: 'DISCONNECTED' } },
    });
    if (count >= policy.maxConnectionsPerWorkspace) {
      throw new ForbiddenException({
        code: 'CONNECTION_LIMIT_REACHED',
        message: `This workspace already has the maximum of ${policy.maxConnectionsPerWorkspace} ${CATALOG_MAP.get(key)!.name} connection(s).`,
      });
    }
  }

  async activity(actorId: string, workspaceId: string, q: { connectionId?: string; providerKey?: string; status?: string; page?: number; pageSize?: number }) {
    await this.core.assertMember(actorId, workspaceId);
    const canRead = await this.core.can(actorId, workspaceId, 'integrations.read');
    const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 25));
    const page = Math.max(1, Number(q.page) || 1);
    // Members without integrations.read see the activity of their own personal connections only
    const where: any = canRead
      ? { OR: [{ workspaceId }, { workspaceId: null, userId: actorId }] }
      : { workspaceId: null, userId: actorId };
    if (q.connectionId) where.connectionId = q.connectionId;
    if (q.providerKey) where.providerKey = q.providerKey;
    if (q.status) where.status = q.status;
    const [items, total] = await Promise.all([
      this.prisma.integrationActivityLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.integrationActivityLog.count({ where }),
    ]);
    return {
      items: items.map((i) => ({ ...i, detail: parseJson(i.detailJson, null), detailJson: undefined })),
      total,
      page,
      pageSize,
    };
  }

  async usage(actorId: string, workspaceId: string, days = 30) {
    await this.core.assert(actorId, workspaceId, 'integrations.read');
    const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const rows = await this.prisma.integrationUsageDaily.findMany({ where: { workspaceId, day: { gte: since } }, orderBy: { day: 'asc' } });
    return rows.map((r) => ({ ...r, costMicros: Number(r.costMicros) }));
  }

  async jobsFor(actorId: string, connectionId: string, limit = 30) {
    const c = await this.load(actorId, connectionId, 'read');
    const jobs = await this.prisma.integrationJob.findMany({ where: { connectionId: c.id }, orderBy: { createdAt: 'desc' }, take: limit });
    return jobs.map((j) => ({
      id: j.id,
      kind: j.kind,
      status: j.status,
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      lastError: j.lastError,
      result: parseJson(j.resultJson, null),
      runAfter: j.runAfter,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      createdAt: j.createdAt,
    }));
  }
}

function rank(h: ConnectionHealth): number {
  return ['FAILING', 'NEEDS_ATTENTION', 'DEGRADED', 'PAUSED', 'UNKNOWN', 'HEALTHY'].indexOf(h);
}
