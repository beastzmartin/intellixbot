import { VOICE_LANGUAGES, isFreeModel } from '../core/voice-routing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import {
  AI_FEATURE_SETS,
  FEATURE_KEY_PATTERN,
  featureKind,
  featureMatches,
  MODEL_ID_PATTERN,
} from '../core/ai.constants';
import { AiCatalogService } from '../services/ai-catalog.service';
import { AiEngineService } from '../services/ai-engine.service';
import { definedOnly } from '../services/ai-admin.service';
import { AiSettingsService, normalizePlatformConfig } from '../services/ai-settings.service';
import { AiAlertsService } from './ai-alerts.service';
import { AiControlHooksService } from './ai-control-hooks.service';
import { AiControlStore, toLimit, toRoute } from './ai-control-store.service';
import { AiCreditsService } from './ai-credits.service';
import {
  AiControlConfig,
  decideFeature,
  describeScope,
  featureCatalog,
  LIMIT_METRICS,
  LIMIT_PERIODS,
  LIMIT_SCOPES,
  limitApplies,
  limitInUnits,
  nextReset,
  countsPerMember,
  nanosToUsdNumber,
  normalizeControlConfig,
  POLICY_RULE_PATTERN,
  POLICY_SCOPES,
  PolicyScope,
  ROUTING_PROFILES,
  SELECTION_STRATEGIES,
  usdToNanosExact,
  WORKSPACE_POLICY_SCOPES,
} from './control.core';

export interface PolicyInput {
  featureRule: string;
  scopeType: PolicyScope;
  scopeId?: string | null;
  effect: 'ALLOW' | 'DENY';
  reason?: string | null;
}

export interface LimitInput {
  name: string;
  featureRule?: string | null;
  scopeType: PolicyScope;
  scopeId?: string | null;
  metric: (typeof LIMIT_METRICS)[number];
  period: (typeof LIMIT_PERIODS)[number];
  perMember?: boolean;
  resetAnchorDay?: number | null;
  limitValue: number;
  enforcement?: 'HARD' | 'SOFT';
  alertAtPct?: number | null;
  isActive?: boolean;
}

export interface RouteInput {
  primaryModel?: string | null;
  fallbackModels?: string[];
  profile?: (typeof ROUTING_PROFILES)[number];
  selectionStrategy?: (typeof SELECTION_STRATEGIES)[number];
  expectedUpdatedAt?: string | null;
  maxPromptPerMillion?: number | null;
  maxOutputPerMillion?: number | null;
  maxOutputTokens?: number | null;
  providerOnly?: string[];
  providerIgnore?: string[];
  temperature?: number | null;
  reasoningEffort?: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' | null;
  timeoutMs?: number | null;
  maxRetries?: number | null;
  routingStrategy?: 'AUTO' | 'OPENROUTER' | 'GROQ' | null;
  crossProviderFallback?: boolean | null;
}

/** A workspace-owned rule or limit; written by a platform administrator (`actor`, `reason`) since workspaces are read-only. */
type WorkspaceCtx = {
  owner: 'WORKSPACE';
  userId: string;
  workspaceId: string;
  actor?: PlatformActor;
  reason?: string;
};

const bad = (message: string, field?: string) =>
  new BadRequestException({
    code: 'AI_CONTROL_INVALID',
    message,
    ...(field ? { fieldIssues: [{ field, message }] } : {}),
  });
