'use client';

import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  TrendingUp,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Sparkles,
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
  const { activeWorkspaceId } = useWorkspace();
  const [range, setRange] = useState<'today' | 'week' | 'month' | 'quarter'>('month');
  const [analytics, setAnalytics] = useState<PersonalAnalytics | null>(null);
  const [insights, setInsights] = useState<OperationalInsight[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const [personalData, insightsData] = await Promise.all([
        analyticsApi.getMyAnalytics(activeWorkspaceId, range),
        analyticsApi.getOperationalInsights(activeWorkspaceId),
      ]);
      setAnalytics(personalData);
      setInsights(insightsData);
    } catch (err) {
      console.error('Failed to load analytics', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeWorkspaceId, range]);

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-primary/10 text-primary rounded-xl">
              <BarChart3 className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight">Analytics & Operational Insights</h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Real-time productivity telemetry, completion trends, and explainable bottleneck detection.
          </p>
        </div>

        {/* Date Filter & Refresh */}
        <div className="flex items-center gap-2 text-xs">
          <div className="bg-muted p-1 rounded-lg flex items-center gap-1">
            <button
              onClick={() => setRange('today')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors',
                range === 'today' ? 'bg-background shadow-xs font-semibold' : 'text-muted-foreground'
              )}
            >
              Today
            </button>
            <button
              onClick={() => setRange('week')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors',
                range === 'week' ? 'bg-background shadow-xs font-semibold' : 'text-muted-foreground'
              )}
            >
              This Week
            </button>
            <button
              onClick={() => setRange('month')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors',
                range === 'month' ? 'bg-background shadow-xs font-semibold' : 'text-muted-foreground'
              )}
            >
              This Month
            </button>
            <button
              onClick={() => setRange('quarter')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors',
                range === 'quarter' ? 'bg-background shadow-xs font-semibold' : 'text-muted-foreground'
              )}
            >
              Quarter
            </button>
          </div>
          <Button variant="outline" size="sm" onClick={loadData} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
          Aggregating telemetry...
        </div>
      ) : (
        <>
          {/* KPI Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="border border-border/80 bg-card rounded-2xl p-5 shadow-xs space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Total Allocated Tasks</span>
              <div className="text-2xl font-bold">{analytics?.totalTasks || 0}</div>
              <div className="text-[11px] text-muted-foreground flex items-center gap-1 pt-1">
                <span>{analytics?.activeCount || 0} active</span>
                <span>•</span>
                <span>{analytics?.completedCount || 0} done</span>
              </div>
            </div>

            <div className="border border-border/80 bg-card rounded-2xl p-5 shadow-xs space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Completion Rate</span>
              <div className="text-2xl font-bold text-emerald-600">
                {analytics?.completionRate !== null && analytics?.completionRate !== undefined
                  ? `${analytics.completionRate}%`
                  : 'N/A'}
              </div>
              <div className="w-full bg-muted rounded-full h-1.5 mt-2 overflow-hidden">
                <div
                  className="bg-emerald-500 h-full rounded-full transition-all"
                  style={{ width: `${Math.min(analytics?.completionRate || 0, 100)}%` }}
                />
              </div>
            </div>

            <div className="border border-border/80 bg-card rounded-2xl p-5 shadow-xs space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Time Logged</span>
              <div className="text-2xl font-bold">{analytics?.trackedHours || 0} hrs</div>
              <div className="text-[11px] text-muted-foreground pt-1">
                From authenticated timer entries
              </div>
            </div>

            <div className="border border-border/80 bg-card rounded-2xl p-5 shadow-xs space-y-1">
              <span className="text-xs text-muted-foreground font-medium">Overdue Exposure</span>
              <div className="text-2xl font-bold text-rose-600">
                {analytics?.overdueCount || 0}
              </div>
              <div className="text-[11px] text-muted-foreground pt-1">
                {analytics?.dueTodayCount || 0} tasks due today
              </div>
            </div>
          </div>

          {/* Operational Insights Section */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <h2 className="text-sm font-bold">Operational Insights & Bottlenecks</h2>
            </div>

            {insights.length === 0 ? (
              <div className="p-4 rounded-xl border border-border bg-card text-xs text-muted-foreground">
                All workflows operating within nominal tolerances. No active bottlenecks detected.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {insights.map((ins) => (
                  <div
                    key={ins.id}
                    className={cn(
                      'border rounded-xl p-4 space-y-2 text-xs shadow-xs',
                      ins.severity === 'CRITICAL'
                        ? 'border-rose-500/30 bg-rose-500/5'
                        : ins.severity === 'WARNING'
                        ? 'border-amber-500/30 bg-amber-500/5'
                        : 'border-blue-500/30 bg-blue-500/5'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{ins.title}</span>
                      <span
                        className={cn(
                          'text-[10px] font-bold px-2 py-0.5 rounded-full',
                          ins.severity === 'CRITICAL'
                            ? 'bg-rose-500/20 text-rose-600'
                            : ins.severity === 'WARNING'
                            ? 'bg-amber-500/20 text-amber-600'
                            : 'bg-blue-500/20 text-blue-600'
                        )}
                      >
                        {ins.count} items
                      </span>
                    </div>
                    <p className="text-muted-foreground text-[11px]">{ins.description}</p>
                    <div className="pt-2 border-t border-border/40 text-[11px] font-medium text-foreground flex items-center justify-between">
                      <span>💡 {ins.suggestedAction}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
