import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { AiControlHooks, AiReserveHookInput, AiRouteHint } from '../core/ai-hooks';
import { AiErrorCode, AiException } from '../core/ai-errors';
import { AiModelKind, featureMatches, NANOS_PER_USD } from '../core/ai.constants';
import { AiCatalogService } from '../services/ai-catalog.service';
import { AiSettingsService } from '../services/ai-settings.service';
import { AiAlertsService } from './ai-alerts.service';
import { AiControlStore } from './ai-control-store.service';
import { AiCreditsService } from './ai-credits.service';
import {
  countsPerMember,
  decideFeature,
  describeScope,
  formatLimit,
  LimitRule,
  limitApplies,
  limitInUnits,
  nextReset,
  PERIOD_WORD,
  periodKey,
  periodStart,
  PolicySubject,
  redact,
  withinCeiling,
} from './control.core';

type Tx = Prisma.TransactionClient;

/**
 * The control center's side of the engine: feature policies, per-feature routes, switched-off models, quotas,
 * credits, alerts and redacted previews. Registered as AI_CONTROL_HOOKS.
 */
/** Provider-side failures that count towards an outage alert (not input errors or refusals). */
const OUTAGE_CODES = new Set([
  'AI_PROVIDER_UNAVAILABLE',
  'AI_PROVIDER_RATE_LIMITED',
  'AI_PROVIDER_REJECTED',
  'AI_MODEL_UNAVAILABLE',
  'AI_TIMEOUT',
  'AI_NETWORK',
]);

@Injectable()
export class AiControlHooksService implements AiControlHooks {
  private readonly logger = new Logger(AiControlHooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AiControlStore,
    private readonly entitlements: EntitlementsService,
    private readonly credits: AiCreditsService,
    private readonly alerts: AiAlertsService,
    private readonly catalog: AiCatalogService,
    private readonly settings: AiSettingsService,
  ) {}

