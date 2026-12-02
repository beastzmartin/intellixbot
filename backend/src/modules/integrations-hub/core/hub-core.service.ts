import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { IntegrationConnection, IntegrationProviderPolicy } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { CATALOG_MAP, INTEGRATION_CATALOG, IntegrationProviderKey } from '../catalog';
import { HubActor, maskSecret, monthStart, parseJson, redact, today } from './hub-util';

export type FallbackPolicy = 'ALWAYS_FALLBACK' | 'WORKSPACE_CHOICE' | 'NEVER_FALLBACK';

export interface ProviderAvailability {
  available: boolean;
  /** Why the provider cannot be used here, in words a person can act on. */
  reason: string | null;
  reasonCode: 'PLATFORM_DISABLED' | 'WORKSPACE_CONNECTIONS_DISABLED' | 'NOT_IN_PLAN' | 'MODULE_DISABLED' | 'PERSONAL_WORKSPACE' | null;
}

/**
 * Shared plumbing: sealed credentials, platform policies, availability by plan/module, activity log and usage.
 */
@Injectable()
export class HubCoreService {
  private readonly logger = new Logger(HubCoreService.name);
  private policyCache: { at: number; rows: IntegrationProviderPolicy[] } | null = null;

  constructor(
    readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
  ) {}

  // ---- credentials ---------------------------------------------------------------------------------

  private aad(connectionId: string) {
    return `integration-connection:${connectionId}`;
  }

  seal(connectionId: string, creds: Record<string, string | null | undefined>): { sealed: string | null; hints: string } {
    const clean = Object.fromEntries(
      Object.entries(creds).filter(([, v]) => typeof v === 'string' && v.trim().length > 0),
    ) as Record<string, string>;
    const hints: Record<string, string> = {};
    // OAuth token pairs are never shown, not even masked
    const hidden = new Set(['oauthAccessToken', 'oauthRefreshToken', 'oauthClientSecret']);
    for (const [k, v] of Object.entries(clean)) {
      if (!hidden.has(k)) hints[k] = maskSecret(v);
    }
    if (Object.keys(clean).length === 0) return { sealed: null, hints: '{}' };
    return { sealed: this.secretBox.seal(JSON.stringify(clean), this.aad(connectionId)), hints: JSON.stringify(hints) };
  }

  open(connection: Pick<IntegrationConnection, 'id' | 'credentialsEncrypted'>): Record<string, string> {
    if (!connection.credentialsEncrypted) return {};
    try {
      return JSON.parse(this.secretBox.open(connection.credentialsEncrypted, this.aad(connection.id)));
    } catch {
      this.logger.warn(`Credentials of integration ${connection.id} could not be decrypted`);
      return {};
    }
  }

  /** Merges a credential update: undefined keeps the stored value, empty string or null removes it. */
  mergeCredentials(
    current: Record<string, string>,
    update: Record<string, string | null | undefined> | undefined,
  ): Record<string, string> {
    const next = { ...current };
    for (const [k, v] of Object.entries(update || {})) {
      if (v === undefined) continue;
      if (v === null || String(v).trim() === '') delete next[k];
      else next[k] = String(v).trim();
    }
    return next;
  }

  sealString(value: string, context: string): string {
    return this.secretBox.seal(value, context);
  }

  openString(value: string, context: string): string {
    return this.secretBox.open(value, context);
  }

  // ---- policies --------------------------------------------------------------------------------------

  async policies(): Promise<IntegrationProviderPolicy[]> {
    if (this.policyCache && Date.now() - this.policyCache.at < 10_000) return this.policyCache.rows;
    let rows = await this.prisma.integrationProviderPolicy.findMany();
    const missing = INTEGRATION_CATALOG.filter((d) => !rows.some((r) => r.providerKey === d.key));
    if (missing.length) {
      await this.prisma.integrationProviderPolicy.createMany({
        data: missing.map((d) => ({
          providerKey: d.key,
          requiredModule: d.scope === 'WORKSPACE' ? 'integrations' : null,
          fallbackPolicy: d.key === 'SMTP' || d.key === 'WHATSAPP_CLOUD' ? 'WORKSPACE_CHOICE' : 'NEVER_FALLBACK',
        })),
        skipDuplicates: true,
      });
      rows = await this.prisma.integrationProviderPolicy.findMany();
    }
    this.policyCache = { at: Date.now(), rows };
    return rows;
  }

