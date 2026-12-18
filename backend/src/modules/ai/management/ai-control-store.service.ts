import { Injectable } from '@nestjs/common';
import type { AiFeatureRoute, AiLimitPolicy } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  AiControlConfig,
  FeatureRoute,
  LimitRule,
  normalizeControlConfig,
  PolicyRule,
  RoutingProfile,
  SELECTION_STRATEGIES,
  SelectionStrategy,
} from './control.core';

const CONTROL_ID = 'platform';
const TTL_MS = 5_000;

const list = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const dec = (v: { toString(): string } | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v.toString());

export function toRoute(r: AiFeatureRoute): FeatureRoute {
  return {
    feature: r.feature,
    primaryModel: r.primaryModel,
    fallbackModels: list(r.fallbackModels),
    profile: (['ECONOMY', 'BALANCED', 'QUALITY'].includes(r.profile)
      ? r.profile
      : 'BALANCED') as RoutingProfile,
    selectionStrategy: (SELECTION_STRATEGIES.includes(r.selectionStrategy as never)
      ? r.selectionStrategy
      : 'PRIMARY_WITH_FALLBACK') as SelectionStrategy,
    maxPromptPerMillion: dec(r.maxPromptPerMillion),
    maxOutputPerMillion: dec(r.maxOutputPerMillion),
    maxOutputTokens: r.maxOutputTokens,
    providerOnly: list(r.providerOnly),
    providerIgnore: list(r.providerIgnore),
    temperature: dec(r.temperature),
    reasoningEffort: (['NONE', 'LOW', 'MEDIUM', 'HIGH'].includes(r.reasoningEffort || '')
      ? r.reasoningEffort
      : null) as FeatureRoute['reasoningEffort'],
    timeoutMs: r.timeoutMs,
    maxRetries: r.maxRetries,
    routingStrategy: (['AUTO', 'OPENROUTER', 'GROQ'].includes(r.routingStrategy || '')
      ? r.routingStrategy
      : null) as FeatureRoute['routingStrategy'],
    crossProviderFallback: r.crossProviderFallback ?? null,
    updatedAt: r.updatedAt ? r.updatedAt.toISOString() : undefined,
  };
}

export function toLimit(l: AiLimitPolicy): LimitRule {
  return {
    id: l.id,
    name: l.name,
    ownerType: l.ownerType as LimitRule['ownerType'],
    workspaceId: l.workspaceId,
    featureRule: l.featureRule,
    scopeType: l.scopeType as LimitRule['scopeType'],
    scopeId: l.scopeId,
    metric: l.metric as LimitRule['metric'],
    period: l.period as LimitRule['period'],
    perMember: l.perMember,
    resetAnchorDay: l.resetAnchorDay,
    limitValue: Number(l.limitValue.toString()),
    enforcement: l.enforcement as LimitRule['enforcement'],
    alertAtPct: l.alertAtPct,
    isActive: l.isActive,
  };
}

/**
 * Cached reads of control-center configuration. Platform-wide data (settings, platform rules, routes, model
 * overrides, current rate) is cached for a few seconds; anything changed through the admin services invalidates it.
 */
@Injectable()
export class AiControlStore {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(readonly prisma: PrismaService) {}

