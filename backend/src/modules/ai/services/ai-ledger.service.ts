import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AiRequest } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  AiKeySource,
  AiOperation,
  dayStartUtc,
  monthStartUtc,
  nanosToUsd,
  usdToNanos,
} from '../core/ai.constants';
import { AiException } from '../core/ai-errors';
import { AI_CONTROL_HOOKS, AiControlHooks } from '../core/ai-hooks';
import type { AiTransportProvider } from '../core/ai-provider';
import { OpenRouterClient } from '../openrouter/openrouter.client';
import { AiSettingsService } from './ai-settings.service';

export interface ReserveInput {
  workspaceId: string | null;
  userId: string | null;
  feature: string;
  operation: AiOperation;
  templateKey?: string | null;
  templateVersion?: number | null;
  requestedModel: string | null;
  keySource: AiKeySource;
  estimatedCostNanos: bigint;
  inputChars?: number;
  inputBytes?: number;
  inputHash?: string | null;
  language?: string | null;
  /** USD nanos; null means unlimited. */
  workspaceBudgetNanos: bigint | null;
  platformBudgetNanos: bigint | null;
  perUserDailyRequests: number | null;
  /** The strictest per-member daily limit among the feature rules that cover this feature. */
  featureDailyLimit?: { rule: string; limit: number } | null;
  /** Expected audio length, for audio-minute quotas. */
  estimatedAudioSeconds?: number;
  /** Expected speech synthesis characters, for SPEECH_CHARS quotas. */
  estimatedSpeechChars?: number;
  /** Transport provider of the first candidate (OPENROUTER when omitted, as before the Groq integration). */
  transportProvider?: AiTransportProvider;
}

/** One provider invocation inside a logical request. */
export interface AttemptInput {
  requestId: string;
  attemptNo: number;
  workspaceId: string | null;
  feature: string;
  transportProvider: AiTransportProvider;
  model: string;
  keySource: AiKeySource;
  status: 'SUCCESS' | 'FAILED' | 'UNCERTAIN';
  errorCode?: string | null;
  providerRequestId?: string | null;
  usageKnown: boolean;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  audioSeconds?: number;
  speechChars?: number;
  costNanos?: bigint;
  uncertainCostNanos?: bigint;
  costSource?: string;
  latencyMs?: number | null;
  queueMs?: number | null;
  promptMs?: number | null;
  completionMs?: number | null;
  providerTotalMs?: number | null;
}

export interface CompleteInput {
  status: 'SUCCESS' | 'FAILED' | 'CACHED';
  model?: string | null;
  provider?: string | null;
  generationId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  attempts?: number;
  fallbackUsed?: boolean;
  cacheHit?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  audioSeconds?: number;
  speechChars?: number;
  costNanos?: bigint;
  costSource?: 'PROVIDER' | 'GENERATION' | 'ESTIMATED' | 'UNKNOWN' | 'NONE';
  latencyMs?: number;
  queueMs?: number | null;
  promptMs?: number | null;
  completionMs?: number | null;
  providerTotalMs?: number | null;
  transportProvider?: AiTransportProvider;
  providerRequestId?: string | null;
  /** Upper bound of attempts whose outcome is unknown; counted against budgets, never charged. */
  uncertainCostNanos?: bigint;
  usageUncertain?: boolean;
}

interface TotalsRow {
  requests: number;
  succeeded: number;
  failed: number;
  cached: number;
  rejected: number;
  fallbacks: number;
  cost_nanos: bigint;
  prompt_tokens: bigint;
  completion_tokens: bigint;
  audio_seconds: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
}
interface DayRow {
  day: string;
  requests: number;
  failed: number;
  cost_nanos: bigint;
  tokens: bigint;
  audio_seconds: number;
}
interface FeatureRow {
  feature: string;
  requests: number;
  cost_nanos: bigint;
  tokens: bigint;
  audio_seconds: number;
}
interface ModelRow {
  model: string;
  requests: number;
  cost_nanos: bigint;
  prompt_tokens: bigint;
  completion_tokens: bigint;
  audio_seconds: number;
  avg_latency_ms: number;
}