  invalidatePolicies() {
    this.policyCache = null;
  }

  async policy(key: IntegrationProviderKey): Promise<IntegrationProviderPolicy> {
    const row = (await this.policies()).find((p) => p.providerKey === key);
    if (!row) throw new NotFoundException({ code: 'INTEGRATION_NOT_FOUND', message: 'Unknown integration.' });
    return row;
  }

  policyConfig<T extends Record<string, any>>(policy: IntegrationProviderPolicy): T {
    return parseJson<T>(policy.configJson, {} as T);
  }

  /** Platform switch, workspace-owned switch, plan allow-list and workspace module, in that order. */
  async availability(key: IntegrationProviderKey, workspaceId: string | null): Promise<ProviderAvailability> {
    const def = CATALOG_MAP.get(key)!;
    const policy = await this.policy(key);
    if (!policy.isEnabled) {
      return { available: false, reasonCode: 'PLATFORM_DISABLED', reason: `${def.name} is switched off on this platform.` };
    }
    if (def.scope === 'WORKSPACE' && !policy.allowWorkspaceConnections) {
      return {
        available: false,
        reasonCode: 'WORKSPACE_CONNECTIONS_DISABLED',
        reason: `The platform does not allow workspaces to connect their own ${def.name}.`,
      };
    }
    if (!workspaceId) return { available: true, reason: null, reasonCode: null };
    if (def.scope === 'WORKSPACE') {
      const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { type: true } });
      if (ws?.type === 'PERSONAL') {
        return { available: false, reasonCode: 'PERSONAL_WORKSPACE', reason: `${def.name} belongs to team and business workspaces. Switch to one to set it up.` };
      }
    }
    const plans = parseJson<string[]>(policy.allowedPlanCodes, []);
    const ent = await this.entitlements.forWorkspace(workspaceId);
    if (plans.length && ent && !plans.includes(ent.planCode)) {
      return { available: false, reasonCode: 'NOT_IN_PLAN', reason: `${def.name} is not included in the ${ent.planName} plan.` };
    }
    if (policy.requiredModule && ent && !ent.modules.has(policy.requiredModule)) {
      return {
        available: false,
        reasonCode: 'NOT_IN_PLAN',
        reason: `${def.name} needs the ${policy.requiredModule} module, which this workspace's plan does not include.`,
      };
    }
    if (policy.requiredModule) {
      const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { enabledModules: true } });
      const enabled = parseJson<string[] | null>(ws?.enabledModules, null);
      if (Array.isArray(enabled) && enabled.length > 0 && !enabled.includes(policy.requiredModule)) {
        return {
          available: false,
          reasonCode: 'MODULE_DISABLED',
          reason: `Turn on the ${policy.requiredModule} module in workspace settings to use ${def.name}.`,
        };
      }
    }
    return { available: true, reason: null, reasonCode: null };
  }

  async assertAvailable(key: IntegrationProviderKey, workspaceId: string | null) {
    const a = await this.availability(key, workspaceId);
    if (!a.available) throw new ForbiddenException({ code: a.reasonCode || 'INTEGRATION_UNAVAILABLE', message: a.reason });
  }

  /** Monthly call cap per workspace (or per user for personal integrations). */
  async assertWithinMonthlyLimit(key: IntegrationProviderKey, owner: { workspaceId?: string | null; userId?: string | null }) {
    const policy = await this.policy(key);
    if (!policy.monthlyCallLimit) return;
    const where: any = { providerKey: key, day: { gte: monthStart() } };
    if (owner.workspaceId) where.workspaceId = owner.workspaceId;
    else if (owner.userId) where.userId = owner.userId;
    const sum = await this.prisma.integrationUsageDaily.aggregate({ where, _sum: { count: true } });
    if ((sum._sum.count || 0) >= policy.monthlyCallLimit) {
      throw new ForbiddenException({
        code: 'INTEGRATION_LIMIT_REACHED',
        message: `The monthly limit of ${policy.monthlyCallLimit} calls for ${CATALOG_MAP.get(key)!.name} has been reached.`,
      });
    }
  }

  // ---- permissions -------------------------------------------------------------------------------------

  async can(userId: string, workspaceId: string, permission: 'integrations.read' | 'integrations.manage') {
    return this.authz.can(userId, permission, { workspaceId });
  }

  async assert(userId: string, workspaceId: string, permission: 'integrations.read' | 'integrations.manage') {
    await this.authz.assertPermission(userId, permission, { workspaceId });
  }

  async assertMember(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId });
  }

  async roleKey(userId: string, workspaceId: string): Promise<string | null> {
    const m = await this.prisma.workspaceMembership.findFirst({
      where: { userId, workspaceId, status: 'ACTIVE' },
      select: { role: { select: { key: true } } },
    });
    return m?.role?.key || null;
  }

  // ---- activity and usage -----------------------------------------------------------------------------------

  async log(params: {
    connection?: Pick<IntegrationConnection, 'id' | 'providerKey' | 'workspaceId' | 'userId'> | null;
    providerKey?: string;
    workspaceId?: string | null;
    actor?: HubActor | null;
    action: string;
    status?: 'SUCCESS' | 'FAILED' | 'INFO';
    summary: string;
    detail?: unknown;
    durationMs?: number;
  }) {
    try {
      await this.prisma.integrationActivityLog.create({
        data: {
          connectionId: params.connection?.id || null,
          providerKey: params.connection?.providerKey || params.providerKey || 'UNKNOWN',
          workspaceId: params.connection?.workspaceId ?? params.workspaceId ?? null,
          userId: params.actor?.userId ?? params.connection?.userId ?? null,
          actorLabel: params.actor?.label || (params.actor ? null : 'System'),
          action: params.action,
          status: params.status || 'SUCCESS',
          summary: params.summary.slice(0, 500),
          detailJson: params.detail === undefined ? null : JSON.stringify(redact(params.detail)).slice(0, 8000),
          durationMs: params.durationMs ?? null,
        },
      });
    } catch (err: any) {
      this.logger.warn(`Integration activity could not be recorded: ${err.message}`);
    }
  }

  async countUsage(
    connection: Pick<IntegrationConnection, 'id' | 'providerKey' | 'workspaceId' | 'userId'>,
    metric: 'API_CALL' | 'MESSAGE_SENT' | 'MESSAGE_FAILED' | 'EVENT_SYNCED' | 'TOOL_CALL',
    ok = true,
    count = 1,
  ) {
    try {
      const policy = await this.policy(connection.providerKey as IntegrationProviderKey).catch(() => null);
      const cost = BigInt((policy?.unitCostMicros || 0) * count);
      const day = today();
      await this.prisma.integrationUsageDaily.upsert({
        where: { day_connectionId_metric: { day, connectionId: connection.id, metric } },
        create: {
          day,
          connectionId: connection.id,
          providerKey: connection.providerKey,
          workspaceId: connection.workspaceId,
          userId: connection.userId,
          metric,
          count,
          errorCount: ok ? 0 : count,
          costMicros: cost,
        },
        update: { count: { increment: count }, errorCount: { increment: ok ? 0 : count }, costMicros: { increment: cost } },
      });
    } catch (err: any) {
      this.logger.warn(`Integration usage could not be recorded: ${err.message}`);
    }
  }

  /** Records the outcome of a call against a connection's health fields. */
  async markHealth(connectionId: string, ok: boolean, error?: string | null, extra: Record<string, unknown> = {}) {
    const now = new Date();
    await this.prisma.integrationConnection
      .update({
        where: { id: connectionId },
        data: ok
          ? { lastCheckedAt: now, lastSuccessAt: now, consecutiveFailures: 0, lastError: null, ...extra }
          : {
              lastCheckedAt: now,
              lastError: (error || 'Unknown error').slice(0, 500),
              lastErrorAt: now,
              consecutiveFailures: { increment: 1 },
              ...extra,
            },
      })
      .catch(() => undefined);
  }
}