  invalidate() {
    this.cache.clear();
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
    const value = await load();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  config(): Promise<AiControlConfig> {
    return this.cached('config', async () => {
      const row = await this.prisma.aiControlSettings.findUnique({ where: { id: CONTROL_ID } });
      let raw: Record<string, unknown> = {};
      try {
        raw = JSON.parse(row?.configJson || '{}');
      } catch {
        raw = {};
      }
      return normalizeControlConfig(raw);
    });
  }

  async saveConfig(config: AiControlConfig, userId: string | null) {
    const json = JSON.stringify(config);
    await this.prisma.aiControlSettings.upsert({
      where: { id: CONTROL_ID },
      create: { id: CONTROL_ID, configJson: json, updatedBy: userId },
      update: { configJson: json, updatedBy: userId },
    });
    this.invalidate();
  }

  platformRules(): Promise<PolicyRule[]> {
    return this.cached('platformRules', async () =>
      (await this.prisma.aiFeaturePolicy.findMany({ where: { ownerType: 'PLATFORM' } })).map(
        (r) => ({
          id: r.id,
          featureRule: r.featureRule,
          scopeType: r.scopeType as PolicyRule['scopeType'],
          scopeId: r.scopeId,
          effect: r.effect as PolicyRule['effect'],
        }),
      ),
    );
  }

  /** Workspace rules are read fresh: they are few and a workspace admin expects a change to apply at once. */
  async workspaceRules(workspaceId: string): Promise<PolicyRule[]> {
    return (
      await this.prisma.aiFeaturePolicy.findMany({ where: { ownerType: 'WORKSPACE', workspaceId } })
    ).map((r) => ({
      id: r.id,
      featureRule: r.featureRule,
      scopeType: r.scopeType as PolicyRule['scopeType'],
      scopeId: r.scopeId,
      effect: r.effect as PolicyRule['effect'],
    }));
  }

  /** Active platform limits plus this workspace's own. */
  async limits(workspaceId: string): Promise<LimitRule[]> {
    const platform = await this.cached('platformLimits', async () =>
      (
        await this.prisma.aiLimitPolicy.findMany({
          where: { ownerType: 'PLATFORM', isActive: true },
        })
      ).map(toLimit),
    );
    const own = (
      await this.prisma.aiLimitPolicy.findMany({
        where: { ownerType: 'WORKSPACE', workspaceId, isActive: true },
      })
    ).map(toLimit);
    const { limitExemptions } = await this.config();
    return [...platform.filter((l) => !limitExemptions[l.id]?.includes(workspaceId)), ...own];
  }

  routes(): Promise<Map<string, FeatureRoute>> {
    return this.cached('routes', async () => {
      const rows = await this.prisma.aiFeatureRoute.findMany();
      return new Map(rows.map((r) => [r.feature, toRoute(r)]));
    });
  }

  overrides() {
    return this.cached('overrides', async () => {
      const rows = await this.prisma.aiModelOverride.findMany();
      return new Map(rows.map((r) => [r.modelId, r]));
    });
  }

  /** The USD → INR rate in force now (null when none was ever set). */
  currentRate(): Promise<{ rate: number; effectiveFrom: Date } | null> {
    return this.cached('rate', async () => {
      const r = await this.prisma.aiFxRate.findFirst({
        where: { quote: 'INR', effectiveFrom: { lte: new Date() } },
        orderBy: { effectiveFrom: 'desc' },
      });
      return r ? { rate: Number(r.rate.toString()), effectiveFrom: r.effectiveFrom } : null;
    });
  }

  /** Measured recent latency stats per model from successful provider attempts (last 7 days). */
  recentModelLatency(): Promise<
    Record<string, { sampleCount: number; medianMs: number; p95Ms: number }>
  > {
    return this.cached('modelLatency', async () => {
      const since = new Date(Date.now() - 7 * 86_400_000);
      const rows = await this.prisma.$queryRaw<
        Array<{ model: string; n: number; p50: number | null; p95: number | null }>
      >`
        SELECT model,
               COUNT(*)::int AS n,
               percentile_cont(0.50) WITHIN GROUP (ORDER BY latency_ms)::float8 AS p50,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::float8 AS p95
        FROM ai_request_attempts
        WHERE status = 'SUCCESS' AND latency_ms IS NOT NULL AND created_at >= ${since}
        GROUP BY model`;
      const out: Record<string, { sampleCount: number; medianMs: number; p95Ms: number }> = {};
      for (const r of rows) {
        if (r.p50 === null) continue;
        out[r.model] = {
          sampleCount: r.n,
          medianMs: Math.round(r.p50),
          p95Ms: Math.round(r.p95 ?? r.p50),
        };
      }
      return out;
    });
  }
}