  /** Plan, modules and role of a member, as policies and limits see them. */
  async subject(workspaceId: string, userId: string): Promise<PolicySubject> {
    const [ent, membership, ws] = await Promise.all([
      this.entitlements.forWorkspace(workspaceId).catch(() => null),
      this.prisma.workspaceMembership.findFirst({
        where: { workspaceId, userId, status: 'ACTIVE' },
        select: { role: { select: { key: true } } },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
    ]);
    return {
      workspaceId,
      userId,
      planCode: ent?.planCode ?? null,
      modules: ent?.modules ?? new Set<string>(),
      roleKey: membership?.role?.key ?? (ws?.ownerId === userId ? 'OWNER' : null),
    };
  }

  async checkFeature(
    actor: { userId: string; workspaceId: string },
    feature: string,
  ): Promise<[AiErrorCode, string] | null> {
    const [platformRules, workspaceRules] = await Promise.all([
      this.store.platformRules(),
      this.store.workspaceRules(actor.workspaceId),
    ]);
    if (!platformRules.length && !workspaceRules.length) return null;
    const s = await this.subject(actor.workspaceId, actor.userId);
    const d = decideFeature(platformRules, workspaceRules, s, feature);
    if (d.allowed) return null;
    const who = d.rule ? describeScope(d.rule) : 'this workspace';
    return d.by === 'PLATFORM'
      ? ['AI_DISABLED', `This AI feature is not available for ${who} on this platform.`]
      : [
          'AI_DISABLED',
          `This AI feature is switched off for ${who} by your workspace administrator.`,
        ];
  }

  async route(feature: string, kind: AiModelKind): Promise<AiRouteHint | null> {
    const routes = await this.store.routes();
    // A route for the feature, else for its group (`ideas` covers `ideas.ai_voice`)
    const r =
      routes.get(feature) ||
      [...routes.values()]
        .filter((x) => featureMatches(x.feature, feature))
        .sort((a, b) => b.feature.length - a.feature.length)[0];
    if (!r) return null;
    let profileModels: string[] = [];
    if (!r.primaryModel && r.profile !== 'BALANCED') {
      const overrides = await this.store.overrides();
      const rows = (await this.catalog.all()).filter(
        (m) =>
          this.catalog.isUsable(m, kind) &&
          overrides.get(m.id)?.enabled !== false &&
          // Price-ranked profiles never pick a model whose price is unknown
          !this.catalog.isPriceUnknown(m) &&
          withinCeiling(r, Number(m.promptPrice) || 0, Number(m.completionPrice) || 0),
      );
      const tiered = rows.filter((m) => overrides.get(m.id)?.tier === r.profile);
      const pool = tiered.length ? tiered : r.profile === 'ECONOMY' ? rows : [];
      profileModels = pool
        .sort(
          (a, b) =>
            (Number(a.promptPrice) || 0) +
            (Number(a.completionPrice) || 0) -
            ((Number(b.promptPrice) || 0) + (Number(b.completionPrice) || 0)),
        )
        .slice(0, 3)
        .map((m) => m.id);
    }
    const latencyByModel =
      r.selectionStrategy === 'LATENCY_FIRST'
        ? await this.store.recentModelLatency()
        : undefined;
    return {
      primaryModel: r.primaryModel,
      fallbackModels: r.fallbackModels,
      profileModels,
      maxOutputTokens: r.maxOutputTokens,
      maxPromptPerMillion: r.maxPromptPerMillion,
      maxOutputPerMillion: r.maxOutputPerMillion,
      sort: r.profile === 'ECONOMY' ? 'price' : r.profile === 'QUALITY' ? 'throughput' : null,
      providerOnly: r.providerOnly,
      providerIgnore: r.providerIgnore,
      temperature: r.temperature,
      reasoningEffort: r.reasoningEffort,
      timeoutMs: r.timeoutMs,
      maxRetries: r.maxRetries,
      routingStrategy: r.routingStrategy,
      selectionStrategy: r.selectionStrategy,
      latencyByModel,
      crossProviderFallback: r.crossProviderFallback,
    };
  }

  async disabledModels(): Promise<Set<string>> {
    const overrides = await this.store.overrides();
    return new Set([...overrides.values()].filter((o) => !o.enabled).map((o) => o.modelId));
  }

  /** Quotas and credits, under the workspace budget lock the ledger already holds. */
  async reserveChecks(tx: Tx, input: AiReserveHookInput): Promise<void> {
    if (!input.workspaceId || !input.userId) return;
    // An unlimited workspace skips platform-wide and plan quotas and credit checks; limits set for this
    // workspace, its roles or its members (custom exceptions) still apply
    const account = await tx.aiCreditAccount.findUnique({
      where: { workspaceId: input.workspaceId },
      select: { unlimited: true },
    });
    const unlimited = Boolean(account?.unlimited);
    const limits = (await this.store.limits(input.workspaceId)).filter(
      (l) => !unlimited || (l.scopeType !== 'GLOBAL' && l.scopeType !== 'PLAN'),
    );
    if (limits.length) {
      const s = await this.subject(input.workspaceId, input.userId);
      for (const l of limits) {
        if (l.enforcement !== 'HARD' || !limitApplies(l, s, input.feature)) continue;
        const used = await this.usage(tx, l, input.workspaceId, input.userId);
        const incoming = this.incoming(l, input);
        const cap = limitInUnits(l);
        if (used + incoming > cap || (incoming === 0 && used >= cap)) {
          await this.alerts.raise({
            kind: 'QUOTA_REACHED',
            severity: 'WARNING',
            workspaceId: input.workspaceId,
            dedupeKey: `quota:${l.id}:${input.workspaceId}:${countsPerMember(l) ? input.userId : 'all'}:${periodKey(l.period, new Date(), l.resetAnchorDay)}`,
            message: `${l.name}: ${formatLimit(l.metric, cap)} per ${PERIOD_WORD[l.period]} reached.`,
            data: { limitId: l.id, used, limit: cap, metric: l.metric },
          });
          const resetsAt = nextReset(l.period, new Date(), l.resetAnchorDay);
          // Provider cost is internal: a cost limit is refused without its amounts
          const internal = l.metric === 'COST_USD';
          throw new AiException(
            l.metric === 'COST_USD' || l.metric === 'CHARGE_USD'
              ? 'AI_BUDGET_EXCEEDED'
              : 'AI_QUOTA_EXCEEDED',
            `${countsPerMember(l) ? 'Your' : 'This workspace’s'} AI limit "${l.name}" (${
              internal ? 'AI spending' : formatLimit(l.metric, cap)
            } per ${PERIOD_WORD[l.period]}) has been reached. It resets on ${resetsAt
              .toISOString()
              .slice(0, 16)
              .replace('T', ' ')} UTC.`,
            {
              limitId: l.id,
              metric: l.metric,
              period: l.period,
              ...(internal ? {} : { limit: cap, used }),
              resetsAt: resetsAt.toISOString(),
            },
          );
        }
      }
    }
    if (input.keySource === 'PLATFORM' && !unlimited)
      await this.credits.checkBeforeRequest(
        tx,
        input.workspaceId,
        input.estimatedCostNanos,
        input.feature,
      );
  }

  private incoming(l: LimitRule, input: AiReserveHookInput): number {
    if (l.metric === 'REQUESTS') return 1;
    if (l.metric === 'COST_USD' || l.metric === 'CHARGE_USD')
      return Number(input.estimatedCostNanos);
    if (l.metric === 'AUDIO_MINUTES') return Math.ceil(input.estimatedAudioSeconds);
    if (l.metric === 'SPEECH_CHARS') return Math.max(0, Math.ceil(input.estimatedSpeechChars ?? 0));
    return 0; // tokens are only known afterwards: the limit refuses once it has been used up
  }

  /** Use in the limit's unit (requests, nanos, tokens or audio seconds) for its period and scope. */
  async usage(
    db: Tx | PrismaService,
    l: LimitRule,
    workspaceId: string,
    userId: string,
  ): Promise<number> {
    const since = periodStart(l.period, new Date(), l.resetAnchorDay);
    const member = countsPerMember(l) ? Prisma.sql`AND user_id = ${userId}` : Prisma.empty;
    const feature =
      l.featureRule && l.featureRule !== '*'
        ? Prisma.sql`AND (feature = ${l.featureRule} OR feature LIKE ${`${l.featureRule}.%`})`
        : Prisma.empty;
    const expr =
      l.metric === 'REQUESTS'
        ? Prisma.sql`COUNT(*)`
        : l.metric === 'COST_USD'
          ? Prisma.sql`COALESCE(SUM(CASE WHEN status = 'PENDING' THEN GREATEST(cost_nanos + uncertain_cost_nanos, estimated_cost_nanos) ELSE cost_nanos + uncertain_cost_nanos END), 0)`
          : l.metric === 'CHARGE_USD'
            ? // Finished requests count what was charged; running ones their estimate
              Prisma.sql`COALESCE(SUM(CASE WHEN status = 'PENDING' THEN GREATEST(cost_nanos, estimated_cost_nanos) ELSE COALESCE(charged_nanos, 0) END), 0)`
            : l.metric === 'TOKENS'
              ? Prisma.sql`COALESCE(SUM(prompt_tokens + completion_tokens), 0)`
              : l.metric === 'INPUT_TOKENS'
                ? Prisma.sql`COALESCE(SUM(prompt_tokens), 0)`
                : l.metric === 'OUTPUT_TOKENS'
                  ? Prisma.sql`COALESCE(SUM(completion_tokens), 0)`
                  : l.metric === 'SPEECH_CHARS'
                    ? Prisma.sql`COALESCE(SUM(CASE WHEN status = 'PENDING' THEN input_chars ELSE speech_chars END), 0)`
                    : Prisma.sql`COALESCE(SUM(audio_seconds), 0)`;
    const rows = await db.$queryRaw<Array<{ v: unknown }>>`
      SELECT (${expr})::float8 AS v FROM ai_requests
      WHERE workspace_id = ${workspaceId} AND created_at >= ${since}
        AND status NOT IN ('REJECTED', 'CACHED') ${member} ${feature}`;
    return Number(rows[0]?.v ?? 0);
  }

  async settle(requestId: string): Promise<void> {
    try {
      await this.credits.debitRequest(requestId);
    } catch (err) {
      this.logger.error(`AI credit debit failed for ${requestId}: ${(err as Error).message}`);
    }
    try {
      const req = await this.prisma.aiRequest.findUnique({
        where: { id: requestId },
        select: {
          workspaceId: true,
          userId: true,
          feature: true,
          status: true,
          errorCode: true,
          keySource: true,
          transportProvider: true,
        },
      });
      if (req?.workspaceId && req.userId)
        await this.evaluateAlerts(req.workspaceId, req.userId, req.feature);
      if (req?.keySource === 'PLATFORM') {
        await this.providerHealth(
          req.status,
          req.errorCode,
          req.transportProvider === 'GROQ' ? 'GROQ' : 'OPENROUTER',
        );
      } else if (req?.keySource === 'WORKSPACE' && req.workspaceId) {
        const p = req.transportProvider === 'GROQ' ? 'groq' : 'openrouter';
        const dedupeKey = `key:ws:${req.workspaceId}:${p}`;
        if (req.status === 'SUCCESS') {
          await this.alerts.resolve(dedupeKey);
        } else if (req.status === 'FAILED' && req.errorCode === 'AI_KEY_INVALID') {
          const label = p === 'groq' ? 'Groq' : 'OpenRouter';
          await this.alerts.raise({
            kind: 'KEY_PROBLEM',
            severity: 'WARNING',
            workspaceId: req.workspaceId,
            dedupeKey,
            message: `${label} rejected this workspace's BYOK key on a live request.`,
            data: { provider: p.toUpperCase() },
          });
        }
      }
    } catch (err) {
      this.logger.warn(`AI alerts evaluation failed: ${(err as Error).message}`);
    }
  }

  /** Platform alerts raised by this process and not yet seen cleared, so successes skip the update. */
  private openProviderAlerts = new Set<string>();

  /**
   * Live requests on the platform key report problems as they happen, without waiting for upkeep: a rejected key,
   * exhausted OpenRouter credit, and outages (many failures in 15 minutes). A success clears key and outage alerts.
   */
  async providerHealth(
    status: string,
    errorCode: string | null,
    provider: 'OPENROUTER' | 'GROQ' = 'OPENROUTER',
  ) {
    const isGroq = provider === 'GROQ';
    const label = isGroq ? 'Groq' : 'OpenRouter';
    const keyDedupe = isGroq ? 'key:platform:groq' : 'key:platform';
    const creditsDedupe = isGroq ? 'provider-credits:groq' : 'provider-credits';
    const failuresDedupe = isGroq ? 'provider-failures:groq' : 'provider-failures';
    const rateDedupe = `rate-limit:${provider.toLowerCase()}`;
    if (status === 'SUCCESS') {
      for (const key of [keyDedupe, failuresDedupe, rateDedupe]) {
        if (this.openProviderAlerts.has(key) || (!isGroq && this.openProviderAlerts.has('key:'))) {
          await this.alerts.resolve(key === 'key:platform' ? 'key:' : key);
          this.openProviderAlerts.delete(key);
          if (!isGroq && key === 'key:platform') this.openProviderAlerts.delete('key:');
        }
      }
      return;
    }
    if (status !== 'FAILED' || !errorCode) return;
    if (errorCode === 'AI_KEY_INVALID') {
      await this.alerts.raise({
        kind: 'KEY_PROBLEM',
        severity: 'CRITICAL',
        dedupeKey: keyDedupe,
        message: `${label} rejected the platform key on a live request. AI requests on the platform key fail until it is replaced.`,
        data: { provider },
      });
      this.openProviderAlerts.add(isGroq ? keyDedupe : 'key:');
      return;
    }
    if (errorCode === 'AI_PROVIDER_CREDITS') {
      await this.alerts.raise({
        kind: 'PROVIDER_LOW_CREDITS',
        severity: 'CRITICAL',
        dedupeKey: creditsDedupe,
        message: `${label} refused a request because the account has no credit left. Add credit or raise the key limit.`,
        data: { limitRemainingUsd: 0, provider },
      });
      return;
    }
    if (errorCode === 'AI_PROVIDER_RATE_LIMITED') {
      const rlSince = new Date(Date.now() - 15 * 60_000);
      const rlCount = await this.prisma.aiRequest.count({
        where: {
          keySource: 'PLATFORM',
          transportProvider: provider,
          createdAt: { gte: rlSince },
          errorCode: 'AI_PROVIDER_RATE_LIMITED',
        },
      });
      if (rlCount >= 3) {
        await this.alerts.raise({
          kind: 'RATE_LIMITED',
          severity: 'WARNING',
          dedupeKey: rateDedupe,
          message: `${label} rate-limited ${rlCount} platform requests in the last 15 minutes.`,
          data: { provider, count: rlCount },
        });
        this.openProviderAlerts.add(rateDedupe);
      }
    }
    if (!OUTAGE_CODES.has(errorCode)) return;
    const cfg = await this.store.config();
    const since = new Date(Date.now() - 15 * 60_000);
    const rows = await this.prisma.aiRequest.groupBy({
      by: ['status'],
      where: {
        keySource: 'PLATFORM',
        ...(isGroq ? { transportProvider: 'GROQ' } : {}),
        createdAt: { gte: since },
        status: { in: ['SUCCESS', 'FAILED'] },
      },
      _count: { _all: true },
    });
    const failed = rows.find((r) => r.status === 'FAILED')?._count._all ?? 0;
    const ok = rows.find((r) => r.status === 'SUCCESS')?._count._all ?? 0;
    if (failed >= cfg.providerFailureThreshold && failed >= ok) {
      await this.alerts.raise({
        kind: 'PROVIDER_FAILURES',
        severity: 'CRITICAL',
        dedupeKey: failuresDedupe,
        message: isGroq
          ? `${failed} of ${failed + ok} Groq AI requests on the platform key failed in the last 15 minutes (last error ${errorCode}).`
          : `${failed} of ${failed + ok} AI requests on the platform key failed in the last 15 minutes (last error ${errorCode}).`,
        data: { failed, succeeded: ok, lastError: errorCode, provider },
      });
      this.openProviderAlerts.add(failuresDedupe);
    }
  }

  /** Budget and soft-quota thresholds for the workspace (and member) that just used AI. */
  async evaluateAlerts(workspaceId: string, userId: string, feature: string) {
    const cfg = await this.store.config();
    const platform = await this.settings.platformConfig();
    const ws = await this.settings.workspaceConfig(workspaceId);
    const budget = ws.monthlyBudgetUsd ?? platform.defaultWorkspaceMonthlyBudgetUsd;
    const month = periodKey('MONTH');
    if (budget !== null && budget > 0) {
      const spent = await this.usage(
        this.prisma,
        {
          id: 'budget',
          name: 'Monthly budget',
          ownerType: 'PLATFORM',
          workspaceId: null,
          featureRule: null,
          scopeType: 'WORKSPACE',
          scopeId: workspaceId,
          metric: 'COST_USD',
          period: 'MONTH',
          perMember: false,
          limitValue: budget,
          enforcement: 'SOFT',
          alertAtPct: null,
          isActive: true,
        },
        workspaceId,
        userId,
      );
      const pct = (spent / (budget * NANOS_PER_USD)) * 100;
      for (const t of cfg.budgetAlertPercents) {
        if (pct < t) continue;
        await this.alerts.raise({
          kind: t >= 100 ? 'BUDGET_EXHAUSTED' : 'BUDGET_THRESHOLD',
          severity: t >= 100 ? 'CRITICAL' : 'WARNING',
          workspaceId,
          dedupeKey: `budget:${workspaceId}:${month}:${t}`,
          message:
            t >= 100
              ? `The monthly AI budget of ${budget} USD has been used up.`
              : `${Math.floor(pct)} % of the monthly AI budget (${budget} USD) is used.`,
          data: { spentUsd: spent / NANOS_PER_USD, budgetUsd: budget, threshold: t },
        });
      }
    }
    const limits = await this.store.limits(workspaceId);
    if (!limits.length) return;
    const s = await this.subject(workspaceId, userId);
    for (const l of limits) {
      if (!limitApplies(l, s, feature)) continue;
      const threshold = l.enforcement === 'SOFT' ? (l.alertAtPct ?? 100) : l.alertAtPct;
      if (!threshold) continue;
      const cap = limitInUnits(l);
      if (cap <= 0) continue;
      const used = await this.usage(this.prisma, l, workspaceId, userId);
      if ((used / cap) * 100 < threshold) continue;
      const who = countsPerMember(l) ? userId : 'all';
      await this.alerts.raise({
        kind: used >= cap ? 'QUOTA_REACHED' : 'QUOTA_THRESHOLD',
        severity: used >= cap && l.enforcement === 'HARD' ? 'CRITICAL' : 'WARNING',
        workspaceId,
        dedupeKey: `quota:${l.id}:${workspaceId}:${who}:${periodKey(l.period, new Date(), l.resetAnchorDay)}${used >= cap ? '' : `:${threshold}`}`,
        message: `${l.name}: ${formatLimit(l.metric, Math.round(used))} of ${formatLimit(l.metric, cap)} used this ${
          PERIOD_WORD[l.period]
        }${l.enforcement === 'SOFT' ? ' (soft limit, requests continue)' : ''}.`,
        data: {
          limitId: l.id,
          used,
          limit: cap,
          metric: l.metric,
          userId: countsPerMember(l) ? userId : null,
        },
      });
    }
  }

  async refused(workspaceId: string, code: string, detail: Record<string, unknown>): Promise<void> {
    try {
      if (code !== 'AI_BUDGET_EXCEEDED' || typeof detail.limit !== 'number') return;
      // Workspace budget, or the platform budget when the message says so
      const platformWide = /platform AI budget/.test(String(detail.message || ''));
      await this.alerts.raise({
        kind: 'BUDGET_EXHAUSTED',
        severity: 'CRITICAL',
        workspaceId: platformWide ? null : workspaceId,
        dedupeKey: platformWide
          ? `budget:platform:${periodKey('MONTH')}`
          : `budget:${workspaceId}:${periodKey('MONTH')}:100`,
        message: platformWide
          ? `The platform's monthly AI budget of ${detail.limit} USD is reached; AI requests on the platform key are refused.`
          : `The monthly AI budget of ${detail.limit} USD is reached; AI requests in this workspace are refused.`,
        data: { limitUsd: detail.limit, usedUsd: detail.used },
      });
    } catch (err) {
      this.logger.warn(`AI refusal alert failed: ${(err as Error).message}`);
    }
  }

  async capture(
    requestId: string,
    workspaceId: string | null,
    input: string,
    output: string,
  ): Promise<void> {
    try {
      const { privacy } = await this.store.config();
      if (!privacy.storePreviews) return;
      await this.prisma.aiRequestPayload.upsert({
        where: { requestId },
        create: {
          requestId,
          workspaceId,
          inputPreview: redact(input, privacy.previewChars),
          outputPreview: redact(output, privacy.previewChars),
          expiresAt: new Date(Date.now() + privacy.previewRetentionDays * 86_400_000),
        },
        update: {},
      });
    } catch (err) {
      this.logger.warn(`AI preview not stored: ${(err as Error).message}`);
    }
  }
}
