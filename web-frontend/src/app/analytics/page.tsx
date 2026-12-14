'use client';

import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  TrendingUp,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  analyticsApi,
  PersonalAnalytics,
  OperationalInsight,
} from '@/lib/api/analytics.api';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export default function AnalyticsPage() {
  const { activeWorkspace, activeWorkspaceId, hasPermission, isModuleEnabled, hasResolvedContext } = useWorkspace();
  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const canViewWorkspaceInsights =
    hasResolvedContext && !isPersonal && isModuleEnabled('reports') && hasPermission('analytics.read');
  const [tab, setTab] = useState<'personal' | 'workspace'>('personal');
  const [range, setRange] = useState<'today' | 'week' | 'month' | 'quarter'>('month');
  const [analytics, setAnalytics] = useState<PersonalAnalytics | null>(null);
  const [insights, setInsights] = useState<OperationalInsight[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canViewWorkspaceInsights && tab === 'workspace') {
      setTab('personal');
    }
  }, [canViewWorkspaceInsights, tab]);

  const loadData = async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      setError(null);
      const [personalData, insightsData] = await Promise.all([
        analyticsApi.getMyAnalytics(activeWorkspaceId, range),
        canViewWorkspaceInsights
          ? analyticsApi.getOperationalInsights(activeWorkspaceId).catch(() => [])
          : Promise.resolve([]),
      ]);
      setAnalytics(personalData);
      setInsights(insightsData);
    } catch (err: any) {
      setError(err?.message || 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [activeWorkspaceId, range, canViewWorkspaceInsights]);

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              {canViewWorkspaceInsights && tab === 'workspace'
                ? 'Workspace operational insights'
                : 'My productivity analytics'}
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {canViewWorkspaceInsights && tab === 'workspace'
              ? 'Workspace bottleneck telemetry and escalation checks across authorized scope.'
              : 'Your personal task throughput, on-time delivery, and tracked focus hours.'}
          </p>
        </div>

        {/* Date Filter & Refresh */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {canViewWorkspaceInsights && (
            <div className="bg-muted/70 border border-border p-0.5 rounded-lg flex items-center gap-0.5 mr-1">
              <button
                type="button"
                onClick={() => setTab('personal')}
                className={cn(
                  'px-2.5 py-1 rounded-md transition-colors duration-150',
                  tab === 'personal'
                    ? 'bg-surface text-foreground shadow-card font-medium'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                My stats
              </button>
              <button
                type="button"
                onClick={() => setTab('workspace')}
                className={cn(
                  'px-2.5 py-1 rounded-md transition-colors duration-150',
                  tab === 'workspace'
                    ? 'bg-surface text-foreground shadow-card font-medium'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Workspace insights
              </button>
            </div>
          )}
          <div className="bg-muted/70 border border-border p-0.5 rounded-lg flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setRange('today')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors duration-150',
                range === 'today'
                  ? 'bg-surface text-foreground shadow-card font-medium'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setRange('week')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors duration-150',
                range === 'week'
                  ? 'bg-surface text-foreground shadow-card font-medium'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              This week
            </button>
            <button
              type="button"
              onClick={() => setRange('month')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors duration-150',
                range === 'month'
                  ? 'bg-surface text-foreground shadow-card font-medium'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              This month
            </button>
            <button
              type="button"
              onClick={() => setRange('quarter')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors duration-150',
                range === 'quarter'
                  ? 'bg-surface text-foreground shadow-card font-medium'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Quarter
            </button>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            aria-label="Refresh analytics"
            title="Refresh analytics"
            className="gap-1.5 text-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
          Aggregating telemetry...
        </div>
      ) : canViewWorkspaceInsights && tab === 'workspace' ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
            <h2 className="text-sm font-medium text-foreground">
              Operational insights &amp; bottlenecks
            </h2>
          </div>

          {insights.length === 0 ? (
            <div className="p-4 rounded-xl border border-border bg-surface text-xs text-muted-foreground">
              All workflows operating within nominal tolerances. No active bottlenecks detected.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {insights.map((ins) => (
                <div
                  key={ins.id}
                  className="border border-border bg-surface rounded-xl p-4 space-y-2.5 text-xs shadow-card"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm text-foreground">{ins.title}</span>
                    <span
                      className={cn(
                        'text-[11px] font-medium px-1.5 py-0.5 rounded-md border tabular-nums shrink-0',
                        ins.severity === 'CRITICAL'
                          ? 'bg-destructive/10 text-destructive border-destructive/25'
                          : ins.severity === 'WARNING'
                            ? 'bg-warning/10 text-warning border-warning/25'
                            : 'bg-info/10 text-info border-info/25',
                      )}
                    >
                      {ins.count} items
                    </span>
                  </div>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    {ins.description}
                  </p>
                  <div className="pt-2 border-t border-border text-xs font-medium text-foreground flex items-center justify-between">
                    <span>{ins.suggestedAction}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Personal KPI Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="border border-border bg-surface rounded-xl p-4 shadow-card space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Total allocated tasks</span>
              <div className="text-2xl font-medium tabular-nums text-foreground">
                {analytics?.totalTasks || 0}
              </div>
              <div className="text-xs text-muted-foreground flex items-center gap-1.5 pt-1 tabular-nums">
                <span>{analytics?.activeCount || 0} active</span>
                <span aria-hidden="true">·</span>
                <span>{analytics?.completedCount || 0} done</span>
              </div>
            </div>

            <div className="border border-border bg-surface rounded-xl p-4 shadow-card space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Completion rate</span>
              <div className="text-2xl font-medium tabular-nums text-success">
                {analytics?.completionRate !== null && analytics?.completionRate !== undefined
                  ? `${analytics.completionRate}%`
                  : '—'}
              </div>
              <div className="w-full bg-muted rounded-full h-1.5 mt-2 overflow-hidden">
                <div
                  className="bg-success h-full rounded-full transition-[width] duration-150 ease-unslop"
                  style={{ width: `${Math.min(analytics?.completionRate || 0, 100)}%` }}
                />
              </div>
            </div>

            <div className="border border-border bg-surface rounded-xl p-4 shadow-card space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Time logged</span>
              <div className="text-2xl font-medium tabular-nums text-foreground">
                {analytics?.trackedHours || 0} hrs
              </div>
              <div className="text-xs text-muted-foreground pt-1">
                From verified timer entries
              </div>
            </div>

            <div className="border border-border bg-surface rounded-xl p-4 shadow-card space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Overdue exposure</span>
              <div
                className={cn(
                  'text-2xl font-medium tabular-nums',
                  (analytics?.overdueCount || 0) > 0 ? 'text-destructive' : 'text-foreground'
                )}
              >
                {analytics?.overdueCount || 0}
              </div>
              <div className="text-xs text-muted-foreground pt-1 tabular-nums">
                {analytics?.dueTodayCount || 0} tasks due today
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
