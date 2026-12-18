import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { NANOS_PER_USD } from '../core/ai.constants';
import { AiSettingsService } from '../services/ai-settings.service';
import { AiControlStore } from './ai-control-store.service';
import { projectMonth } from './control.core';

export const USAGE_DIMENSIONS = [
  'day',
  'workspace',
  'member',
  'model',
  'feature',
  'provider',
  'transport_provider',
  'key_source',
  'status',
  'operation',
] as const;
export type UsageDimension = (typeof USAGE_DIMENSIONS)[number];

export interface UsageFilter {
  from?: string;
  to?: string;
  workspaceId?: string;
  userId?: string;
  feature?: string;
  model?: string;
  status?: string;
  transportProvider?: 'OPENROUTER' | 'GROQ';
  keySource?: 'PLATFORM' | 'WORKSPACE';
}

const MAX_RANGE_DAYS = 400;

/**
 * Usage and cost analytics over the request ledger. Every figure comes from recorded requests; INR uses the
 * exchange rate in force when each request was made (none configured → INR is null, never guessed).
 */
@Injectable()
export class AiAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AiControlStore,
    private readonly settings: AiSettingsService,
  ) {}

  private range(f: UsageFilter) {
    const to = f.to ? new Date(f.to) : new Date();
    const from = f.from ? new Date(f.from) : new Date(to.getTime() - 30 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to)
      throw new BadRequestException({
        code: 'AI_RANGE_INVALID',
        message: 'Choose a valid date range.',
      });
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000)
      throw new BadRequestException({
        code: 'AI_RANGE_INVALID',
        message: `Choose at most ${MAX_RANGE_DAYS} days.`,
      });
    // `to` given as a date means the whole of that day
    const end = f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? new Date(to.getTime() + 86_400_000) : to;
    return { from, to: end };
  }

  private where(f: UsageFilter) {
    const { from, to } = this.range(f);
    const parts: Prisma.Sql[] = [
      Prisma.sql`r.created_at >= ${from}`,
      Prisma.sql`r.created_at < ${to}`,
    ];
    if (f.workspaceId) parts.push(Prisma.sql`r.workspace_id = ${f.workspaceId}`);
    if (f.userId) parts.push(Prisma.sql`r.user_id = ${f.userId}`);
    if (f.feature)
      parts.push(Prisma.sql`(r.feature = ${f.feature} OR r.feature LIKE ${`${f.feature}.%`})`);
    if (f.model) parts.push(Prisma.sql`COALESCE(r.model, r.requested_model) = ${f.model}`);
    if (f.status) parts.push(Prisma.sql`r.status = ${f.status}`);
    if (f.transportProvider)
      parts.push(Prisma.sql`r.transport_provider = ${f.transportProvider}`);
    if (f.keySource) parts.push(Prisma.sql`r.key_source = ${f.keySource}`);
    return { sql: Prisma.join(parts, ' AND '), from, to };
  }

  /** Rate in force at each request's time, as a lateral join. */
  private readonly rateJoin = Prisma.sql`LEFT JOIN LATERAL (
      SELECT rate FROM ai_fx_rates x WHERE x.quote = 'INR' AND x.effective_from <= r.created_at
      ORDER BY x.effective_from DESC LIMIT 1) fx ON TRUE`;

  private readonly measures = Prisma.sql`
      COUNT(*)::int AS requests,
      COUNT(*) FILTER (WHERE r.status = 'SUCCESS')::int AS succeeded,
      COUNT(*) FILTER (WHERE r.status = 'FAILED')::int AS failed,
      COUNT(*) FILTER (WHERE r.status = 'CACHED')::int AS cached,
      COUNT(*) FILTER (WHERE r.status = 'REJECTED')::int AS rejected,
      COUNT(*) FILTER (WHERE r.fallback_used)::int AS fallbacks,
      COUNT(*) FILTER (WHERE r.attempts > 1)::int AS retried,
      COUNT(*) FILTER (WHERE r.status = 'SUCCESS' AND r.cost_nanos = 0 AND r.cost_source = 'PROVIDER')::int AS free_requests,
      COUNT(*) FILTER (WHERE r.cost_nanos > 0)::int AS paid_requests,
      COUNT(*) FILTER (WHERE r.cost_source = 'ESTIMATED')::int AS unconfirmed_cost_requests,
      COUNT(*) FILTER (WHERE r.operation = 'TRANSCRIBE')::int AS transcription_requests,
      COUNT(*) FILTER (WHERE r.operation = 'SYNTHESIZE')::int AS speech_requests,
      COALESCE(SUM(r.cost_nanos) FILTER (WHERE r.operation = 'TRANSCRIBE'), 0)::text AS transcription_cost_nanos,
      COALESCE(SUM(GREATEST(r.attempts, CASE WHEN r.status IN ('SUCCESS','FAILED') THEN 1 ELSE 0 END)), 0)::int AS provider_invocations,
      COUNT(DISTINCT r.workspace_id)::int AS active_workspaces,
      COUNT(DISTINCT r.user_id)::int AS active_members,
      COALESCE(SUM(r.cost_nanos) FILTER (WHERE r.key_source = 'PLATFORM'), 0)::text AS platform_cost_nanos,
      COALESCE(SUM(r.charged_nanos), 0)::text AS charged_nanos,
      COALESCE(SUM(r.charged_nanos * fx.rate), 0)::float8 AS charged_inr_nanos,
      COALESCE(SUM(r.cost_nanos), 0)::text AS cost_nanos,
      COALESCE(SUM(r.uncertain_cost_nanos), 0)::text AS uncertain_cost_nanos,
      COALESCE(SUM(r.estimated_cost_nanos) FILTER (WHERE r.status IN ('SUCCESS','FAILED')), 0)::text AS estimated_nanos,
      COALESCE(SUM(r.cost_nanos) FILTER (WHERE r.cost_source = 'ESTIMATED'), 0)::text AS cost_estimated_source_nanos,
      COALESCE(SUM(r.cost_nanos * fx.rate), 0)::float8 AS cost_inr_nanos,
      COUNT(*) FILTER (WHERE r.cost_nanos > 0 AND fx.rate IS NULL)::int AS unrated,
      COALESCE(SUM(r.prompt_tokens), 0)::text AS prompt_tokens,
      COALESCE(SUM(r.completion_tokens), 0)::text AS completion_tokens,
      COALESCE(SUM(r.reasoning_tokens), 0)::text AS reasoning_tokens,
      COALESCE(SUM(r.cached_tokens), 0)::text AS cached_tokens,
      COALESCE(SUM(r.audio_seconds), 0)::float8 AS audio_seconds,
      COALESCE(SUM(r.speech_chars), 0)::text AS speech_chars,
      COUNT(r.latency_ms) FILTER (WHERE r.status IN ('SUCCESS','FAILED'))::int AS latency_samples,
      AVG(r.latency_ms) FILTER (WHERE r.status IN ('SUCCESS','FAILED'))::float8 AS avg_latency_ms,
      percentile_cont(0.50) WITHIN GROUP (ORDER BY r.latency_ms) FILTER (WHERE r.status IN ('SUCCESS','FAILED'))::float8 AS p50_latency_ms,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY r.latency_ms) FILTER (WHERE r.status IN ('SUCCESS','FAILED'))::float8 AS p95_latency_ms,
      COUNT(r.provider_total_ms)::int AS timing_samples,
      AVG(r.queue_ms)::float8 AS avg_queue_ms,
      AVG(r.prompt_ms)::float8 AS avg_prompt_ms,
      AVG(r.completion_ms)::float8 AS avg_completion_ms,
      AVG(r.provider_total_ms)::float8 AS avg_provider_total_ms`;

  private shape(row: Record<string, unknown>) {
    const n = (k: string) => Number(row[k] ?? 0);
    const costUsd = Number(BigInt(String(row.cost_nanos ?? '0'))) / NANOS_PER_USD;
    const estUsd = Number(BigInt(String(row.estimated_nanos ?? '0'))) / NANOS_PER_USD;
    const attempted = n('succeeded') + n('failed');
    const big = (k: string) => Number(BigInt(String(row[k] ?? '0'))) / NANOS_PER_USD;
    const platformCostUsd = big('platform_cost_nanos');
    const chargedUsd = big('charged_nanos');
    return {
      requests: n('requests'),
      succeeded: n('succeeded'),
      failed: n('failed'),
      cached: n('cached'),
      rejected: n('rejected'),
      fallbacks: n('fallbacks'),
      retried: n('retried'),
      /** Succeeded and the provider reported a cost of zero. */
      freeRequests: n('free_requests'),
      /** Any request (including failed attempts) that cost money. */
      paidRequests: n('paid_requests'),
      /** Requests whose cost is still our estimate: OpenRouter has not confirmed it. */
      unconfirmedCostRequests: n('unconfirmed_cost_requests'),
      transcriptionRequests: n('transcription_requests'),
      speechRequests: n('speech_requests'),
      textRequests: Math.max(0, n('requests') - n('transcription_requests') - n('speech_requests')),
      providerInvocations: n('provider_invocations'),
      transcriptionCostUsd: big('transcription_cost_nanos'),
      activeWorkspaces: n('active_workspaces'),
      activeMembers: n('active_members'),
      /** What the platform paid OpenRouter (platform key only; workspace keys are paid by the workspace). */
      platformCostUsd,
      /** What workspaces were charged (credits or postpaid), before refunds. */
      chargedUsd,
      chargedInr: n('unrated')
        ? null
        : Math.round((n('charged_inr_nanos') / NANOS_PER_USD) * 10_000) / 10_000,
      grossMarginUsd: chargedUsd - platformCostUsd,
      grossMarginPct:
        chargedUsd > 0
          ? Math.round(((chargedUsd - platformCostUsd) / chargedUsd) * 10_000) / 100
          : null,
      successRate: attempted ? Math.round((n('succeeded') / attempted) * 10_000) / 100 : null,
      costUsd,
      /** Reserved estimate of the same requests: how close estimates are to the bill. */
      estimatedUsd: estUsd,
      /** Part of costUsd that is still our estimate (OpenRouter had not reported it yet). */
      costStillEstimatedUsd:
        Number(BigInt(String(row.cost_estimated_source_nanos ?? '0'))) / NANOS_PER_USD,
      /** Confirmed/finalized portion of provider cost. */
      finalizedCostUsd: Math.max(
        0,
        costUsd - Number(BigInt(String(row.cost_estimated_source_nanos ?? '0'))) / NANOS_PER_USD,
      ),
      /** Upper-bound exposure of ambiguous timeouts/cancellations (never billed to customer credits). */
      uncertainCostUsd: big('uncertain_cost_nanos'),
      costInr: n('unrated')
        ? null
        : Math.round((n('cost_inr_nanos') / NANOS_PER_USD) * 10_000) / 10_000,
      costInrPartial:
        n('unrated') > 0 && n('cost_inr_nanos') > 0
          ? Math.round((n('cost_inr_nanos') / NANOS_PER_USD) * 10_000) / 10_000
          : null,
      unratedRequests: n('unrated'),
      costPerSuccessUsd: n('succeeded') ? costUsd / n('succeeded') : null,
      promptTokens: n('prompt_tokens'),
      completionTokens: n('completion_tokens'),
      reasoningTokens: n('reasoning_tokens'),
      cachedTokens: n('cached_tokens'),
      audioSeconds: Math.round(n('audio_seconds') * 100) / 100,
      audioMinutes: Math.round((n('audio_seconds') / 60) * 100) / 100,
      speechChars: n('speech_chars'),
      latencySampleCount: n('latency_samples'),
      avgLatencyMs: row.avg_latency_ms == null ? null : Math.round(Number(row.avg_latency_ms)),
      /** Percentiles are reported only from meaningful sample sets (>= 5 finished requests). */
      p50LatencyMs:
        n('latency_samples') >= 5 && row.p50_latency_ms != null
          ? Math.round(Number(row.p50_latency_ms))
          : null,
      p95LatencyMs:
        n('latency_samples') >= 5 && row.p95_latency_ms != null
          ? Math.round(Number(row.p95_latency_ms))
          : null,
      timingSampleCount: n('timing_samples'),
      avgQueueMs: row.avg_queue_ms == null ? null : Math.round(Number(row.avg_queue_ms)),
      avgPromptMs: row.avg_prompt_ms == null ? null : Math.round(Number(row.avg_prompt_ms)),
      avgCompletionMs:
        row.avg_completion_ms == null ? null : Math.round(Number(row.avg_completion_ms)),
      avgProviderTotalMs:
        row.avg_provider_total_ms == null ? null : Math.round(Number(row.avg_provider_total_ms)),
    };
  }

  async totals(f: UsageFilter) {
    const w = this.where(f);
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT ${this.measures} FROM ai_requests r ${this.rateJoin} WHERE ${w.sql}`;
    return { from: w.from, to: w.to, ...this.shape(rows[0] || {}) };
  }

  async breakdown(f: UsageFilter, by: UsageDimension, limit = 50) {
    if (!USAGE_DIMENSIONS.includes(by))
      throw new BadRequestException({
        code: 'AI_DIMENSION_INVALID',
        message: 'Unknown breakdown.',
      });
    const w = this.where(f);
    const key =
      by === 'day'
        ? Prisma.sql`to_char(date_trunc('day', r.created_at), 'YYYY-MM-DD')`
        : by === 'workspace'
          ? Prisma.sql`COALESCE(r.workspace_id, 'platform')`
          : by === 'member'
            ? Prisma.sql`COALESCE(r.user_id, 'system')`
            : by === 'model'
              ? Prisma.sql`COALESCE(r.model, r.requested_model, 'none')`
              : by === 'feature'
                ? Prisma.sql`r.feature`
                : by === 'provider'
                  ? Prisma.sql`COALESCE(r.provider, 'unknown')`
                  : by === 'transport_provider'
                    ? Prisma.sql`r.transport_provider`
                    : by === 'key_source'
                      ? Prisma.sql`r.key_source`
                      : by === 'status'
                        ? Prisma.sql`r.status`
                        : Prisma.sql`r.operation`;
    const order =
      by === 'day' ? Prisma.sql`key ASC` : Prisma.sql`SUM(r.cost_nanos) DESC, COUNT(*) DESC`;
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT ${key} AS key, ${this.measures}
      FROM ai_requests r ${this.rateJoin}
      WHERE ${w.sql}
      GROUP BY 1 ORDER BY ${order} LIMIT ${Math.min(400, Math.max(1, limit))}`;
    const labels = await this.labels(
      by,
      rows.map((r) => String(r.key)),
    );
    return rows.map((r) => ({
      key: String(r.key),
      label: labels.get(String(r.key)) ?? String(r.key),
      ...this.shape(r),
    }));
  }

  private async labels(by: UsageDimension, keys: string[]): Promise<Map<string, string>> {
    if (by === 'workspace') {
      const ws = await this.prisma.workspace.findMany({
        where: { id: { in: keys } },
        select: { id: true, name: true },
      });
      const m = new Map(ws.map((w) => [w.id, w.name]));
      m.set('platform', 'Platform (tests and playground)');
      return m;
    }
    if (by === 'member') {
      const users = await this.prisma.user.findMany({
        where: { id: { in: keys } },
        select: { id: true, displayName: true },
      });
      return new Map(users.map((u) => [u.id, u.displayName || 'Member']));
    }
    if (by === 'transport_provider') {
      return new Map([
        ['OPENROUTER', 'OpenRouter'],
        ['GROQ', 'Groq'],
      ]);
    }
    if (by === 'key_source') {
      return new Map([
        ['PLATFORM', 'Platform-managed'],
        ['WORKSPACE', 'Workspace-managed (BYOK)'],
      ]);
    }
    return new Map();
  }

  /** Request log with model, provider, cost in USD and INR, and redacted previews when kept. */
  async requests(f: UsageFilter & { page?: number; limit?: number; errorsOnly?: boolean }) {
    const w = this.where(f);
    const limit = Math.min(100, Math.max(1, f.limit || 25));
    const page = Math.max(1, f.page || 1);
    const extra = f.errorsOnly ? Prisma.sql`AND r.status IN ('FAILED','REJECTED')` : Prisma.empty;
    const [count, rows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{ n: number }>
      >`SELECT COUNT(*)::int AS n FROM ai_requests r WHERE ${w.sql} ${extra}`,
      this.prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT r.id, r.workspace_id, r.user_id, r.feature, r.operation, r.template_key, r.template_version,
               r.requested_model, r.model, r.provider, r.transport_provider, r.provider_request_id,
               r.key_source, r.status, r.error_code, r.error_message,
               r.attempts, r.fallback_used, r.cache_hit, r.prompt_tokens, r.completion_tokens,
               r.reasoning_tokens, r.cached_tokens, r.audio_seconds, r.speech_chars,
               r.cost_nanos::text AS cost_nanos, r.estimated_cost_nanos::text AS estimated_nanos,
               r.uncertain_cost_nanos::text AS uncertain_cost_nanos, r.usage_uncertain,
               r.cost_source, r.latency_ms, r.queue_ms, r.prompt_ms, r.completion_ms, r.provider_total_ms,
               r.input_chars, r.input_bytes, r.language, r.created_at,
               r.charged_nanos::text AS charged_nanos, r.billing_mode,
               fx.rate::float8 AS rate, p.input_preview, p.output_preview,
               w.name AS workspace_name, u.display_name AS user_name, ce.amount_nanos::text AS billed_nanos
        FROM ai_requests r ${this.rateJoin}
        LEFT JOIN ai_request_payloads p ON p.request_id = r.id
        LEFT JOIN workspaces w ON w.id = r.workspace_id
        LEFT JOIN users u ON u.id = r.user_id
        LEFT JOIN ai_credit_entries ce ON ce.request_id = r.id
        WHERE ${w.sql} ${extra}
        ORDER BY r.created_at DESC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    ]);
    const total = count[0]?.n ?? 0;
    const reqIds = rows.map((r) => String(r.id));
    const attemptRows = reqIds.length
      ? await this.prisma.aiRequestAttempt.findMany({
          where: { requestId: { in: reqIds } },
          orderBy: [{ requestId: 'asc' }, { attemptNo: 'asc' }],
        })
      : [];
    const attemptsByReq = new Map<string, Array<Record<string, unknown>>>();
    for (const a of attemptRows) {
      const list = attemptsByReq.get(a.requestId) || [];
      list.push({
        attemptNo: a.attemptNo,
        transportProvider: a.transportProvider,
        model: a.model,
        keySource: a.keySource,
        status: a.status,
        errorCode: a.errorCode,
        providerRequestId: a.providerRequestId,
        usageKnown: a.usageKnown,
        promptTokens: a.promptTokens,
        completionTokens: a.completionTokens,
        reasoningTokens: a.reasoningTokens,
        cachedTokens: a.cachedTokens,
        audioSeconds: a.audioSeconds,
        speechChars: a.speechChars,
        costUsd: Number(a.costNanos) / NANOS_PER_USD,
        uncertainCostUsd: Number(a.uncertainCostNanos) / NANOS_PER_USD,
        costSource: a.costSource,
        priceSnapshotId: a.priceSnapshotId,
        latencyMs: a.latencyMs,
        queueMs: a.queueMs,
        promptMs: a.promptMs,
        completionMs: a.completionMs,
        providerTotalMs: a.providerTotalMs,
      });
      attemptsByReq.set(a.requestId, list);
    }
    return {
      items: rows.map((r) => {
        const cost = Number(BigInt(String(r.cost_nanos))) / NANOS_PER_USD;
        const rate = r.rate === null || r.rate === undefined ? null : Number(r.rate);
        return {
          id: r.id,
          workspaceId: r.workspace_id,
          workspaceName: r.workspace_name ?? (r.workspace_id ? null : 'Platform'),
          userId: r.user_id,
          userName: r.user_name,
          feature: r.feature,
          operation: r.operation,
          template: r.template_key ? `${r.template_key} v${r.template_version}` : null,
          requestedModel: r.requested_model,
          model: r.model,
          provider: r.provider,
          transportProvider: r.transport_provider ?? 'OPENROUTER',
          providerRequestId: r.provider_request_id ?? null,
          keySource: r.key_source,
          status: r.status,
          errorCode: r.error_code,
          errorMessage: r.error_message,
          attempts: r.attempts,
          attemptDetails: attemptsByReq.get(String(r.id)) || [],
          fallbackUsed: r.fallback_used,
          cacheHit: r.cache_hit,
          promptTokens: r.prompt_tokens,
          completionTokens: r.completion_tokens,
          reasoningTokens: r.reasoning_tokens,
          cachedTokens: r.cached_tokens ?? 0,
          audioSeconds: r.audio_seconds,
          speechChars: r.speech_chars ?? 0,
          costUsd: cost,
          estimatedUsd: Number(BigInt(String(r.estimated_nanos))) / NANOS_PER_USD,
          uncertainCostUsd:
            Number(BigInt(String(r.uncertain_cost_nanos ?? '0'))) / NANOS_PER_USD,
          usageUncertain: Boolean(r.usage_uncertain),
          costInr: rate === null ? null : Math.round(cost * rate * 10_000) / 10_000,
          costSource: r.cost_source,
          chargedUsd:
            r.charged_nanos === null || r.charged_nanos === undefined
              ? null
              : Number(BigInt(String(r.charged_nanos))) / NANOS_PER_USD,
          billingMode: r.billing_mode ?? null,
          billedUsd: r.billed_nanos
            ? -Number(BigInt(String(r.billed_nanos))) / NANOS_PER_USD
            : null,
          latencyMs: r.latency_ms,
          queueMs: r.queue_ms ?? null,
          promptMs: r.prompt_ms ?? null,
          completionMs: r.completion_ms ?? null,
          providerTotalMs: r.provider_total_ms ?? null,
          inputChars: r.input_chars,
          inputBytes: r.input_bytes,
          language: r.language,
          inputPreview: r.input_preview ?? null,
          outputPreview: r.output_preview ?? null,
          createdAt: r.created_at,
        };
      }),
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  /** Errors grouped by code and model for the diagnostics view. */
  async errors(f: UsageFilter) {
    const w = this.where(f);
    const rows = await this.prisma.$queryRaw<
      Array<{ code: string; model: string; n: number; last: Date; sample: string | null }>
    >`
      SELECT COALESCE(r.error_code, 'UNKNOWN') AS code, COALESCE(r.model, r.requested_model, 'none') AS model,
             COUNT(*)::int AS n, MAX(r.created_at) AS last, MAX(r.error_message) AS sample
      FROM ai_requests r WHERE ${w.sql} AND r.status IN ('FAILED','REJECTED')
      GROUP BY 1, 2 ORDER BY n DESC LIMIT 50`;
    return rows;
  }

  /** Refunds and manual adjustments in the range (from the credit ledger). */
  async refunds(f: UsageFilter) {
    const { from, to } = this.range(f);
    const ws = f.workspaceId ? Prisma.sql`AND workspace_id = ${f.workspaceId}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{ refunds: string; n: number }>>`
      SELECT COALESCE(SUM(amount_nanos), 0)::text AS refunds, COUNT(*)::int AS n FROM ai_credit_entries
      WHERE entry_type = 'REFUND' AND created_at >= ${from} AND created_at < ${to} ${ws}`;
    return {
      refundsUsd: Number(BigInt(rows[0]?.refunds ?? '0')) / NANOS_PER_USD,
      refundCount: rows[0]?.n ?? 0,
    };
  }

  /** Totals with revenue net of refunds and the profit margin. */
  async financials(f: UsageFilter) {
    const [t, r] = await Promise.all([this.totals(f), this.refunds(f)]);
    const revenue = t.chargedUsd - r.refundsUsd;
    return {
      ...t,
      ...r,
      revenueUsd: revenue,
      profitUsd: revenue - t.platformCostUsd,
      profitMarginPct:
        revenue > 0 ? Math.round(((revenue - t.platformCostUsd) / revenue) * 10_000) / 100 : null,
    };
  }

  /** Usage per day, week (Monday), month or year. */
  async trend(f: UsageFilter, granularity: 'day' | 'week' | 'month' | 'year') {
    const unit = ['day', 'week', 'month', 'year'].includes(granularity) ? granularity : 'day';
    const w = this.where(
      unit === 'year' || unit === 'month'
        ? { ...f, from: f.from || new Date(Date.now() - 365 * 86_400_000).toISOString() }
        : f,
    );
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT to_char(date_trunc(${unit}, r.created_at), 'YYYY-MM-DD') AS key, ${this.measures}
      FROM ai_requests r ${this.rateJoin}
      WHERE ${w.sql}
      GROUP BY 1 ORDER BY 1 ASC LIMIT 400`;
    return rows.map((r) => ({ key: String(r.key), ...this.shape(r) }));
  }

  /**
   * Month to date: platform spend and revenue, projected to month end on a straight line, and how much of the
   * planned platform budget that is.
   */
  async forecast(workspaceId?: string) {
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const t = await this.financials({ from, to: now.toISOString(), workspaceId });
    const projectedCost = projectMonth(t.platformCostUsd, now);
    const projectedRevenue = projectMonth(t.revenueUsd, now);
    // The platform's own monthly AI budget (AI settings), the same one the engine enforces
    const budget = workspaceId
      ? null
      : (await this.settings.platformConfig()).platformMonthlyBudgetUsd;
    return {
      month: from.slice(0, 7),
      costToDateUsd: t.platformCostUsd,
      revenueToDateUsd: t.revenueUsd,
      projectedCostUsd: Math.round(projectedCost * 10_000) / 10_000,
      projectedRevenueUsd: Math.round(projectedRevenue * 10_000) / 10_000,
      projectedProfitUsd: Math.round((projectedRevenue - projectedCost) * 10_000) / 10_000,
      platformBudgetUsd: budget,
      budgetUsedPct: budget ? Math.round((t.platformCostUsd / budget) * 10_000) / 100 : null,
      projectedBudgetPct: budget ? Math.round((projectedCost / budget) * 10_000) / 100 : null,
    };
  }

  /** Rows for a CSV export of one dataset (at most 10 000 rows). */
  async exportRows(
    f: UsageFilter,
    dataset: 'requests' | 'workspaces' | 'members' | 'features' | 'models' | 'credits',
    internal: boolean,
  ): Promise<Array<Record<string, unknown>>> {
    if (dataset === 'requests') {
      const out: Array<Record<string, unknown>> = [];
      for (let page = 1; page <= 100; page++) {
        const r = await this.requests({ ...f, page, limit: 100 });
        out.push(
          ...r.items.map((i) => ({
            time: i.createdAt,
            workspace: i.workspaceName,
            member: i.userName,
            feature: i.feature,
            operation: i.operation,
            model: i.model || i.requestedModel,
            provider: i.provider,
            status: i.status,
            error: i.errorCode,
            attempts: i.attempts,
            inputTokens: i.promptTokens,
            outputTokens: i.completionTokens,
            audioSeconds: i.audioSeconds,
            chargedUsd: i.chargedUsd,
            ...(internal ? { costUsd: i.costUsd, costInr: i.costInr, keySource: i.keySource } : {}),
            latencyMs: i.latencyMs,
          })),
        );
        if (page >= r.meta.totalPages) break;
      }
      return out;
    }
    if (dataset === 'credits') {
      if (!f.workspaceId) return [];
      const { from, to } = this.range(f);
      const rows = await this.prisma.aiCreditEntry.findMany({
        where: { workspaceId: f.workspaceId, createdAt: { gte: from, lt: to } },
        orderBy: { createdAt: 'asc' },
        take: 10_000,
      });
      return rows.map((e) => ({
        time: e.createdAt,
        type: e.entryType,
        bucket: e.bucket,
        amountUsd: Number(e.amountNanos) / NANOS_PER_USD,
        balanceAfterUsd: Number(e.balanceAfterNanos) / NANOS_PER_USD,
        reference: e.reference,
        reason: e.reason,
        ...(internal
          ? {
              costUsd: e.costNanos === null ? null : Number(e.costNanos) / NANOS_PER_USD,
              markupBps: e.markupBps,
            }
          : {}),
      }));
    }
    const by: UsageDimension =
      dataset === 'workspaces'
        ? 'workspace'
        : dataset === 'members'
          ? 'member'
          : dataset === 'features'
            ? 'feature'
            : 'model';
    const rows = await this.breakdown(f, by, 400);
    return rows.map((r) => ({
      [by]: r.label,
      requests: r.requests,
      succeeded: r.succeeded,
      failed: r.failed,
      retried: r.retried,
      inputTokens: r.promptTokens,
      outputTokens: r.completionTokens,
      audioMinutes: r.audioMinutes,
      chargedUsd: r.chargedUsd,
      ...(internal
        ? { costUsd: r.costUsd, platformCostUsd: r.platformCostUsd, marginUsd: r.grossMarginUsd }
        : {}),
      avgLatencyMs: r.avgLatencyMs,
    }));
  }

  async currentRate() {
    return this.store.currentRate();
  }
}

/** RFC 4180 CSV; cells that start like a formula are prefixed so spreadsheets do not run them. */
export function toCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '';
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return '';
    let s = v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}