/** A PENDING row older than this is treated as abandoned (process crash) and released from the budget. */
const ABANDONED_AFTER_MS = 15 * 60_000;

/**
 * The AI request ledger. Every request is written as PENDING with its estimated cost *before* the provider is
 * called; the budget check and that insert happen under a per-workspace advisory lock, so concurrent requests
 * cannot overspend. The row is then completed with actual tokens, audio seconds, cost and latency.
 */
@Injectable()
export class AiLedgerService {
  private readonly logger = new Logger(AiLedgerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly client: OpenRouterClient,
    @Optional() @Inject(AI_CONTROL_HOOKS) private readonly hooks?: AiControlHooks,
  ) {}

  /** Spend this month: actual cost of finished rows plus the reserved estimate of rows still running. */
  private async monthSpend(tx: Prisma.TransactionClient, where: Prisma.Sql): Promise<bigint> {
    const since = monthStartUtc();
    const rows = await tx.$queryRaw<Array<{ total: bigint | null }>>`
      SELECT COALESCE(SUM(CASE WHEN status = 'PENDING' THEN GREATEST(cost_nanos + uncertain_cost_nanos, estimated_cost_nanos) ELSE cost_nanos + uncertain_cost_nanos END), 0)::bigint AS total
      FROM ai_requests WHERE created_at >= ${since} AND ${where}`;
    return BigInt(rows[0]?.total ?? 0);
  }

