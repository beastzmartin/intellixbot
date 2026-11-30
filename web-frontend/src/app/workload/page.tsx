'use client';

import React, { useState, useEffect } from 'react';
import {
  Users,
  Clock,
  ArrowRight,
  Sparkles,
  Calendar,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  workloadApi,
  WorkspaceWorkloadSummary,
  MemberWorkload,
} from '@/lib/api/workload.api';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export default function WorkloadPage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [data, setData] = useState<WorkspaceWorkloadSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const loadWorkload = async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const res = await workloadApi.getWorkspaceWorkload(activeWorkspaceId);
      setData(res);
    } catch (err) {
      console.error('Failed to load workload', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkload();
  }, [activeWorkspaceId, workspaceEpoch]);

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-primary/10 text-primary rounded-xl">
              <Users className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight">Workload & Capacity Management</h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Standard 8h/day working calendars, real-time allocation bars, and intelligent rebalancing suggestions.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadWorkload} className="gap-1.5 text-xs">
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
          Calculating team capacities and allocated effort...
        </div>
      ) : (
        <>
          {/* Rebalance Recommendations Banner */}
          {data?.recommendations && data.recommendations.length > 0 && (
            <div className="p-4 border border-primary/30 bg-primary/5 rounded-2xl space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-primary">
                  Smart Rebalance Recommendations ({data.recommendations.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.recommendations.map((rec) => (
                  <div
                    key={rec.id}
                    className="p-3 bg-card border border-border rounded-xl text-xs space-y-1.5 shadow-xs"
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span>{rec.taskKey}: {rec.taskTitle}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {Math.round(rec.estimatedMinutes / 60)}h effort
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-muted-foreground text-[11px]">
                      <span className="text-rose-600 font-medium">{rec.fromUserName} ({rec.fromUtilization}%)</span>
                      <ArrowRight className="w-3 h-3" />
                      <span className="text-emerald-600 font-medium">{rec.toUserName} ({rec.toUtilization}%)</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground pt-1 border-t border-border/40">
                      {rec.explanation}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Member Capacity Heatmap */}
          <div className="border border-border/80 bg-card rounded-2xl overflow-hidden shadow-xs">
            <div className="p-4 border-b border-border font-semibold text-xs flex items-center justify-between">
              <span>Team Members Capacity (Weekly Basis)</span>
              <span className="text-muted-foreground font-normal">
                Standard: 40 hrs / week
              </span>
            </div>

            <div className="divide-y divide-border/60">
              {data?.members.map((member) => {
                const isOver = member.status === 'OVER_CAPACITY';
                const isUnder = member.status === 'UNDER_CAPACITY';
                const allocHours = Math.round(member.allocatedMinutes / 60);
                const capHours = Math.round(member.weeklyCapacityMinutes / 60);

                return (
                  <div key={member.userId} className="p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-xs">{member.displayName}</span>
                          <span
                            className={cn(
                              'text-[10px] font-semibold px-2 py-0.5 rounded-full',
                              isOver
                                ? 'bg-rose-500/10 text-rose-600'
                                : isUnder
                                ? 'bg-blue-500/10 text-blue-600'
                                : 'bg-emerald-500/10 text-emerald-600'
                            )}
                          >
                            {member.status.replace('_', ' ')} ({member.utilizationRate}%)
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {member.departmentName || 'General Workspace'} • {member.taskCount} active tasks
                        </div>
                      </div>

                      <div className="text-xs text-muted-foreground font-mono">
                        {allocHours}h allocated / {capHours}h cap
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          isOver ? 'bg-rose-500' : isUnder ? 'bg-blue-500' : 'bg-emerald-500'
                        )}
                        style={{ width: `${Math.min(member.utilizationRate, 100)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
