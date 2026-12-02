import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { CATALOG_BY_KEY } from '../../saas/core/catalog';
import { CATALOG_MAP, INTEGRATION_CATALOG, IntegrationProviderKey, isProviderKey } from '../catalog';
import { ConnectionsService, healthOf } from '../core/connections.service';
import { HubCoreService } from '../core/hub-core.service';
import { HubJobsService } from '../core/hub-jobs.service';
import { parseJson } from '../core/hub-util';
import { GoogleCalendarService } from '../google/google-calendar.service';

export interface PolicyUpdate {
  isEnabled?: boolean;
  allowWorkspaceConnections?: boolean;
  fallbackPolicy?: 'ALWAYS_FALLBACK' | 'WORKSPACE_CHOICE' | 'NEVER_FALLBACK';
  requireOwnCredentials?: boolean;
  maxConnectionsPerWorkspace?: number;
  monthlyCallLimit?: number | null;
  unitCostMicros?: number;
  costCurrency?: string;
  allowedPlanCodes?: string[];
  requiredModule?: string | null;
  config?: Record<string, unknown>;
  reason: string;
}

/** Super Admin view of every integration: policies, availability, connections, usage, cost and health. */
@Injectable()
export class HubPlatformService {
  constructor(
    private readonly core: HubCoreService,
    private readonly connections: ConnectionsService,
    private readonly jobs: HubJobsService,
    private readonly calendar: GoogleCalendarService,
    private readonly audit: PlatformAuditService,
  ) {}

  private get prisma() {
    return this.core.prisma;
  }

  async policies() {
    const rows = await this.core.policies();
    const plans = await this.prisma.subscriptionPlan.findMany({ where: { status: { not: 'ARCHIVED' } }, select: { code: true, name: true }, orderBy: { sortOrder: 'asc' } });
    const calendarSetup = await this.calendar.setupStatus();
    return {
      plans,
      modules: [...CATALOG_BY_KEY.values()].filter((d) => d.kind === 'MODULE').map((d) => ({ key: d.key, name: d.name })),
      providers: INTEGRATION_CATALOG.map((def) => {
        const p = rows.find((r) => r.providerKey === def.key)!;
        return {
          ...def,
          policy: {
            isEnabled: p.isEnabled,
            allowWorkspaceConnections: p.allowWorkspaceConnections,
            fallbackPolicy: p.fallbackPolicy,
            requireOwnCredentials: p.requireOwnCredentials,
            maxConnectionsPerWorkspace: p.maxConnectionsPerWorkspace,
            monthlyCallLimit: p.monthlyCallLimit,
            unitCostMicros: p.unitCostMicros,
            costCurrency: p.costCurrency,
            allowedPlanCodes: parseJson<string[]>(p.allowedPlanCodes, []),
            requiredModule: p.requiredModule,
            config: parseJson<Record<string, unknown>>(p.configJson, {}),
            updatedAt: p.updatedAt,
          },
          setup: def.key === 'GOOGLE_CALENDAR' ? calendarSetup : null,
        };
      }),
    };
  }

