import { Injectable, Logger } from '@nestjs/common';

export interface DashboardTelemetrySnapshot {
  totalRequests: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number | null;
  authDenials: number;
  filterScopeDenials: number;
  layoutSaves: number;
  layoutConflicts: number;
  actionCenterMutations: number;
  slowQueries: number;
  failures: number;
  p95DurationMs: number | null;
  avgDurationMs: number | null;
  recordedAt: string;
}

/**
 * Rolling structured telemetry collector tracking real dashboard requests,
 * cache efficiency, authorization denials, and latency percentiles without fabricating metrics.
 */
@Injectable()
export class DashboardTelemetryService {
  private readonly logger = new Logger(DashboardTelemetryService.name);
  private totalRequests = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private authDenials = 0;
  private filterScopeDenials = 0;
  private layoutSaves = 0;
  private layoutConflicts = 0;
  private actionCenterMutations = 0;
  private slowQueries = 0;
  private failures = 0;
  private readonly recentDurations: number[] = [];
  private readonly MAX_SAMPLES = 250;

  recordOverviewRequest(params: {
    workspaceId: string;
    userId: string;
    perspective: string;
    durationMs: number;
    cacheHit: boolean;
  }) {
    this.totalRequests++;
    if (params.cacheHit) this.cacheHits++;
    else this.cacheMisses++;

    this.recentDurations.push(params.durationMs);
    if (this.recentDurations.length > this.MAX_SAMPLES) {
      this.recentDurations.shift();
    }

    if (params.durationMs > 250) {
      this.slowQueries++;
      this.logger.warn(
        `[SLOW_DASHBOARD] workspace=${params.workspaceId} perspective=${params.perspective} duration=${params.durationMs}ms cacheHit=${params.cacheHit}`,
      );
    }
  }

  recordAuthDenial(reason: string, workspaceId: string, userId: string) {
    this.authDenials++;
    if (reason === 'FILTER_SCOPE_FORBIDDEN') this.filterScopeDenials++;
    this.logger.warn(
      `[AUTH_DENIED] reason=${reason} workspace=${workspaceId} user=${userId}`,
    );
  }

  recordLayoutSave(conflict = false) {
    if (conflict) this.layoutConflicts++;
    else this.layoutSaves++;
  }

  recordActionCenterMutation() {
    this.actionCenterMutations++;
  }

  recordFailure() {
    this.failures++;
  }

  getSnapshot(): DashboardTelemetrySnapshot {
    const sorted = [...this.recentDurations].sort((a, b) => a - b);
    const p95 =
      sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : null;
    const avg =
      sorted.length > 0
        ? Math.round((sorted.reduce((s, v) => s + v, 0) / sorted.length) * 10) / 10
        : null;
    const totalLookups = this.cacheHits + this.cacheMisses;
    return {
      totalRequests: this.totalRequests,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      cacheHitRate: totalLookups > 0 ? Math.round((this.cacheHits / totalLookups) * 1000) / 10 : null,
      authDenials: this.authDenials,
      filterScopeDenials: this.filterScopeDenials,
      layoutSaves: this.layoutSaves,
      layoutConflicts: this.layoutConflicts,
      actionCenterMutations: this.actionCenterMutations,
      slowQueries: this.slowQueries,
      failures: this.failures,
      p95DurationMs: p95,
      avgDurationMs: avg,
      recordedAt: new Date().toISOString(),
    };
  }
}