const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** Administration of the control center: policies, quotas, routes, model switches, money settings, add-ons. */
@Injectable()
export class AiControlAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AiControlStore,
    private readonly hooks: AiControlHooksService,
    private readonly credits: AiCreditsService,
    private readonly alerts: AiAlertsService,
    private readonly settings: AiSettingsService,
    private readonly catalog: AiCatalogService,
    private readonly engine: AiEngineService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  // ==== overview =============================================================================================

  async overview() {
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [
      platform,
      keys,
      providerCreds,
      spend,
      rate,
      openAlerts,
      pendingOrders,
      policies,
      limits,
      routes,
      models,
      providerModels,
    ] = await Promise.all([
      this.settings.platformConfig(),
      this.settings.keyStatus(),
      this.settings.platformCredentialStatus(),
      this.prisma.$queryRaw<
        Array<{
          cost: string;
          uncertain: string;
          estimated_only: string;
          charged: string;
          requests: number;
          succeeded: number;
          failed: number;
          tokens: string;
          audio_seconds: number;
          speech_chars: string;
          invocations: number;
          ws: number;
        }>
      >`
        SELECT COALESCE(SUM(cost_nanos),0)::text AS cost,
               COALESCE(SUM(uncertain_cost_nanos),0)::text AS uncertain,
               COALESCE(SUM(cost_nanos) FILTER (WHERE cost_source = 'ESTIMATED'),0)::text AS estimated_only,
               COALESCE(SUM(charged_nanos),0)::text AS charged,
               COUNT(*)::int AS requests,
               COUNT(*) FILTER (WHERE status = 'SUCCESS')::int AS succeeded,
               COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
               COALESCE(SUM(prompt_tokens + completion_tokens),0)::text AS tokens,
               COALESCE(SUM(audio_seconds),0)::float8 AS audio_seconds,
               COALESCE(SUM(speech_chars),0)::text AS speech_chars,
               COALESCE(SUM(GREATEST(attempts, CASE WHEN status IN ('SUCCESS','FAILED') THEN 1 ELSE 0 END)),0)::int AS invocations,
               COUNT(DISTINCT workspace_id)::int AS ws
        FROM ai_requests WHERE created_at >= ${month}`,
      this.store.currentRate(),
      this.alerts.list({ status: 'OPEN', limit: 8 }),
      this.prisma.aiAddonOrder.count({ where: { status: 'PENDING' } }),
      this.prisma.aiFeaturePolicy.count({ where: { ownerType: 'PLATFORM' } }),
      this.prisma.aiLimitPolicy.count({ where: { ownerType: 'PLATFORM', isActive: true } }),
      this.prisma.aiFeatureRoute.count(),
      this.prisma.aiModel.groupBy({ by: ['kind', 'isAvailable'], _count: true }),
      this.prisma.aiModel.groupBy({ by: ['provider', 'kind', 'isAvailable'], _count: true }),
    ]);
    const s = spend[0];
    const costUsd = nanosToUsdNumber(BigInt(s?.cost || '0'));
    const estimatedOnlyUsd = nanosToUsdNumber(BigInt(s?.estimated_only || '0'));
    const uncertainCostUsd = nanosToUsdNumber(BigInt(s?.uncertain || '0'));
    const chargedUsd = nanosToUsdNumber(BigInt(s?.charged || '0'));
    return {
      enabled: platform.enabled,
      key: keys.platform,
      providers: (['OPENROUTER', 'GROQ'] as const).map((p) => ({
        provider: p,
        enabled: platform.providers[p].enabled,
        credential: providerCreds.find((c) => c.provider === p) || null,
      })),
      routingStrategy: platform.routingStrategy,
      crossProviderFallback: platform.crossProviderFallback,
      speechEnabled: platform.speechEnabled,
      toolsEnabled: platform.toolsEnabled,
      visionEnabled: platform.visionEnabled,
      circuitBreakers: this.engine.circuitBreakerSnapshot(),
      monthToDate: {
        costUsd,
        finalizedCostUsd: Math.max(0, costUsd - estimatedOnlyUsd),
        estimatedCostUsd: estimatedOnlyUsd,
        uncertainCostUsd,
        chargedUsd,
        costInr: rate ? Math.round(costUsd * rate.rate * 100) / 100 : null,
        requests: s?.requests ?? 0,
        succeeded: s?.succeeded ?? 0,
        failed: s?.failed ?? 0,
        providerInvocations: s?.invocations ?? 0,
        totalTokens: Number(s?.tokens || '0'),
        audioSeconds: Math.round((s?.audio_seconds ?? 0) * 100) / 100,
        speechChars: Number(s?.speech_chars || '0'),
        workspaces: s?.ws ?? 0,
        platformBudgetUsd: platform.platformMonthlyBudgetUsd,
      },
      usdInrRate: rate,
      alerts: openAlerts,
      openAlertCount: await this.alerts.openCount(),
      pendingAddonOrders: pendingOrders,
      counts: { platformPolicies: policies, activeLimits: limits, featureRoutes: routes },
      catalog: models.map((m) => ({ kind: m.kind, available: m.isAvailable, count: m._count })),
      catalogByProvider: providerModels.map((m) => ({
        provider: m.provider,
        kind: m.kind,
        available: m.isAvailable,
        count: m._count,
      })),
    };
  }

  /** Global kill switch: the engine's own `enabled` flag, audited. */
  async setKillSwitch(actor: PlatformActor, enabled: boolean, reason: string) {
    const config = await this.settings.platformConfig();
    await this.settings.savePlatformConfig({ ...config, enabled }, actor.userId);
    await this.platformAudit.log(actor, {
      action: enabled ? 'ai.enabled' : 'ai.kill_switch',
      targetType: 'AI_SETTINGS',
      targetId: 'platform',
      reason,
      previous: { enabled: config.enabled },
      updated: { enabled },
    });
    return { enabled };
  }

  // ==== control settings =====================================================================================

  async controlSettings() {
    return { config: await this.store.config(), rate: await this.store.currentRate() };
  }

  async updateControlSettings(
    actor: PlatformActor,
    patch: Partial<AiControlConfig>,
    reason: string,
  ) {
    const before = await this.store.config();
    // Unset DTO fields arrive as undefined and must not reset stored values
    patch = definedOnly(patch);
    const next = normalizeControlConfig({
      ...before,
      ...patch,
      privacy: { ...before.privacy, ...definedOnly(patch.privacy || {}) },
    } as unknown as Record<string, unknown>);
    await this.store.saveConfig(next, actor.userId);
    await this.platformAudit.log(actor, {
      action: 'ai.control.settings_updated',
      targetType: 'AI_SETTINGS',
      targetId: 'control',
      reason,
      previous: before,
      updated: next,
    });
    return next;
  }

  async fxRates() {
    const rows = await this.prisma.aiFxRate.findMany({
      orderBy: { effectiveFrom: 'desc' },
      take: 50,
    });
    return rows.map((r) => ({
      id: r.id,
      quote: r.quote,
      rate: Number(r.rate.toString()),
      effectiveFrom: r.effectiveFrom,
      note: r.note,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
    }));
  }

  /** A new rate never rewrites history: older requests keep the rate that was in force when they ran. */
  async addFxRate(
    actor: PlatformActor,
    rate: number,
    effectiveFrom: string | null,
    note: string | null,
    reason: string,
  ) {
    if (!Number.isFinite(rate) || rate <= 0 || rate > 10_000)
      throw bad('Enter a rate between 0 and 10,000.', 'rate');
    const from = effectiveFrom ? new Date(effectiveFrom) : new Date();
    if (Number.isNaN(from.getTime())) throw bad('Enter a valid date.', 'effectiveFrom');
    const row = await this.prisma.aiFxRate.create({
      data: {
        quote: 'INR',
        rate: new Prisma.Decimal(rate.toFixed(6)),
        effectiveFrom: from,
        note,
        createdBy: actor.userId,
      },
    });
    this.store.invalidate();
    await this.platformAudit.log(actor, {
      action: 'ai.fx_rate.added',
      targetType: 'AI_FX_RATE',
      targetId: row.id,
      reason,
      updated: { rate, effectiveFrom: from },
    });
    return row;
  }

  // ==== feature policies =====================================================================================

  private async validatePolicy(
    input: PolicyInput,
    owner: 'PLATFORM' | 'WORKSPACE',
    workspaceId: string | null,
  ) {
    if (!POLICY_RULE_PATTERN.test(input.featureRule))
      throw bad('Choose a feature, a feature group or all features.', 'featureRule');
    if (!POLICY_SCOPES.includes(input.scopeType)) throw bad('Unknown scope.', 'scopeType');
    if (owner === 'WORKSPACE' && !WORKSPACE_POLICY_SCOPES.includes(input.scopeType))
      throw bad('A workspace can set rules for itself, a role or a member.', 'scopeType');
    if (!['ALLOW', 'DENY'].includes(input.effect)) throw bad('Choose allow or deny.', 'effect');
    let scopeId = input.scopeType === 'GLOBAL' ? null : (input.scopeId || '').trim() || null;
    if (owner === 'WORKSPACE' && input.scopeType === 'WORKSPACE') scopeId = workspaceId;
    if (input.scopeType !== 'GLOBAL' && !scopeId)
      throw bad('Choose who this rule applies to.', 'scopeId');
    if (
      input.scopeType === 'PLAN' &&
      !(await this.prisma.subscriptionPlan.findUnique({ where: { code: scopeId! } }))
    )
      throw bad('Unknown plan.', 'scopeId');
    if (
      input.scopeType === 'WORKSPACE' &&
      !(await this.prisma.workspace.findUnique({ where: { id: scopeId! }, select: { id: true } }))
    )
      throw bad('Unknown workspace.', 'scopeId');
    if (input.scopeType === 'USER') {
      const where =
        owner === 'WORKSPACE'
          ? { workspaceId: workspaceId!, userId: scopeId!, status: 'ACTIVE' }
          : { userId: scopeId! };
      if (
        !(await this.prisma.workspaceMembership.findFirst({ where, select: { id: true } })) &&
        !(
          owner === 'PLATFORM' &&
          (await this.prisma.user.findUnique({ where: { id: scopeId! }, select: { id: true } }))
        )
      )
        throw bad(
          owner === 'WORKSPACE'
            ? 'That person is not an active member of this workspace.'
            : 'Unknown user.',
          'scopeId',
        );
    }
    if (input.scopeType === 'ROLE' && !/^[A-Z][A-Z0-9_]{1,63}$/.test(scopeId!))
      throw bad('Unknown role.', 'scopeId');
    if (input.scopeType === 'MODULE' && !/^[a-z][a-z0-9_.]{1,63}$/.test(scopeId!))
      throw bad('Unknown module.', 'scopeId');
    return { ...input, scopeId };
  }

  async listPolicies(owner: 'PLATFORM' | 'WORKSPACE', workspaceId?: string) {
    const rows = await this.prisma.aiFeaturePolicy.findMany({
      where:
        owner === 'PLATFORM' ? { ownerType: 'PLATFORM' } : { ownerType: 'WORKSPACE', workspaceId },
      orderBy: [{ featureRule: 'asc' }, { scopeType: 'asc' }],
    });
    const userIds = rows.filter((r) => r.scopeType === 'USER' && r.scopeId).map((r) => r.scopeId!);
    const wsIds = rows
      .filter((r) => r.scopeType === 'WORKSPACE' && r.scopeId)
      .map((r) => r.scopeId!);
    const [users, wss] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, displayName: true },
      }),
      this.prisma.workspace.findMany({
        where: { id: { in: wsIds } },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map<string, string>([
      ...users.map((u) => [u.id, u.displayName || 'Member'] as [string, string]),
      ...wss.map((w) => [w.id, w.name] as [string, string]),
    ]);
    return rows.map((r) => ({
      ...r,
      scopeLabel: r.scopeId ? names.get(r.scopeId) || r.scopeId : 'Everyone',
      describes: describeScope(r as never),
    }));
  }

  async upsertPolicy(
    input: PolicyInput,
    ctx: { owner: 'PLATFORM'; actor: PlatformActor; reason: string } | WorkspaceCtx,
  ) {
    const workspaceId = ctx.owner === 'WORKSPACE' ? ctx.workspaceId : null;
    const v = await this.validatePolicy(input, ctx.owner, workspaceId);
    const existing = await this.prisma.aiFeaturePolicy.findFirst({
      where: {
        ownerType: ctx.owner,
        workspaceId,
        featureRule: v.featureRule,
        scopeType: v.scopeType,
        scopeId: v.scopeId,
      },
    });
    const createdBy = ctx.owner === 'PLATFORM' ? ctx.actor.userId : ctx.userId;
    const row = existing
      ? await this.prisma.aiFeaturePolicy.update({
          where: { id: existing.id },
          data: { effect: v.effect, reason: v.reason || null, createdBy },
        })
      : await this.prisma.aiFeaturePolicy.create({
          data: {
            ownerType: ctx.owner,
            workspaceId,
            featureRule: v.featureRule,
            scopeType: v.scopeType,
            scopeId: v.scopeId,
            effect: v.effect,
            reason: v.reason || null,
            createdBy,
          },
        });
    this.store.invalidate();
    await this.logChange(ctx, 'ai.policy.saved', 'AI_POLICY', row.id, existing, row);
    return row;
  }

  async deletePolicy(
    id: string,
    ctx: { owner: 'PLATFORM'; actor: PlatformActor; reason: string } | WorkspaceCtx,
  ) {
    const row = await this.prisma.aiFeaturePolicy.findFirst({
      where: {
        id,
        ownerType: ctx.owner,
        ...(ctx.owner === 'WORKSPACE' ? { workspaceId: ctx.workspaceId } : {}),
      },
    });
    if (!row)
      throw new NotFoundException({ code: 'AI_POLICY_NOT_FOUND', message: 'Rule not found.' });
    await this.prisma.aiFeaturePolicy.delete({ where: { id } });
    this.store.invalidate();
    await this.logChange(ctx, 'ai.policy.deleted', 'AI_POLICY', id, row, null);
    return { deleted: true };
  }

  /** What a given member would get for every feature, and which rule decided: for "why can't they use X?". */
  async explain(workspaceId: string, userId: string) {
    const s = await this.hooks.subject(workspaceId, userId);
    const platformRules = await this.store.platformRules();
    const wsRules = await this.store.workspaceRules(workspaceId);
    const availability = await this.engine
      .availability(
        { workspaceId, userId },
        featureCatalog().flatMap((g) => g.features.map((f) => f.key)),
      )
      .catch(() => null);
    return {
      subject: { ...s, modules: [...(s.modules as Set<string>)] },
      features: featureCatalog().map((g) => ({
        ...g,
        features: g.features.map((f) => {
          const d = decideFeature(platformRules, wsRules, s, f.key);
          return {
            ...f,
            allowedByPolicy: d.allowed,
            decidedBy: d.by,
            rule: d.rule,
            available: availability?.[f.key]?.available ?? null,
            reason: availability?.[f.key]?.reason ?? null,
          };
        }),
      })),
    };
  }

  // ==== limits ===============================================================================================

  private validateLimit(
    input: LimitInput,
    owner: 'PLATFORM' | 'WORKSPACE',
    workspaceId: string | null,
  ) {
    const name = (input.name || '').trim();
    if (!name || name.length > 80)
      throw bad('Give the limit a name (up to 80 characters).', 'name');
    if (input.featureRule && !POLICY_RULE_PATTERN.test(input.featureRule))
      throw bad('Unknown feature.', 'featureRule');
    if (!LIMIT_SCOPES.includes(input.scopeType)) throw bad('Unknown scope.', 'scopeType');
    if (owner === 'WORKSPACE' && !WORKSPACE_POLICY_SCOPES.includes(input.scopeType))
      throw bad('A workspace can limit itself, a role or a member.', 'scopeType');
    if (!LIMIT_METRICS.includes(input.metric)) throw bad('Unknown measure.', 'metric');
    if (!LIMIT_PERIODS.includes(input.period))
      throw bad('Choose a day, week, month or year.', 'period');
    const anchor = input.resetAnchorDay ?? null;
    if (anchor !== null) {
      if (input.period !== 'MONTH')
        throw bad('A reset day only applies to monthly limits.', 'resetAnchorDay');
      if (!Number.isInteger(anchor) || anchor < 1 || anchor > 28)
        throw bad('Reset day is 1–28.', 'resetAnchorDay');
    }
    const v = Number(input.limitValue);
    if (!Number.isFinite(v) || v < 0 || v > 1e9)
      throw bad('Enter a limit of zero or more.', 'limitValue');
    if (
      input.alertAtPct !== undefined &&
      input.alertAtPct !== null &&
      (!Number.isInteger(input.alertAtPct) || input.alertAtPct < 1 || input.alertAtPct > 100)
    )
      throw bad('Alert percentage is 1–100.', 'alertAtPct');
    let scopeId = input.scopeType === 'GLOBAL' ? null : (input.scopeId || '').trim() || null;
    if (owner === 'WORKSPACE' && input.scopeType === 'WORKSPACE') scopeId = workspaceId;
    if (input.scopeType !== 'GLOBAL' && !scopeId)
      throw bad('Choose who this limit applies to.', 'scopeId');
    if (
      input.metric === 'AUDIO_MINUTES' &&
      input.featureRule &&
      input.featureRule !== '*' &&
      (AI_FEATURE_SETS[input.featureRule]?.kind ?? featureKind(`${input.featureRule}.x_voice`)) !==
        'TRANSCRIPTION'
    )
      throw bad('Audio minutes only count speech-to-text use.', 'metric');
    return {
      name,
      featureRule: input.featureRule && input.featureRule !== '*' ? input.featureRule : null,
      scopeType: input.scopeType,
      scopeId,
      metric: input.metric,
      period: input.period,
      perMember: countsPerMember({
        scopeType: input.scopeType,
        perMember: Boolean(input.perMember),
      }),
      resetAnchorDay: anchor,
      limitValue: new Prisma.Decimal(v.toFixed(6)),
      enforcement: input.enforcement === 'SOFT' ? 'SOFT' : 'HARD',
      alertAtPct: input.alertAtPct ?? null,
      isActive: input.isActive ?? true,
    };
  }

  async listLimits(owner: 'PLATFORM' | 'WORKSPACE', workspaceId?: string) {
    const rows = await this.prisma.aiLimitPolicy.findMany({
      where:
        owner === 'PLATFORM' ? { ownerType: 'PLATFORM' } : { ownerType: 'WORKSPACE', workspaceId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ ...toLimit(r), createdAt: r.createdAt, updatedAt: r.updatedAt }));
  }

  async saveLimit(
    id: string | null,
    input: LimitInput,
    ctx: { owner: 'PLATFORM'; actor: PlatformActor; reason: string } | WorkspaceCtx,
  ) {
    const workspaceId = ctx.owner === 'WORKSPACE' ? ctx.workspaceId : null;
    const data = this.validateLimit(input, ctx.owner, workspaceId);
    const createdBy = ctx.owner === 'PLATFORM' ? ctx.actor.userId : ctx.userId;
    let before = null;
    if (id) {
      before = await this.prisma.aiLimitPolicy.findFirst({
        where: { id, ownerType: ctx.owner, ...(workspaceId ? { workspaceId } : {}) },
      });
      if (!before)
        throw new NotFoundException({ code: 'AI_LIMIT_NOT_FOUND', message: 'Limit not found.' });
    }
    const row = id
      ? await this.prisma.aiLimitPolicy.update({ where: { id }, data })
      : await this.prisma.aiLimitPolicy.create({
          data: { ...data, ownerType: ctx.owner, workspaceId, createdBy },
        });
    this.store.invalidate();
    await this.logChange(
      ctx,
      id ? 'ai.limit.updated' : 'ai.limit.created',
      'AI_LIMIT',
      row.id,
      before,
      row,
    );
    return toLimit(row);
  }

  async deleteLimit(
    id: string,
    ctx: { owner: 'PLATFORM'; actor: PlatformActor; reason: string } | WorkspaceCtx,
  ) {
    const row = await this.prisma.aiLimitPolicy.findFirst({
      where: {
        id,
        ownerType: ctx.owner,
        ...(ctx.owner === 'WORKSPACE' ? { workspaceId: ctx.workspaceId } : {}),
      },
    });
    if (!row)
      throw new NotFoundException({ code: 'AI_LIMIT_NOT_FOUND', message: 'Limit not found.' });
    await this.prisma.aiLimitPolicy.delete({ where: { id } });
    this.store.invalidate();
    await this.logChange(ctx, 'ai.limit.deleted', 'AI_LIMIT', id, row, null);
    return { deleted: true };
  }

  /** Every limit that applies to a member, with what is used and what is left this period. */
  async limitStatus(workspaceId: string, userId: string | null) {
    const s = await this.hooks.subject(
      workspaceId,
      userId || '00000000-0000-0000-0000-000000000000',
    );
    const acc = await this.prisma.aiCreditAccount.findUnique({
      where: { workspaceId },
      select: { unlimited: true },
    });
    const all = (await this.store.limits(workspaceId)).filter(
      (l) => !acc?.unlimited || (l.scopeType !== 'GLOBAL' && l.scopeType !== 'PLAN'),
    );
    const out = [];
    for (const l of all) {
      // Without a person, only limits that count the whole workspace are shown
      if (!userId && (countsPerMember(l) || l.scopeType === 'ROLE' || l.scopeType === 'USER'))
        continue;
      // Scope decides here; the feature a limit covers is shown with it
      if (!limitApplies({ ...l, featureRule: null }, s, 'any.feature')) continue;
      const used = await this.hooks.usage(this.prisma, l, workspaceId, userId || '');
      const cap = limitInUnits(l);
      const unit =
        l.metric === 'COST_USD' || l.metric === 'CHARGE_USD'
          ? 1e9
          : l.metric === 'AUDIO_MINUTES'
            ? 60
            : 1;
      out.push({
        ...l,
        owner: l.ownerType,
        used: Math.round((used / unit) * 10_000) / 10_000,
        remaining: Math.max(0, Math.round(((cap - used) / unit) * 10_000) / 10_000),
        percent: cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 100,
        resetsAt: nextReset(l.period, new Date(), l.resetAnchorDay),
      });
    }
    return out;
  }

  // ==== routes and models ====================================================================================

  async listRoutes() {
    const [rows, platform, creds, platformRules] = await Promise.all([
      this.prisma.aiFeatureRoute.findMany({ orderBy: { feature: 'asc' } }),
      this.settings.platformConfig(),
      this.settings.platformCredentialStatus(),
      this.store.platformRules(),
    ]);
    const globalDenied = new Set(
      platformRules
        .filter((r) => r.scopeType === 'GLOBAL' && r.effect === 'DENY')
        .map((r) => r.featureRule),
    );
    const metaFor = (fk: string) => {
      const kind = AI_FEATURE_SETS[fk]?.kind ?? featureKind(fk.includes('.') ? fk : `${fk}.x`);
      const requiredCapability =
        fk === 'tasks.ai_proof_summary' || fk === 'hrms.ai_expense_extract'
          ? 'VISION'
          : fk === 'assistant.ask'
            ? 'TOOLS'
            : fk === 'audio.translate'
              ? 'TRANSLATION'
              : kind === 'SPEECH'
                ? 'SPEECH'
                : kind === 'TRANSCRIPTION'
                  ? 'TRANSCRIPTION'
                  : fk === 'tasks.ai_draft' ||
                      fk === 'ideas.ai_structure' ||
                      fk === 'reports.ai_builder' ||
                      fk === 'assistant.whatsapp_intent'
                    ? 'STRUCTURED_OUTPUTS'
                    : 'TEXT';
      const privacyRestriction =
        kind === 'TRANSCRIPTION'
          ? 'Refused when workspace voiceProcessing is DEVICE_ONLY (never falls back to cloud).'
          : requiredCapability === 'VISION'
            ? 'Advisory only; EXIF/XMP stripped; user-scoped cache; never auto-approves.'
            : fk.startsWith('hrms.')
              ? 'Advisory draft only; mandatory human review required.'
              : requiredCapability === 'TOOLS'
                ? 'Read-only server tools executed strictly under caller RBAC permissions.'
                : 'Workspace-isolated prompt and cache; no raw PII stored in ledger.';
      const disabledBySwitch =
        !platform.enabled ||
        platform.disabledFeatures.some((r) => featureMatches(r, fk)) ||
        [...globalDenied].some((r) => r === '*' || featureMatches(r, fk)) ||
        (kind === 'TRANSCRIPTION' && !platform.transcriptionEnabled) ||
        (kind === 'SPEECH' && !platform.speechEnabled) ||
        (requiredCapability === 'VISION' && !platform.visionEnabled) ||
        (requiredCapability === 'TOOLS' && !platform.toolsEnabled);
      return {
        kind,
        requiredCapability,
        privacyRestriction,
        enabled: !disabledBySwitch,
      };
    };
    const features = featureCatalog().map((g) => ({
      ...g,
      ...metaFor(g.key),
      features: g.features.map((f) => ({
        ...f,
        ...metaFor(f.key),
      })),
    }));
    return {
      features,
      routes: rows.map(toRoute),
      providers: (['OPENROUTER', 'GROQ'] as const).map((p) => {
        const c = creds.find((x) => x.provider === p);
        return {
          provider: p,
          enabled: platform.providers[p].enabled,
          configured: Boolean(c?.configured && !c.disabledAt),
        };
      }),
      platformRouting: {
        routingStrategy: platform.routingStrategy,
        crossProviderFallback: platform.crossProviderFallback,
        allowWorkspaceKeys: platform.allowWorkspaceKeys,
      },
      defaults: {
        text: [platform.defaultTextModel, ...platform.textFallbackModels],
        transcription: [
          platform.defaultTranscriptionModel,
          ...platform.transcriptionFallbackModels,
        ],
        speech: platform.defaultSpeechModel ? [platform.defaultSpeechModel] : [],
        vision: platform.defaultVisionModel ? [platform.defaultVisionModel] : [],
      },
    };
  }

  async saveRoute(actor: PlatformActor, feature: string, input: RouteInput, reason: string) {
    if (!FEATURE_KEY_PATTERN.test(feature) && !/^[a-z][a-z0-9_]*$/.test(feature))
      throw bad('Unknown feature.', 'feature');
    const kind =
      AI_FEATURE_SETS[feature]?.kind ??
      featureKind(feature.includes('.') ? feature : `${feature}.x`);
    const overrides = await this.store.overrides();
    const models = [input.primaryModel, ...(input.fallbackModels || [])].filter((m): m is string =>
      Boolean(m),
    );
    const catalogRows = [];
    for (const m of models) {
      if (!MODEL_ID_PATTERN.test(m)) throw bad(`${m} is not a model id.`, 'primaryModel');
      const row = await this.catalog.get(m);
      if (!this.catalog.isUsable(row, kind))
        throw bad(
          `${m} is not an available ${
            kind === 'TEXT' ? 'text' : kind === 'SPEECH' ? 'speech synthesis' : 'speech-to-text'
          } model in the catalog.`,
          'primaryModel',
        );
      if (overrides.get(m)?.enabled === false)
        throw bad(`${m} is switched off in the model catalog.`, 'primaryModel');
      if (
        input.routingStrategy &&
        input.routingStrategy !== 'AUTO' &&
        row &&
        row.provider !== input.routingStrategy
      ) {
        throw bad(
          `${m} belongs to ${row.provider}, which conflicts with provider scope ${input.routingStrategy}.`,
          'routingStrategy',
        );
      }
      catalogRows.push(row!);
    }
    if (feature === 'assistant.ask' && catalogRows.length > 0) {
      const anyTools = catalogRows.some((r) =>
        r.provider === 'OPENROUTER'
          ? this.catalog.supports(r, 'tools')
          : Boolean(this.catalog.capabilities(r)?.tools),
      );
      if (!anyTools)
        throw bad(
          'assistant.ask requires at least one routed model verified for tool calling.',
          'primaryModel',
        );
    }
    if (feature === 'audio.translate' && catalogRows.length > 0) {
      const anyTranslate = catalogRows.some((r) =>
        Boolean(this.catalog.capabilities(r)?.translation),
      );
      if (!anyTranslate)
        throw bad(
          'audio.translate requires a speech-to-text model verified for English translation.',
          'primaryModel',
        );
    }
    if (new Set(models).size !== models.length)
      throw bad('A model is listed twice.', 'fallbackModels');
    if (models.length > 6) throw bad('Use at most five fallbacks.', 'fallbackModels');
    const providers = [...(input.providerOnly || []), ...(input.providerIgnore || [])];
    if (providers.some((p) => !SLUG.test(p)))
      throw bad('Provider names are slugs such as groq or deepinfra.', 'providerOnly');
    const ceiling = (v: number | null | undefined, field: string) => {
      if (v === null || v === undefined) return null;
      if (!Number.isFinite(v) || v < 0 || v > 10_000)
        throw bad('Enter a price per million tokens between 0 and 10,000.', field);
      return new Prisma.Decimal(v.toFixed(6));
    };
    if (
      input.maxOutputTokens !== null &&
      input.maxOutputTokens !== undefined &&
      (!Number.isInteger(input.maxOutputTokens) ||
        input.maxOutputTokens < 16 ||
        input.maxOutputTokens > 32_000)
    )
      throw bad('Output tokens: 16 to 32,000.', 'maxOutputTokens');
    const profile = ROUTING_PROFILES.includes(input.profile as never) ? input.profile! : 'BALANCED';
    const selectionStrategy =
      input.selectionStrategy === undefined
        ? undefined
        : SELECTION_STRATEGIES.includes(input.selectionStrategy as never)
          ? input.selectionStrategy
          : (() => {
              throw bad(
                'Selection strategy is PRIMARY_WITH_FALLBACK, COST_FIRST or LATENCY_FIRST.',
                'selectionStrategy',
              );
            })();
    const t = input.temperature;
    if (t !== null && t !== undefined && (!Number.isFinite(t) || t < 0 || t > 1.5))
      throw bad('Temperature is 0 to 1.5.', 'temperature');
    if (
      input.reasoningEffort !== null &&
      input.reasoningEffort !== undefined &&
      !['NONE', 'LOW', 'MEDIUM', 'HIGH'].includes(input.reasoningEffort)
    )
      throw bad('Reasoning is none, low, medium or high.', 'reasoningEffort');
    const tm = input.timeoutMs;
    if (tm !== null && tm !== undefined && (!Number.isInteger(tm) || tm < 2_000 || tm > 180_000))
      throw bad('Timeout is 2 to 180 seconds.', 'timeoutMs');
    const mr = input.maxRetries;
    if (mr !== null && mr !== undefined && (!Number.isInteger(mr) || mr < 0 || mr > 5))
      throw bad('Retries are 0 to 5.', 'maxRetries');
    const before = await this.prisma.aiFeatureRoute.findUnique({ where: { feature } });
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== null) {
      if (input.expectedUpdatedAt === 'NONE') {
        if (before) {
          throw new ConflictException({
            code: 'AI_ROUTE_CONFLICT',
            message:
              'Another administrator created a route for this feature while you were editing. Reload before saving.',
            current: toRoute(before),
          });
        }
      } else {
        const expectedMs = Date.parse(input.expectedUpdatedAt);
        if (Number.isNaN(expectedMs))
          throw bad('expectedUpdatedAt must be an ISO-8601 timestamp or "NONE".', 'expectedUpdatedAt');
        if (!before || Math.abs(before.updatedAt.getTime() - expectedMs) > 1) {
          throw new ConflictException({
            code: 'AI_ROUTE_CONFLICT',
            message:
              'Another administrator updated this feature route while you were editing. Reload and review their changes.',
            current: before ? toRoute(before) : null,
          });
        }
      }
    }
    const data = {
      primaryModel: input.primaryModel || null,
      fallbackModels: JSON.stringify(input.fallbackModels || []),
      profile,
      selectionStrategy: selectionStrategy ?? before?.selectionStrategy ?? 'PRIMARY_WITH_FALLBACK',
      maxPromptPerMillion: ceiling(input.maxPromptPerMillion, 'maxPromptPerMillion'),
      maxOutputPerMillion: ceiling(input.maxOutputPerMillion, 'maxOutputPerMillion'),
      maxOutputTokens: input.maxOutputTokens ?? null,
      providerOnly: JSON.stringify(input.providerOnly || []),
      providerIgnore: JSON.stringify(input.providerIgnore || []),
      temperature: t === null || t === undefined ? null : new Prisma.Decimal(t.toFixed(2)),
      reasoningEffort: input.reasoningEffort || null,
      timeoutMs: tm ?? null,
      maxRetries: mr ?? null,
      routingStrategy: input.routingStrategy ?? null,
      crossProviderFallback: input.crossProviderFallback ?? null,
      updatedBy: actor.userId,
    };
    const row = await this.prisma.aiFeatureRoute.upsert({
      where: { feature },
      create: { feature, ...data },
      update: data,
    });
    this.store.invalidate();
    for (const m of models) this.engine.resetCircuit({ modelId: m });
    await this.platformAudit.log(actor, {
      action: 'ai.route.saved',
      targetType: 'AI_ROUTE',
      targetId: feature,
      reason,
      previous: before ? toRoute(before) : null,
      updated: toRoute(row),
    });
    return toRoute(row);
  }

  async deleteRoute(actor: PlatformActor, feature: string, reason: string) {
    const before = await this.prisma.aiFeatureRoute.findUnique({ where: { feature } });
    if (!before)
      throw new NotFoundException({
        code: 'AI_ROUTE_NOT_FOUND',
        message: 'This feature uses the defaults already.',
      });
    await this.prisma.aiFeatureRoute.delete({ where: { feature } });
    this.store.invalidate();
    await this.platformAudit.log(actor, {
      action: 'ai.route.deleted',
      targetType: 'AI_ROUTE',
      targetId: feature,
      reason,
      previous: toRoute(before),
    });
    return { deleted: true };
  }

  /** The synced catalog with administrator switches, tiers and 30-day use per model. */
  async models(q: {
    kind?: 'TEXT' | 'TRANSCRIPTION' | 'SPEECH' | 'MODERATION';
    provider?: 'OPENROUTER' | 'GROQ';
    availability?: 'AVAILABLE' | 'UNAVAILABLE' | 'ALL';
    capability?:
      | 'text'
      | 'reasoning'
      | 'vision'
      | 'transcription'
      | 'translation'
      | 'speech'
      | 'structured_outputs'
      | 'tools';
    search?: string;
    includeUnavailable?: boolean;
    onlyEnabled?: boolean;
  }) {
    const showAll =
      q.includeUnavailable === true ||
      q.availability === 'ALL' ||
      q.availability === 'UNAVAILABLE';
    let list = await this.catalog.list({
      kind: q.kind,
      provider: q.provider,
      search: q.search,
      availableOnly: !showAll,
    });
    if (q.availability === 'UNAVAILABLE') list = list.filter((m) => !m.isAvailable);
    if (q.availability === 'AVAILABLE') list = list.filter((m) => m.isAvailable);
    if (q.capability) {
      list = list.filter((m) => {
        const params = m.supportedParameters || [];
        const c = m.capabilities;
        switch (q.capability) {
          case 'text':
            return m.kind === 'TEXT';
          case 'reasoning':
            return (
              (c.reasoningEfforts?.length ?? 0) > 0 ||
              params.includes('reasoning') ||
              params.includes('include_reasoning')
            );
          case 'vision':
            return m.provider === 'OPENROUTER'
              ? m.inputModalities.includes('image')
              : Boolean(c.vision);
          case 'transcription':
            return m.kind === 'TRANSCRIPTION';
          case 'translation':
            return Boolean(c.translation);
          case 'speech':
            return m.kind === 'SPEECH';
          case 'structured_outputs':
            return m.provider === 'OPENROUTER'
              ? m.supportsStructuredOutput || m.supportsResponseFormat
              : Boolean(c.structuredOutputs || c.jsonObject);
          case 'tools':
            return m.provider === 'OPENROUTER' ? params.includes('tools') : Boolean(c.tools);
          default:
            return true;
        }
      });
    }
    const overrides = await this.store.overrides();
    const since = new Date(Date.now() - 30 * 86_400_000);
    const usage = await this.prisma.$queryRaw<
      Array<{
        model: string;
        n: number;
        cost: string;
        ok: number;
        done: number;
        p95: number | null;
      }>
    >`
      SELECT model, COUNT(*)::int AS n, COALESCE(SUM(cost_nanos),0)::text AS cost,
             COUNT(*) FILTER (WHERE status = 'SUCCESS')::int AS ok,
             COUNT(*) FILTER (WHERE status IN ('SUCCESS','FAILED'))::int AS done,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE status IN ('SUCCESS','FAILED'))::float8 AS p95
      FROM ai_requests WHERE created_at >= ${since} AND model IS NOT NULL GROUP BY model`;
    const used = new Map(usage.map((u) => [u.model, u]));
    const platform = await this.settings.platformConfig();
    const routes = await this.store.routes();
    const roles = (id: string) => {
      const r: string[] = [];
      if (
        id === platform.defaultTextModel ||
        id === platform.defaultTranscriptionModel ||
        id === platform.defaultSpeechModel ||
        id === platform.defaultVisionModel
      )
        r.push('Default');
      if (
        platform.textFallbackModels.includes(id) ||
        platform.transcriptionFallbackModels.includes(id)
      )
        r.push('Fallback');
      for (const x of routes.values()) {
        if (x.primaryModel === id) r.push(`${x.feature} primary`);
        else if (x.fallbackModels.includes(id)) r.push(`${x.feature} fallback`);
      }
      return r;
    };
    return list
      .map((m) => {
        const o = overrides.get(m.id);
        const u = used.get(m.id);
        const allowPool =
          m.kind === 'TEXT'
            ? platform.allowedTextModels
            : m.kind === 'TRANSCRIPTION'
              ? platform.allowedTranscriptionModels
              : null;
        return {
          ...m,
          enabled: o?.enabled ?? true,
          label: o?.label ?? null,
          tier: o?.tier ?? null,
          notes: o?.notes ?? null,
          usedAs: roles(m.id),
          allowListed: allowPool === null ? true : allowPool.length === 0 || allowPool.includes(m.id),
          usage30d: u
            ? {
                requests: u.n,
                costUsd: nanosToUsdNumber(BigInt(u.cost)),
                successRate: u.done ? Math.round((u.ok / u.done) * 1000) / 10 : null,
                p95LatencyMs: u.p95 === null ? null : Math.round(u.p95),
              }
            : null,
        };
      })
      .filter((m) => !q.onlyEnabled || m.enabled);
  }

  async updateModel(
    actor: PlatformActor,
    modelId: string,
    input: {
      enabled?: boolean;
      label?: string | null;
      tier?: string | null;
      notes?: string | null;
      allowListed?: boolean;
    },
    reason: string,
  ) {
    const row = await this.catalog.get(modelId);
    if (!row)
      throw new NotFoundException({
        code: 'AI_MODEL_NOT_FOUND',
        message: 'That model is not in the synced catalog.',
      });
    if (input.tier && !ROUTING_PROFILES.includes(input.tier as never))
      throw bad('Tier is economy, balanced or quality.', 'tier');
    const affectedRoutes: string[] = [];
    if (input.enabled === false) {
      const platform = await this.settings.platformConfig();
      if (
        modelId === platform.defaultTextModel ||
        modelId === platform.defaultTranscriptionModel ||
        modelId === platform.defaultSpeechModel
      )
        throw bad('This is a default model. Choose another default under Models first.', 'enabled');
      const routes = await this.store.routes();
      for (const x of routes.values()) {
        if (x.primaryModel === modelId) affectedRoutes.push(`${x.feature} (primary)`);
        else if (x.fallbackModels.includes(modelId)) affectedRoutes.push(`${x.feature} (fallback)`);
      }
    }
    const before = await this.prisma.aiModelOverride.findUnique({ where: { modelId } });
    const data = {
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.label !== undefined ? { label: input.label?.slice(0, 80) || null } : {}),
      ...(input.tier !== undefined ? { tier: input.tier || null } : {}),
      ...(input.notes !== undefined ? { notes: input.notes?.slice(0, 500) || null } : {}),
      updatedBy: actor.userId,
    };
    const saved = await this.prisma.aiModelOverride.upsert({
      where: { modelId },
      create: { modelId, ...data },
      update: data,
    });
    if (input.allowListed !== undefined && (row.kind === 'TEXT' || row.kind === 'TRANSCRIPTION')) {
      // "Added" models: the platform allow-list of the engine. An empty list means every available model.
      const cfg = await this.settings.platformConfig();
      const field = row.kind === 'TEXT' ? 'allowedTextModels' : 'allowedTranscriptionModels';
      const current = new Set(cfg[field]);
      if (input.allowListed) current.add(modelId);
      else current.delete(modelId);
      await this.settings.savePlatformConfig({ ...cfg, [field]: [...current] }, actor.userId);
    }
    this.store.invalidate();
    if (input.enabled === true) this.engine.resetCircuit({ modelId });
    await this.platformAudit.log(actor, {
      action: 'ai.model.updated',
      targetType: 'AI_MODEL',
      targetId: modelId,
      reason,
      previous: before,
      updated: { ...saved, allowListed: input.allowListed, affectedRoutes },
    });
    return {
      ...saved,
      affectedRoutes,
      warning: affectedRoutes.length
        ? `This model is referenced by active feature route(s): ${affectedRoutes.join(', ')}. Those routes will skip it and use fallbacks.`
        : null,
    };
  }

  /** Default and fallback models for text and speech-to-text, through the engine's own validated settings. */
  async setDefaults(
    actor: PlatformActor,
    input: {
      defaultTextModel?: string;
      textFallbackModels?: string[];
      defaultTranscriptionModel?: string;
      transcriptionFallbackModels?: string[];
    },
    reason: string,
  ) {
    const cfg = await this.settings.platformConfig();
    const check = async (id: string | undefined, kind: 'TEXT' | 'TRANSCRIPTION') => {
      if (!id) return;
      if (!this.catalog.isUsable(await this.catalog.get(id), kind))
        throw bad(
          `${id} is not an available ${kind === 'TEXT' ? 'text' : 'speech-to-text'} model.`,
        );
      if ((await this.store.overrides()).get(id)?.enabled === false)
        throw bad(`${id} is switched off.`);
    };
    await check(input.defaultTextModel, 'TEXT');
    for (const m of input.textFallbackModels || []) await check(m, 'TEXT');
    await check(input.defaultTranscriptionModel, 'TRANSCRIPTION');
    for (const m of input.transcriptionFallbackModels || []) await check(m, 'TRANSCRIPTION');
    const next = {
      ...cfg,
      ...(input.defaultTextModel ? { defaultTextModel: input.defaultTextModel } : {}),
      ...(input.textFallbackModels
        ? { textFallbackModels: input.textFallbackModels.slice(0, 5) }
        : {}),
      ...(input.defaultTranscriptionModel
        ? { defaultTranscriptionModel: input.defaultTranscriptionModel }
        : {}),
      ...(input.transcriptionFallbackModels
        ? { transcriptionFallbackModels: input.transcriptionFallbackModels.slice(0, 5) }
        : {}),
    };
    await this.settings.savePlatformConfig(next, actor.userId);
    await this.platformAudit.log(actor, {
      action: 'ai.models.defaults',
      targetType: 'AI_SETTINGS',
      targetId: 'platform',
      reason,
      previous: { text: cfg.defaultTextModel, stt: cfg.defaultTranscriptionModel },
      updated: input,
    });
    return next;
  }

  // ==== voice ================================================================================================

  /** Voice settings for the Super Admin: switches, routing, limits, languages and what is kept. */
  async voiceSettings() {
    const cfg = await this.settings.platformConfig();
    const control = await this.store.config();
    const chain = [cfg.defaultTranscriptionModel, ...cfg.transcriptionFallbackModels];
    const models = await Promise.all(
      chain.map(async (id) => {
        const row = await this.catalog.get(id);
        return {
          id,
          available: this.catalog.isUsable(row, 'TRANSCRIPTION'),
          free: isFreeModel({ id, row: row || null }),
        };
      }),
    );
    return {
      aiEnabled: cfg.enabled,
      transcriptionEnabled: cfg.transcriptionEnabled,
      deviceDictationEnabled: cfg.deviceDictationEnabled,
      transcriptionPaidFallback: cfg.transcriptionPaidFallback,
      models,
      maxAudioSeconds: cfg.maxAudioSeconds,
      maxAudioBytes: cfg.maxAudioBytes,
      maxConcurrentTranscriptions: cfg.maxConcurrentTranscriptions,
      transcriptionQueueLimit: cfg.transcriptionQueueLimit,
      voiceLanguages: cfg.voiceLanguages,
      allLanguages: VOICE_LANGUAGES,
      localEngine: {
        status: 'NOT_INSTALLED' as const,
        note: 'whisper.cpp is proposed, not installed.',
      },
      retention: {
        recordings: 'Never stored: audio is held in memory only while it is transcribed.',
        transcriptPreviews: control.privacy.storePreviews
          ? `Stored redacted for ${control.privacy.previewRetentionDays} day(s)`
          : 'Not stored',
        transcriptCacheSeconds: cfg.cacheTtlSeconds,
      },
    };
  }

  async setVoiceSettings(
    actor: PlatformActor,
    input: {
      transcriptionEnabled?: boolean;
      deviceDictationEnabled?: boolean;
      transcriptionPaidFallback?: boolean;
      maxAudioSeconds?: number;
      maxConcurrentTranscriptions?: number;
      transcriptionQueueLimit?: number;
      voiceLanguages?: string[];
    },
    reason: string,
  ) {
    const cfg = await this.settings.platformConfig();
    const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    const next = normalizePlatformConfig({ ...cfg, ...patch });
    await this.settings.savePlatformConfig(next, actor.userId);
    await this.platformAudit.log(actor, {
      action: 'ai.voice.settings',
      targetType: 'AI_SETTINGS',
      targetId: 'platform',
      reason,
      previous: Object.fromEntries(
        Object.keys(patch).map((k) => [k, (cfg as unknown as Record<string, unknown>)[k]]),
      ),
      updated: patch,
    });
    return this.voiceSettings();
  }

  // ==== plans, credits and add-ons ===========================================================================

  async planAllowances() {
    const [plans, allowances] = await Promise.all([
      this.prisma.subscriptionPlan.findMany({
        where: { status: { not: 'ARCHIVED' } },
        select: { code: true, name: true, status: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.aiPlanAllowance.findMany(),
    ]);
    const byCode = new Map(allowances.map((a) => [a.planCode, a]));
    const platform = await this.settings.platformConfig();
    return plans.map((p) => {
      const a = byCode.get(p.code);
      return {
        planCode: p.code,
        planName: p.name,
        planStatus: p.status,
        aiIncluded:
          platform.allowedPlanCodes.length === 0 || platform.allowedPlanCodes.includes(p.code),
        monthlyIncludedUsd: nanosToUsdNumber(a?.monthlyIncludedNanos ?? 0n),
        trialUsd: nanosToUsdNumber(a?.trialNanos ?? 0n),
        trialDays: a?.trialDays ?? 14,
        enforceCredits: a?.enforceCredits ?? false,
      };
    });
  }

  async savePlanAllowance(
    actor: PlatformActor,
    planCode: string,
    input: {
      monthlyIncludedUsd: number;
      trialUsd: number;
      trialDays: number;
      enforceCredits: boolean;
      aiIncluded?: boolean;
    },
    reason: string,
  ) {
    if (!(await this.prisma.subscriptionPlan.findUnique({ where: { code: planCode } })))
      throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan not found.' });
    for (const [k, v] of [
      ['monthlyIncludedUsd', input.monthlyIncludedUsd],
      ['trialUsd', input.trialUsd],
    ] as const)
      if (!Number.isFinite(v) || v < 0 || v > 100_000)
        throw bad('Enter an amount between 0 and 100,000 USD.', k);
    if (!Number.isInteger(input.trialDays) || input.trialDays < 1 || input.trialDays > 365)
      throw bad('Trial length is 1–365 days.', 'trialDays');
    const data = {
      monthlyIncludedNanos: usdToNanosExact(input.monthlyIncludedUsd),
      trialNanos: usdToNanosExact(input.trialUsd),
      trialDays: input.trialDays,
      enforceCredits: input.enforceCredits,
      updatedBy: actor.userId,
    };
    const before = await this.prisma.aiPlanAllowance.findUnique({ where: { planCode } });
    await this.prisma.aiPlanAllowance.upsert({
      where: { planCode },
      create: { planCode, ...data },
      update: data,
    });
    if (input.aiIncluded !== undefined) {
      const cfg = await this.settings.platformConfig();
      const all = (await this.prisma.subscriptionPlan.findMany({ select: { code: true } })).map(
        (p) => p.code,
      );
      let allowed = cfg.allowedPlanCodes.length ? new Set(cfg.allowedPlanCodes) : new Set(all);
      if (input.aiIncluded) allowed.add(planCode);
      else allowed.delete(planCode);
      if (all.every((c) => allowed.has(c))) allowed = new Set(); // every plan: store as "no restriction"
      await this.settings.savePlatformConfig(
        { ...cfg, allowedPlanCodes: [...allowed] },
        actor.userId,
      );
    }
    await this.platformAudit.log(actor, {
      action: 'ai.plan_allowance.saved',
      targetType: 'AI_PLAN_ALLOWANCE',
      targetId: planCode,
      reason,
      previous: before
        ? {
            ...before,
            monthlyIncludedNanos: String(before.monthlyIncludedNanos),
            trialNanos: String(before.trialNanos),
          }
        : null,
      updated: input,
    });
    return (await this.planAllowances()).find((p) => p.planCode === planCode);
  }

  async addonPlans(includeAll = true) {
    const rows = await this.prisma.aiAddonPlan.findMany({
      where: includeAll ? {} : { status: 'PUBLISHED' },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r) => ({
      ...r,
      creditsUsd: nanosToUsdNumber(r.creditsNanos),
      creditsNanos: undefined,
      price: r.priceMinor / 100,
    }));
  }

  async saveAddonPlan(
    actor: PlatformActor,
    id: string | null,
    input: {
      code: string;
      name: string;
      description?: string | null;
      creditsUsd: number;
      price: number;
      currency?: string;
      markupBps?: number;
      status?: string;
      sortOrder?: number;
    },
    reason: string,
  ) {
    if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(input.code))
      throw bad('Code: lower-case letters, digits, - and _.', 'code');
    if (!input.name?.trim()) throw bad('Name the add-on.', 'name');
    if (!Number.isFinite(input.creditsUsd) || input.creditsUsd <= 0 || input.creditsUsd > 100_000)
      throw bad('Credits: more than 0 and at most 100,000 USD.', 'creditsUsd');
    if (!Number.isFinite(input.price) || input.price < 0 || input.price > 10_000_000)
      throw bad('Enter a price.', 'price');
    if (input.status && !['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(input.status))
      throw bad('Unknown status.', 'status');
    const data = {
      code: input.code,
      name: input.name.trim().slice(0, 80),
      description: input.description?.slice(0, 400) || null,
      creditsNanos: usdToNanosExact(input.creditsUsd),
      priceMinor: Math.round(input.price * 100),
      currency: (input.currency || 'INR').toUpperCase().slice(0, 3),
      markupBps: Math.max(0, Math.min(100_000, Math.round(input.markupBps || 0))),
      status: input.status || 'DRAFT',
      sortOrder: input.sortOrder ?? 0,
    };
    try {
      const row = id
        ? await this.prisma.aiAddonPlan.update({ where: { id }, data })
        : await this.prisma.aiAddonPlan.create({ data });
      await this.platformAudit.log(actor, {
        action: id ? 'ai.addon.updated' : 'ai.addon.created',
        targetType: 'AI_ADDON',
        targetId: row.id,
        reason,
        updated: input,
      });
      return {
        ...row,
        creditsNanos: undefined,
        creditsUsd: nanosToUsdNumber(row.creditsNanos),
        price: row.priceMinor / 100,
      };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        throw bad('That code is already used.', 'code');
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025')
        throw new NotFoundException({ code: 'AI_ADDON_NOT_FOUND', message: 'Add-on not found.' });
      throw err;
    }
  }

  async addonOrders(q: { status?: string; workspaceId?: string }) {
    const rows = await this.prisma.aiAddonOrder.findMany({
      where: {
        ...(q.status ? { status: q.status } : {}),
        ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      },
      include: { workspace: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.requestedBy) } },
      select: { id: true, displayName: true },
    });
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    return rows.map((r) => ({
      ...r,
      workspaceName: r.workspace.name,
      workspace: undefined,
      requestedByName: names.get(r.requestedBy) || null,
      creditsUsd: nanosToUsdNumber(r.creditsNanos),
      creditsNanos: undefined,
      price: r.priceMinor / 100,
    }));
  }

  async decideOrder(
    actor: PlatformActor,
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    reason: string,
  ) {
    const order = await this.credits.decideAddon(id, decision, actor.userId as string, reason);
    await this.platformAudit.log(actor, {
      action: `ai.addon_order.${decision.toLowerCase()}`,
      targetType: 'AI_ADDON_ORDER',
      targetId: id,
      workspaceId: order?.workspaceId,
      reason,
    });
    return (
      order && {
        ...order,
        creditsNanos: undefined,
        creditsUsd: nanosToUsdNumber(order.creditsNanos),
      }
    );
  }

  async adjustCredits(
    actor: PlatformActor,
    workspaceId: string,
    amountUsd: number,
    idempotencyKey: string,
    reason: string,
  ) {
    const r = await this.credits.adjust(
      workspaceId,
      amountUsd,
      reason,
      actor.userId as string,
      idempotencyKey,
    );
    if (!r.duplicate)
      await this.platformAudit.log(actor, {
        action: 'ai.credits.adjusted',
        targetType: 'AI_CREDITS',
        targetId: workspaceId,
        workspaceId,
        reason,
        updated: { amountUsd },
      });
    return r;
  }

  async setAccount(
    actor: PlatformActor,
    workspaceId: string,
    input: Parameters<AiCreditsService['setAccountOptions']>[1],
    reason: string,
  ) {
    const r = await this.credits.setAccountOptions(workspaceId, input);
    await this.platformAudit.log(actor, {
      action: 'ai.credits.account',
      targetType: 'AI_CREDITS',
      targetId: workspaceId,
      workspaceId,
      reason,
      updated: input,
    });
    return r;
  }

  // ==== workspace side =======================================================================================

  async isMember(workspaceId: string, userId: string) {
    return Boolean(
      await this.prisma.workspaceMembership.findFirst({
        where: { workspaceId, userId },
        select: { id: true },
      }),
    );
  }

  async assertWorkspace(
    userId: string,
    workspaceId: string,
    permission: 'ai.read' | 'ai.manage' | 'workspace.read',
  ) {
    await this.authz.assertPermission(userId, permission, { workspaceId });
  }

  /** The workspace's AI control page: features with the platform's decision, own rules, limits, credits, alerts. */
  async workspaceControl(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId });
    const [canManage, canRead] = await Promise.all([
      this.authz.can(userId, 'ai.manage', { workspaceId }),
      this.authz.can(userId, 'ai.read', { workspaceId }),
    ]);
    if (!canManage && !canRead)
      throw new ForbiddenException({
        code: 'AI_FORBIDDEN',
        message: 'Your role cannot view AI administration.',
      });
    const ent = await this.hooks.subject(workspaceId, userId);
    const platformRules = await this.store.platformRules();
    const wsRules = await this.store.workspaceRules(workspaceId);
    const platform = await this.settings.platformConfig();
    const planAllowed =
      platform.allowedPlanCodes.length === 0 ||
      (ent.planCode ? platform.allowedPlanCodes.includes(ent.planCode) : false);
    // Platform decision for the workspace as a whole (roles/users of the platform are shown per member in explain)
    const wsSubject = { ...ent, roleKey: null, userId: '__workspace__' };
    const roles = await this.prisma.role.findMany({
      where: { scope: 'WORKSPACE', OR: [{ workspaceId: null }, { workspaceId }] },
      select: { key: true, name: true },
      orderBy: { name: 'asc' },
    });
    const members = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, status: 'ACTIVE' },
      select: {
        userId: true,
        role: { select: { key: true, name: true } },
        user: { select: { displayName: true } },
      },
      take: 500,
    });
    return {
      canManage,
      platformEnabled: platform.enabled,
      planCode: ent.planCode,
      planAllowed,
      features: featureCatalog()
        .filter((g) => !g.crossGroup)
        .map((g) => ({
          ...g,
          features: g.features.map((f) => {
            const p = decideFeature(platformRules, [], wsSubject, f.key);
            const platformOff = platform.disabledFeatures.some((r) => featureMatches(r, f.key));
            return {
              ...f,
              platformAllowed: p.allowed && !platformOff && platform.enabled && planAllowed,
              platformReason: !platform.enabled
                ? 'AI is switched off on the platform.'
                : !planAllowed
                  ? 'Not included in your plan.'
                  : platformOff || !p.allowed
                    ? `Not available for ${p.rule ? describeScope(p.rule) : 'this workspace'}.`
                    : null,
              workspaceRules: wsRules.filter(
                (r) =>
                  r.featureRule === '*' ||
                  f.key === r.featureRule ||
                  f.key.startsWith(`${r.featureRule}.`),
              ),
            };
          }),
        })),
      rules: await this.listPolicies('WORKSPACE', workspaceId),
      limits: await this.listLimits('WORKSPACE', workspaceId),
      platformLimits: (await this.store.limits(workspaceId))
        .filter(
          (l) =>
            l.ownerType === 'PLATFORM' &&
            limitApplies({ ...l, featureRule: null }, { ...ent, roleKey: null, userId: '' }, 'x.y'),
        )
        .map((l) => ({ ...l })),
      credits: await this.credits.summary(workspaceId),
      alerts: await this.alerts.list({ workspaceId, onlyWorkspace: true, limit: 20 }),
      roles,
      members: members.map((m) => ({
        userId: m.userId,
        name: m.user.displayName || 'Member',
        roleKey: m.role?.key,
        roleName: m.role?.name,
      })),
    };
  }

  // ==== helpers ==============================================================================================

  private async logChange(
    ctx: { owner: 'PLATFORM'; actor: PlatformActor; reason: string } | WorkspaceCtx,
    action: string,
    targetType: string,
    targetId: string,
    previous: unknown,
    updated: unknown,
  ) {
    const plain = (v: unknown) =>
      v === null || v === undefined
        ? null
        : JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x)));
    if (ctx.owner === 'PLATFORM') {
      await this.platformAudit.log(ctx.actor, {
        action,
        targetType,
        targetId,
        reason: ctx.reason,
        previous: plain(previous),
        updated: plain(updated),
      });
    } else {
      if (ctx.actor)
        await this.platformAudit.log(ctx.actor, {
          action: `${action}.workspace`,
          targetType,
          targetId,
          workspaceId: ctx.workspaceId,
          reason: ctx.reason || 'Workspace AI configuration',
          previous: plain(previous),
          updated: plain(updated),
        });
      await this.audit.logEvent({
        userId: ctx.userId,
        workspaceId: ctx.workspaceId,
        action: action.toUpperCase().replace(/\./g, '_'),
        resourceType: targetType,
        resourceId: targetId,
        previousValues: plain(previous),
        newValues: plain(updated),
      });
    }
  }
}