  async updatePolicy(actor: PlatformActor, key: string, input: PolicyUpdate) {
    if (!isProviderKey(key)) throw new NotFoundException({ code: 'INTEGRATION_NOT_FOUND', message: 'Unknown integration.' });
    if (!input.reason || input.reason.trim().length < 5) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Give a reason of at least 5 characters.' });
    const before = await this.core.policy(key);
    const data: Record<string, any> = { updatedBy: actor.userId };
    if (input.isEnabled !== undefined) data.isEnabled = input.isEnabled;
    if (input.allowWorkspaceConnections !== undefined) data.allowWorkspaceConnections = input.allowWorkspaceConnections;
    if (input.fallbackPolicy !== undefined) data.fallbackPolicy = input.fallbackPolicy;
    if (input.requireOwnCredentials !== undefined) {
      if (input.requireOwnCredentials && !['SMTP', 'WHATSAPP_CLOUD'].includes(key)) {
        throw new BadRequestException({ code: 'NOT_APPLICABLE', message: 'Own credentials can only be required for SMTP and WhatsApp.' });
      }
      data.requireOwnCredentials = input.requireOwnCredentials;
    }
    if (input.maxConnectionsPerWorkspace !== undefined) data.maxConnectionsPerWorkspace = Math.min(100, Math.max(1, Math.round(input.maxConnectionsPerWorkspace)));
    if (input.monthlyCallLimit !== undefined) data.monthlyCallLimit = input.monthlyCallLimit === null ? null : Math.max(1, Math.round(input.monthlyCallLimit));
    if (input.unitCostMicros !== undefined) data.unitCostMicros = Math.max(0, Math.round(input.unitCostMicros));
    if (input.costCurrency !== undefined) {
      if (!/^[A-Z]{3}$/.test(input.costCurrency)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Use a three-letter currency code.' });
      data.costCurrency = input.costCurrency;
    }
    if (input.allowedPlanCodes !== undefined) {
      const known = new Set((await this.prisma.subscriptionPlan.findMany({ select: { code: true } })).map((p) => p.code));
      const unknown = input.allowedPlanCodes.filter((c) => !known.has(c));
      if (unknown.length) throw new BadRequestException({ code: 'UNKNOWN_PLAN', message: `Unknown plan: ${unknown.join(', ')}` });
      data.allowedPlanCodes = JSON.stringify([...new Set(input.allowedPlanCodes)]);
    }
    if (input.requiredModule !== undefined) {
      if (input.requiredModule && CATALOG_BY_KEY.get(input.requiredModule)?.kind !== 'MODULE') {
        throw new BadRequestException({ code: 'UNKNOWN_MODULE', message: 'Unknown module.' });
      }
      data.requiredModule = input.requiredModule || null;
    }
    if (input.config !== undefined) {
      const cfg = { ...parseJson<Record<string, unknown>>(before.configJson, {}) };
      if (key === 'GOOGLE_CALENDAR' && 'redirectUri' in input.config) {
        const v = String(input.config.redirectUri || '').trim();
        if (v && !/^https?:\/\/[^\s]+$/.test(v)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Enter a full redirect URL.' });
        if (v) cfg.redirectUri = v;
        else delete cfg.redirectUri;
      }
      data.configJson = JSON.stringify(cfg);
    }
    const after = await this.prisma.integrationProviderPolicy.update({ where: { providerKey: key }, data });
    this.core.invalidatePolicies();
    await this.audit.log(actor, {
      action: 'integrations_hub.policy_updated',
      targetType: 'integration_policy',
      targetId: key,
      previous: before,
      updated: after,
      reason: input.reason.trim(),
    });
    await this.core.log({ providerKey: key, actor: { userId: actor.userId, label: actor.label }, action: 'POLICY_UPDATED', summary: `Platform policy for ${CATALOG_MAP.get(key)!.name} changed: ${input.reason.trim()}` });
    return (await this.policies()).providers.find((p) => p.key === key);
  }

  async overview(days = 30) {
    const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const [conns, usage, jobs, messages, recentErrors, execs] = await Promise.all([
      this.prisma.integrationConnection.findMany({
        where: { status: { not: 'DISCONNECTED' } },
        select: { providerKey: true, status: true, isEnabled: true, consecutiveFailures: true, lastSuccessAt: true, lastErrorAt: true },
      }),
      this.prisma.integrationUsageDaily.findMany({ where: { day: { gte: since } } }),
      this.prisma.integrationJob.groupBy({ by: ['status'], _count: true }),
      this.prisma.integrationMessageLog.groupBy({ by: ['channel', 'status'], where: { createdAt: { gte: new Date(Date.now() - days * 86_400_000) } }, _count: true }),
      this.prisma.integrationActivityLog.findMany({ where: { status: 'FAILED' }, orderBy: { createdAt: 'desc' }, take: 15 }),
      this.prisma.mcpToolExecution.groupBy({ by: ['direction', 'status'], where: { createdAt: { gte: new Date(Date.now() - days * 86_400_000) } }, _count: true }),
    ]);
    const policies = await this.core.policies();
    const providers = INTEGRATION_CATALOG.map((def) => {
      const mine = conns.filter((c) => c.providerKey === def.key);
      const u = usage.filter((x) => x.providerKey === def.key);
      const health: Record<string, number> = {};
      for (const c of mine) health[healthOf(c)] = (health[healthOf(c)] || 0) + 1;
      const policy = policies.find((p) => p.providerKey === def.key);
      return {
        key: def.key,
        name: def.name,
        enabled: policy?.isEnabled ?? false,
        connections: mine.length,
        active: mine.filter((c) => c.status === 'CONNECTED' && c.isEnabled).length,
        health,
        calls: u.reduce((s, x) => s + x.count, 0),
        errors: u.reduce((s, x) => s + x.errorCount, 0),
        costMicros: u.reduce((s, x) => s + Number(x.costMicros), 0),
        currency: policy?.costCurrency || 'INR',
      };
    });
    const daily = new Map<string, { calls: number; errors: number }>();
    for (const x of usage) {
      const d = daily.get(x.day) || { calls: 0, errors: 0 };
      d.calls += x.count;
      d.errors += x.errorCount;
      daily.set(x.day, d);
    }
    return {
      days,
      providers,
      daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
      jobs: Object.fromEntries(jobs.map((j) => [j.status, j._count])),
      messages: messages.map((m) => ({ channel: m.channel, status: m.status, count: m._count })),
      toolCalls: execs.map((e) => ({ direction: e.direction, status: e.status, count: e._count })),
      recentErrors: recentErrors.map((e) => ({ id: e.id, providerKey: e.providerKey, workspaceId: e.workspaceId, summary: e.summary, createdAt: e.createdAt })),
    };
  }

  async connectionsList(q: { providerKey?: string; status?: string; search?: string; page?: number; pageSize?: number }) {
    const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 25));
    const page = Math.max(1, Number(q.page) || 1);
    const where: any = { status: q.status ? q.status : { not: 'DISCONNECTED' } };
    if (q.providerKey) where.providerKey = q.providerKey;
    if (q.search) where.OR = [{ name: { contains: q.search, mode: 'insensitive' } }, { externalAccount: { contains: q.search, mode: 'insensitive' } }, { workspace: { name: { contains: q.search, mode: 'insensitive' } } }];
    const [rows, total] = await Promise.all([
      this.prisma.integrationConnection.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { workspace: { select: { name: true } }, user: { select: { displayName: true } } },
      }),
      this.prisma.integrationConnection.count({ where }),
    ]);
    return {
      items: rows.map((r) => {
        const s = this.connections.toSafe(r);
        // Platform staff see metadata and health, never configuration details of a customer's connection
        return { ...s, config: undefined, credentialHints: undefined, workspaceName: (r as any).workspace?.name || null, ownerName: (r as any).user?.displayName || null };
      }),
      total,
      page,
      pageSize,
    };
  }

  async suspendConnection(actor: PlatformActor, connectionId: string, reason: string) {
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Give a reason of at least 5 characters.' });
    const c = await this.prisma.integrationConnection.findUnique({ where: { id: connectionId } });
    if (!c || c.status === 'DISCONNECTED') throw new NotFoundException({ code: 'CONNECTION_NOT_FOUND', message: 'Connection not found.' });
    const updated = await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { isEnabled: false, status: 'DISABLED', lastError: `Paused by the platform: ${reason.trim()}`.slice(0, 500), lastErrorAt: new Date() } });
    await this.jobs.cancelForConnection(c.id);
    await this.audit.log(actor, { action: 'integrations_hub.connection_paused', targetType: 'integration_connection', targetId: c.id, workspaceId: c.workspaceId, reason: reason.trim() });
    await this.core.log({ connection: c, actor: { userId: actor.userId, label: actor.label }, action: 'DISABLED', status: 'INFO', summary: `Paused by the platform: ${reason.trim()}` });
    return { ...this.connections.toSafe(updated), config: undefined, credentialHints: undefined };
  }

  async jobsList(q: { status?: string; kind?: string }) {
    const rows = await this.prisma.integrationJob.findMany({
      where: { ...(q.status ? { status: q.status } : { status: { in: ['FAILED', 'DEAD', 'PENDING', 'PROCESSING'] } }), ...(q.kind ? { kind: q.kind } : {}) },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    return rows.map((j) => ({ id: j.id, kind: j.kind, status: j.status, attempts: j.attempts, maxAttempts: j.maxAttempts, lastError: j.lastError, connectionId: j.connectionId, workspaceId: j.workspaceId, runAfter: j.runAfter, updatedAt: j.updatedAt }));
  }

  async retryJob(actor: PlatformActor, jobId: string) {
    const r = await this.jobs.retry(jobId);
    if (!r.count) throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Only failed or dead jobs can be retried.' });
    await this.audit.log(actor, { action: 'integrations_hub.job_retried', targetType: 'integration_job', targetId: jobId });
    return { retried: true };
  }
}