  async reserve(input: ReserveInput): Promise<AiRequest> {
    const rejected = async (code: string, message: string) => {
      await this.prisma.aiRequest
        .create({
          data: {
            workspaceId: input.workspaceId,
            userId: input.userId,
            feature: input.feature,
            operation: input.operation,
            templateKey: input.templateKey ?? null,
            templateVersion: input.templateVersion ?? null,
            requestedModel: input.requestedModel,
            keySource: input.keySource,
            transportProvider: input.transportProvider ?? 'OPENROUTER',
            status: 'REJECTED',
            errorCode: code,
            errorMessage: message,
            estimatedCostNanos: input.estimatedCostNanos,
            inputChars: input.inputChars ?? 0,
            inputBytes: input.inputBytes ?? 0,
            language: input.language ?? null,
            completedAt: new Date(),
          },
        })
        .catch(() => undefined);
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Fixed lock order (workspace, then platform) prevents deadlocks between concurrent requests
        if (input.workspaceId)
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'ai-budget:' + input.workspaceId}))`;
        if (input.keySource === 'PLATFORM' && input.platformBudgetNanos !== null) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-budget:platform'))`;
        }
        if (input.workspaceId && input.perUserDailyRequests !== null && input.userId) {
          const used = await tx.aiRequest.count({
            where: {
              workspaceId: input.workspaceId,
              userId: input.userId,
              createdAt: { gte: dayStartUtc() },
              status: { not: 'REJECTED' },
            },
          });
          if (used >= input.perUserDailyRequests) {
            throw new AiException(
              'AI_DAILY_LIMIT_REACHED',
              `You have used today's ${input.perUserDailyRequests} AI requests in this workspace. The limit resets at 00:00 UTC.`,
              {
                limit: input.perUserDailyRequests,
                used,
              },
            );
          }
        }
        const fl = input.featureDailyLimit;
        if (input.workspaceId && input.userId && fl) {
          const used = await tx.aiRequest.count({
            where: {
              workspaceId: input.workspaceId,
              userId: input.userId,
              createdAt: { gte: dayStartUtc() },
              status: { not: 'REJECTED' },
              OR: [{ feature: fl.rule }, { feature: { startsWith: `${fl.rule}.` } }],
            },
          });
          if (used >= fl.limit) {
            throw new AiException(
              'AI_DAILY_LIMIT_REACHED',
              fl.limit === 0
                ? 'This AI feature has no requests available for you today.'
                : `You have used today's ${fl.limit} requests for this AI feature. The limit resets at 00:00 UTC.`,
              { limit: fl.limit, used, feature: fl.rule },
            );
          }
        }
        if (input.workspaceId && input.workspaceBudgetNanos !== null) {
          const spent = await this.monthSpend(tx, Prisma.sql`workspace_id = ${input.workspaceId}`);
          if (spent + input.estimatedCostNanos > input.workspaceBudgetNanos) {
            throw new AiException(
              'AI_BUDGET_EXCEEDED',
              'This workspace has reached its monthly AI budget. An administrator can raise it in AI settings.',
              {
                limit: nanosToUsd(input.workspaceBudgetNanos),
                used: nanosToUsd(spent),
              },
            );
          }
        }
        if (input.keySource === 'PLATFORM' && input.platformBudgetNanos !== null) {
          const spent = await this.monthSpend(tx, Prisma.sql`key_source = 'PLATFORM'`);
          if (spent + input.estimatedCostNanos > input.platformBudgetNanos) {
            throw new AiException(
              'AI_BUDGET_EXCEEDED',
              'AI is paused for this month because the platform AI budget has been reached.',
              {
                limit: nanosToUsd(input.platformBudgetNanos),
                used: nanosToUsd(spent),
              },
            );
          }
        }
        // Control center: quotas and credits, under the same lock
        if (this.hooks) {
          await this.hooks.reserveChecks(tx, {
            workspaceId: input.workspaceId,
            userId: input.userId,
            feature: input.feature,
            keySource: input.keySource,
            estimatedCostNanos: input.estimatedCostNanos,
            estimatedAudioSeconds: input.estimatedAudioSeconds ?? 0,
            estimatedSpeechChars: input.estimatedSpeechChars ?? 0,
          });
        }
        return tx.aiRequest.create({
          data: {
            workspaceId: input.workspaceId,
            userId: input.userId,
            feature: input.feature,
            operation: input.operation,
            templateKey: input.templateKey ?? null,
            templateVersion: input.templateVersion ?? null,
            requestedModel: input.requestedModel,
            keySource: input.keySource,
            transportProvider: input.transportProvider ?? 'OPENROUTER',
            status: 'PENDING',
            estimatedCostNanos: input.estimatedCostNanos,
            inputChars: input.inputChars ?? 0,
            inputBytes: input.inputBytes ?? 0,
            inputHash: input.inputHash ?? null,
            language: input.language ?? null,
          },
        });
      });
    } catch (err) {
      if (err instanceof AiException) {
        await rejected(err.code, err.message);
        if (this.hooks && input.workspaceId)
          await this.hooks.refused(
            input.workspaceId,
            err.code,
            err.getResponse() as Record<string, unknown>,
          );
      }
      throw err;
    }
  }

  /** Records a request refused before reservation (disabled, rate limited, invalid input). */
  async recordRejected(
    input: Pick<
      ReserveInput,
      'workspaceId' | 'userId' | 'feature' | 'operation' | 'requestedModel' | 'keySource'
    > & { code: string; message: string },
  ) {
    await this.prisma.aiRequest
      .create({
        data: {
          workspaceId: input.workspaceId,
          userId: input.userId,
          feature: input.feature,
          operation: input.operation,
          requestedModel: input.requestedModel,
          keySource: input.keySource,
          status: 'REJECTED',
          errorCode: input.code,
          errorMessage: input.message.slice(0, 500),
          completedAt: new Date(),
        },
      })
      .catch((err) => this.logger.warn(`AI rejection could not be recorded: ${err.message}`));
  }

  async complete(id: string, c: CompleteInput): Promise<AiRequest> {
    const row = await this.prisma.aiRequest.update({
      where: { id },
      data: {
        status: c.status,
        model: c.model ?? null,
        provider: c.provider ?? null,
        generationId: c.generationId ?? null,
        errorCode: c.errorCode ?? null,
        errorMessage: c.errorMessage ? c.errorMessage.slice(0, 500) : null,
        attempts: c.attempts ?? 0,
        fallbackUsed: c.fallbackUsed ?? false,
        cacheHit: c.cacheHit ?? false,
        promptTokens: c.promptTokens ?? 0,
        completionTokens: c.completionTokens ?? 0,
        reasoningTokens: c.reasoningTokens ?? 0,
        cachedTokens: c.cachedTokens ?? 0,
        audioSeconds: c.audioSeconds ?? 0,
        speechChars: c.speechChars ?? 0,
        costNanos: c.costNanos ?? 0n,
        costSource: c.costSource ?? 'NONE',
        latencyMs: c.latencyMs ?? null,
        queueMs: c.queueMs ?? null,
        promptMs: c.promptMs ?? null,
        completionMs: c.completionMs ?? null,
        providerTotalMs: c.providerTotalMs ?? null,
        ...(c.transportProvider ? { transportProvider: c.transportProvider } : {}),
        providerRequestId: c.providerRequestId ?? null,
        uncertainCostNanos: c.uncertainCostNanos ?? 0n,
        usageUncertain: c.usageUncertain ?? false,
        completedAt: new Date(),
      },
    });
    // Control center: credit debit (once per request) and budget/quota alerts; never fails the request
    if (this.hooks) await this.hooks.settle(id).catch(() => undefined);
    return row;
  }

  /**
   * Records one provider invocation. Idempotent: the (request, attempt number) pair is unique, so a repeated write
   * of the same attempt is ignored. Never throws: attribution must not fail the user's request.
   */
  async recordAttempt(a: AttemptInput): Promise<void> {
    try {
      const snap = await this.prisma.aiPriceSnapshot.findFirst({
        where: { modelId: a.model },
        orderBy: { capturedAt: 'desc' },
        select: { id: true },
      });
      await this.prisma.aiRequestAttempt.createMany({
        data: [
          {
            requestId: a.requestId,
            attemptNo: a.attemptNo,
            workspaceId: a.workspaceId,
            feature: a.feature,
            transportProvider: a.transportProvider,
            model: a.model,
            keySource: a.keySource,
            status: a.status,
            errorCode: a.errorCode ?? null,
            providerRequestId: a.providerRequestId ?? null,
            usageKnown: a.usageKnown,
            promptTokens: a.promptTokens ?? 0,
            completionTokens: a.completionTokens ?? 0,
            reasoningTokens: a.reasoningTokens ?? 0,
            cachedTokens: a.cachedTokens ?? 0,
            audioSeconds: a.audioSeconds ?? 0,
            speechChars: a.speechChars ?? 0,
            costNanos: a.costNanos ?? 0n,
            uncertainCostNanos: a.uncertainCostNanos ?? 0n,
            costSource: a.costSource ?? 'NONE',
            priceSnapshotId: snap?.id ?? null,
            latencyMs: a.latencyMs ?? null,
            queueMs: a.queueMs ?? null,
            promptMs: a.promptMs ?? null,
            completionMs: a.completionMs ?? null,
            providerTotalMs: a.providerTotalMs ?? null,
          },
        ],
        skipDuplicates: true,
      });
    } catch (err) {
      this.logger.warn(`AI attempt could not be recorded: ${(err as Error).message}`);
    }
  }

  /**
   * Replaces estimated costs with OpenRouter's recorded cost (generation stats) and releases abandoned rows.
   * Safe to run repeatedly; each row is updated at most once with an actual figure.
   */
  async reconcile(limit = 50): Promise<{ reconciled: number; abandoned: number }> {
    const abandoned = await this.prisma.aiRequest.updateMany({
      where: { status: 'PENDING', createdAt: { lt: new Date(Date.now() - ABANDONED_AFTER_MS) } },
      data: {
        status: 'FAILED',
        errorCode: 'ABANDONED',
        errorMessage: 'The request did not finish (server restart or crash).',
        completedAt: new Date(),
      },
    });
    const rows = await this.prisma.aiRequest.findMany({
      where: {
        costSource: 'ESTIMATED',
        // Generation stats exist only on OpenRouter; other providers' ids must never be sent there
        transportProvider: 'OPENROUTER',
        generationId: { not: null },
        createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    let reconciled = 0;
    for (const r of rows) {
      const key =
        r.keySource === 'WORKSPACE' && r.workspaceId
          ? await this.settings.workspaceKey(r.workspaceId)
          : (await this.settings.platformKey())?.apiKey;
      if (!key) continue;
      try {
        const g = await this.client.generation(key, r.generationId!);
        if (g.totalCostUsd === null) continue;
        await this.prisma.aiRequest.update({
          where: { id: r.id },
          data: {
            costNanos: usdToNanos(g.totalCostUsd),
            costSource: 'GENERATION',
            provider: r.provider || g.providerName,
          },
        });
        reconciled++;
      } catch {
        // Stats may not be ready yet; the next run tries again
      }
    }
    return { reconciled, abandoned: abandoned.count };
  }

  // ---- reporting ---------------------------------------------------------------------------------------------

  async usage(params: {
    workspaceId?: string;
    userId?: string;
    keySource?: AiKeySource;
    days: number;
  }) {
    const since = new Date(Date.now() - params.days * 86_400_000);
    const conds: Prisma.Sql[] = [Prisma.sql`created_at >= ${since}`];
    if (params.workspaceId) conds.push(Prisma.sql`workspace_id = ${params.workspaceId}`);
    if (params.userId) conds.push(Prisma.sql`user_id = ${params.userId}`);
    if (params.keySource) conds.push(Prisma.sql`key_source = ${params.keySource}`);
    const where = Prisma.join(conds, ' AND ');
    const [totals] = await this.prisma.$queryRaw<TotalsRow[]>`
      SELECT COUNT(*)::int AS requests,
        COUNT(*) FILTER (WHERE status = 'SUCCESS')::int AS succeeded,
        COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'CACHED')::int AS cached,
        COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
        COUNT(*) FILTER (WHERE fallback_used)::int AS fallbacks,
        COALESCE(SUM(cost_nanos), 0)::bigint AS cost_nanos,
        COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::bigint AS completion_tokens,
        COALESCE(SUM(audio_seconds), 0)::float AS audio_seconds,
        COALESCE(AVG(latency_ms) FILTER (WHERE status = 'SUCCESS'), 0)::int AS avg_latency_ms,
        COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE status = 'SUCCESS'), 0)::int AS p95_latency_ms
      FROM ai_requests WHERE ${where}`;
    const byDay = await this.prisma.$queryRaw<DayRow[]>`
      SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, COUNT(*)::int AS requests,
        COALESCE(SUM(cost_nanos), 0)::bigint AS cost_nanos, COALESCE(SUM(prompt_tokens + completion_tokens), 0)::bigint AS tokens,
        COALESCE(SUM(audio_seconds), 0)::float AS audio_seconds, COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed
      FROM ai_requests WHERE ${where} GROUP BY 1 ORDER BY 1`;
    const byFeature = await this.prisma.$queryRaw<FeatureRow[]>`
      SELECT feature, COUNT(*)::int AS requests, COALESCE(SUM(cost_nanos), 0)::bigint AS cost_nanos,
        COALESCE(SUM(prompt_tokens + completion_tokens), 0)::bigint AS tokens, COALESCE(SUM(audio_seconds), 0)::float AS audio_seconds
      FROM ai_requests WHERE ${where} GROUP BY 1 ORDER BY 3 DESC, 2 DESC LIMIT 50`;
    const byModel = await this.prisma.$queryRaw<ModelRow[]>`
      SELECT model, COUNT(*)::int AS requests, COALESCE(SUM(cost_nanos), 0)::bigint AS cost_nanos,
        COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens, COALESCE(SUM(completion_tokens), 0)::bigint AS completion_tokens,
        COALESCE(SUM(audio_seconds), 0)::float AS audio_seconds, COALESCE(AVG(latency_ms), 0)::int AS avg_latency_ms
      FROM ai_requests WHERE ${where} AND model IS NOT NULL GROUP BY 1 ORDER BY 3 DESC LIMIT 50`;
    return {
      days: params.days,
      totals: {
        requests: totals.requests,
        succeeded: totals.succeeded,
        failed: totals.failed,
        cached: totals.cached,
        rejected: totals.rejected,
        fallbacks: totals.fallbacks,
        costUsd: nanosToUsd(totals.cost_nanos),
        promptTokens: Number(totals.prompt_tokens),
        completionTokens: Number(totals.completion_tokens),
        audioSeconds: Number(totals.audio_seconds),
        avgLatencyMs: totals.avg_latency_ms,
        p95LatencyMs: totals.p95_latency_ms,
      },
      byDay: byDay.map((d) => ({
        day: d.day,
        requests: d.requests,
        failed: d.failed,
        costUsd: nanosToUsd(d.cost_nanos),
        tokens: Number(d.tokens),
        audioSeconds: Number(d.audio_seconds),
      })),
      byFeature: byFeature.map((f) => ({
        feature: f.feature,
        requests: f.requests,
        costUsd: nanosToUsd(f.cost_nanos),
        tokens: Number(f.tokens),
        audioSeconds: Number(f.audio_seconds),
      })),
      byModel: byModel.map((m) => ({
        model: m.model,
        requests: m.requests,
        costUsd: nanosToUsd(m.cost_nanos),
        promptTokens: Number(m.prompt_tokens),
        completionTokens: Number(m.completion_tokens),
        audioSeconds: Number(m.audio_seconds),
        avgLatencyMs: m.avg_latency_ms,
      })),
    };
  }

  async monthToDate(params: { workspaceId?: string; keySource?: AiKeySource }): Promise<number> {
    const conds: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (params.workspaceId) conds.push(Prisma.sql`workspace_id = ${params.workspaceId}`);
    if (params.keySource) conds.push(Prisma.sql`key_source = ${params.keySource}`);
    return nanosToUsd(await this.monthSpend(this.prisma, Prisma.join(conds, ' AND ')));
  }

  async listRequests(q: {
    workspaceId?: string;
    userId?: string;
    status?: string;
    feature?: string;
    model?: string;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.AiRequestWhereInput = {};
    if (q.workspaceId) where.workspaceId = q.workspaceId;
    if (q.userId) where.userId = q.userId;
    if (q.status) where.status = q.status;
    if (q.feature) where.feature = q.feature;
    if (q.model) where.model = q.model;
    const [items, total] = await Promise.all([
      this.prisma.aiRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.aiRequest.count({ where }),
    ]);
    return { items: items.map((r) => this.view(r)), total, page: q.page, pageSize: q.pageSize };
  }

  view(r: AiRequest) {
    return {
      id: r.id,
      workspaceId: r.workspaceId,
      userId: r.userId,
      feature: r.feature,
      operation: r.operation,
      templateKey: r.templateKey,
      templateVersion: r.templateVersion,
      requestedModel: r.requestedModel,
      model: r.model,
      provider: r.provider,
      keySource: r.keySource,
      status: r.status,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
      attempts: r.attempts,
      fallbackUsed: r.fallbackUsed,
      cacheHit: r.cacheHit,
      promptTokens: r.promptTokens,
      completionTokens: r.completionTokens,
      reasoningTokens: r.reasoningTokens,
      cachedTokens: r.cachedTokens,
      audioSeconds: r.audioSeconds,
      speechChars: r.speechChars,
      costUsd: nanosToUsd(r.costNanos),
      estimatedCostUsd: nanosToUsd(r.estimatedCostNanos),
      costSource: r.costSource,
      latencyMs: r.latencyMs,
      queueMs: r.queueMs,
      promptMs: r.promptMs,
      completionMs: r.completionMs,
      providerTotalMs: r.providerTotalMs,
      language: r.language,
      inputChars: r.inputChars,
      inputBytes: r.inputBytes,
      createdAt: r.createdAt,
      completedAt: r.completedAt,
    };
  }
}
