'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  GitCompareArrows,
  RefreshCw,
  Users,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  WorkspaceWorkloadSummary,
  workloadApi,
} from '@/lib/api/workload.api';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Skeleton } from '@/components/ui/Skeleton';
import { humanize } from '@/lib/tasks/task-format';
import { cn } from '@/lib/utils';

const STATUS_BADGE: Record<string, BadgeProps['variant']> = {
  OVER_CAPACITY: 'destructive',
  UNDER_CAPACITY: 'outline',
  OPTIMAL: 'success',
  BALANCED: 'success',
};

export default function WorkloadPage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [data, setData] = useState<WorkspaceWorkloadSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadWorkload = useCallback(async () => {
    if (!activeWorkspaceId) {
      setData(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const res = await workloadApi.getWorkspaceWorkload(activeWorkspaceId);
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load team workload right now.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void loadWorkload();
  }, [loadWorkload, workspaceEpoch]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-primary-ink" aria-hidden="true" />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              Workload &amp; capacity
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Weekly capacity allocation based on standard 8h/day schedules and active assigned work.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadWorkload()}
          disabled={loading}
          className="shrink-0"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadWorkload()}>
            Retry
          </Button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading workload capacity">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
      ) : !data || data.members.length === 0 ? (
        <EmptyStatePanel
          variant="people"
          title="No capacity data available"
          description="Assign workspace members to scheduled tasks with effort estimates to monitor weekly capacity here."
        />
      ) : (
        <>
          {/* Rebalance suggestions */}
          {data.recommendations && data.recommendations.length > 0 && (
            <section
              aria-label="Rebalance suggestions"
              className="space-y-3 rounded-xl border border-border bg-surface p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitCompareArrows className="h-4 w-4 text-primary-ink" aria-hidden="true" />
                  <h2 className="text-[13px] font-medium text-foreground">
                    Rebalance suggestions
                  </h2>
                </div>
                <Badge variant="outline" className="tabular-nums">
                  {data.recommendations.length} suggested
                </Badge>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {data.recommendations.map((rec) => (
                  <div
                    key={rec.id}
                    className="space-y-2 rounded-lg border border-border-subtle bg-muted/40 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-foreground">
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {rec.taskKey}
                        </span>{' '}
                        {rec.taskTitle}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {Math.round(rec.estimatedMinutes / 60)}h effort
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                      <span className="font-medium text-destructive">
                        {rec.fromUserName} ({rec.fromUtilization}%)
                      </span>
                      <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="font-medium text-success">
                        {rec.toUserName} ({rec.toUtilization}%)
                      </span>
                    </div>

                    <p className="border-t border-border-subtle pt-1.5 text-[11px] text-muted-foreground">
                      {rec.explanation}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Member Capacity Ledger */}
          <section
            aria-label="Team member weekly capacity"
            className="overflow-hidden rounded-xl border border-border bg-surface"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3 text-xs">
              <span className="font-medium text-foreground">
                Team capacity ({data.members.length})
              </span>
              <span className="text-muted-foreground tabular-nums">
                Baseline: 40h / week
              </span>
            </div>

            <div className="divide-y divide-border-subtle">
              {data.members.map((member) => {
                const isOver = member.status === 'OVER_CAPACITY';
                const isUnder = member.status === 'UNDER_CAPACITY';
                const allocHours = Math.round(member.allocatedMinutes / 60);
                const capHours = Math.round(member.weeklyCapacityMinutes / 60);
                const clamped = Math.max(0, Math.min(member.utilizationRate, 100));

                return (
                  <div key={member.userId} className="space-y-2.5 p-4">
                    <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-foreground">
                            {member.displayName}
                          </span>
                          <Badge
                            variant={STATUS_BADGE[member.status] ?? 'secondary'}
                            className="tabular-nums"
                          >
                            {humanize(member.status)} · {member.utilizationRate}%
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          {member.departmentName || 'General workspace'} · {member.taskCount} active{' '}
                          {member.taskCount === 1 ? 'task' : 'tasks'}
                        </div>
                      </div>

                      <div className="font-mono text-xs text-muted-foreground tabular-nums">
                        {allocHours}h allocated / {capHours}h capacity
                      </div>
                    </div>

                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                      role="progressbar"
                      aria-valuenow={Math.round(member.utilizationRate)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${member.displayName} capacity utilization`}
                    >
                      <div
                        className={cn(
                          'h-full rounded-full transition-[width] duration-200 ease-unslop',
                          isOver ? 'bg-destructive' : isUnder ? 'bg-info' : 'bg-success',
                        )}
                        style={{ width: `${clamped}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
