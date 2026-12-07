'use client';

import React, { useEffect, useState } from 'react';
import { AlertOctagon, BarChart3, ShieldAlert } from 'lucide-react';
import { hrmsApi } from '@/lib/api/hrms.api';
import { Button } from '@/components/ui/Button';

export interface OverviewConflictsSettingsTabProps {
  workspaceId: string;
  analytics: any | null;
  conflicts: { counts?: { total: number; blocking: number; warnings: number }; blocking?: any[]; warnings?: any[] } | null;
  configData: { timezone?: string; config?: Record<string, any> } | null;
  canManage: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function OverviewConflictsSettingsTab({
  workspaceId,
  analytics,
  conflicts,
  configData,
  canManage,
  onRefresh,
  onNotify,
}: OverviewConflictsSettingsTabProps) {
  const [saving, setSaving] = useState(false);
  const [cfg, setCfg] = useState({
    minRestBetweenShiftsMinutes: 480,
    maxConsecutiveWorkingDays: 6,
    maxWeeklyScheduledMinutes: 2880,
    maxDailyScheduledMinutes: 720,
    allowEmployeeShiftSwap: true,
    requirePeerAcceptanceForSwap: true,
    swapExpiryHours: 72,
    requireScheduleAcknowledgment: false,
    conflictEnforcement: {
      overlap: 'BLOCK',
      leave: 'BLOCK',
      holiday: 'WARN',
      weeklyOff: 'WARN',
      restGap: 'WARN',
      consecutiveDays: 'WARN',
      maxHours: 'WARN',
      policyCompatibility: 'WARN',
      employmentWindow: 'BLOCK',
      overnightValidity: 'BLOCK',
    } as Record<string, string>,
  });

  useEffect(() => {
    const c = configData?.config;
    if (!c) return;
    setCfg({
      minRestBetweenShiftsMinutes: c.minRestBetweenShiftsMinutes ?? 480,
      maxConsecutiveWorkingDays: c.maxConsecutiveWorkingDays ?? 6,
      maxWeeklyScheduledMinutes: c.maxWeeklyScheduledMinutes ?? 2880,
      maxDailyScheduledMinutes: c.maxDailyScheduledMinutes ?? 720,
      allowEmployeeShiftSwap: c.allowEmployeeShiftSwap !== false,
      requirePeerAcceptanceForSwap: c.requirePeerAcceptanceForSwap !== false,
      swapExpiryHours: c.swapExpiryHours ?? 72,
      requireScheduleAcknowledgment: Boolean(c.requireScheduleAcknowledgment),
      conflictEnforcement: { ...cfg.conflictEnforcement, ...(c.conflictEnforcement || {}) },
    });
  }, [configData]);

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await hrmsApi.updateSchedulingConfig(workspaceId, cfg);
      onNotify('success', 'Scheduling compliance configuration saved.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not update scheduling config');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Analytics Metrics */}
      {analytics && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-xl border border-border bg-surface p-4">
              <p className="text-xs text-muted-foreground">Schedule Adherence</p>
              <p className="mt-1 text-2xl font-semibold text-foreground tabular-nums">{analytics.scheduleAdherenceRate}%</p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4">
              <p className="text-xs text-muted-foreground">Scheduled vs Actual Hrs</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                {analytics.scheduledHoursTotal}h / {analytics.actualWorkedHoursTotal}h
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4">
              <p className="text-xs text-muted-foreground">OT Forecast</p>
              <p className="mt-1 text-2xl font-semibold text-foreground tabular-nums">{analytics.overtimeForecastHours}h</p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4">
              <p className="text-xs text-muted-foreground">Unacknowledged</p>
              <p className="mt-1 text-2xl font-semibold text-amber-600 dark:text-amber-400 tabular-nums">{analytics.unacknowledgedCount}</p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4">
              <p className="text-xs text-muted-foreground">Swap Requests</p>
              <p className="mt-1 text-2xl font-semibold text-foreground tabular-nums">{analytics.swapRequestsCount}</p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-surface p-4 text-xs">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <BarChart3 className="h-4 w-4" /> Department Scheduling Breakdown
              </h3>
              <div className="space-y-2">
                {(analytics.departmentBreakdown || []).map((d: any) => (
                  <div key={d.name} className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                    <span className="font-medium text-foreground">{d.name}</span>
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {d.scheduled} scheduled · {d.leaves} leave · {d.unassigned} unassigned
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4 text-xs">
              <h3 className="mb-2 text-sm font-semibold text-foreground">Workload &amp; Night-Shift Fairness</h3>
              <div className="max-h-56 space-y-1.5 overflow-y-auto">
                {(analytics.workloadDistribution || []).map((w: any) => (
                  <div key={w.employeeId} className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-1.5">
                    <span className="truncate font-medium text-foreground">{w.fullName}</span>
                    <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                      {w.scheduledHours}h sched · {w.workedHours}h worked · {w.overnightShifts} night · {w.lateCount} late
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Conflict Center */}
      <div className="space-y-3 rounded-xl border border-border bg-surface p-4 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <AlertOctagon className="h-4 w-4 text-amber-500" /> Active Schedule Conflict Center ({conflicts?.counts?.total ?? 0})
          </h3>
          <span className="text-muted-foreground">
            Blocking: {conflicts?.counts?.blocking ?? 0} · Warnings: {conflicts?.counts?.warnings ?? 0}
          </span>
        </div>
        <div className="max-h-60 space-y-1.5 overflow-y-auto">
          {[...(conflicts?.blocking || []), ...(conflicts?.warnings || [])].map((c: any, idx: number) => (
            <div
              key={idx}
              className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2"
            >
              <div>
                <span className="font-semibold text-foreground">{c.employeeName}</span> ({c.dateKey}) —{' '}
                <span className="text-muted-foreground">{c.message}</span>
              </div>
              <span
                className={
                  c.severity === 'BLOCK'
                    ? 'rounded bg-red-500/10 px-2 py-0.5 font-semibold text-red-600 dark:text-red-400'
                    : 'rounded bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-600 dark:text-amber-400'
                }
              >
                {c.code}
              </span>
            </div>
          ))}
          {(conflicts?.counts?.total ?? 0) === 0 && (
            <p className="py-4 text-center text-muted-foreground">No active scheduling conflicts in this window.</p>
          )}
        </div>
      </div>

      {/* Compliance & Swap Settings */}
      <form onSubmit={saveConfig} className="space-y-4 rounded-xl border border-border bg-surface p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <ShieldAlert className="h-4 w-4" /> Scheduling Compliance, Rest &amp; Swap Controls
          </h3>
          {canManage && (
            <Button type="submit" size="sm" loading={saving}>
              Save Rules
            </Button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <label className="space-y-1">
            <span className="font-medium">Min rest between shifts (m)</span>
            <input
              type="number"
              disabled={!canManage}
              value={cfg.minRestBetweenShiftsMinutes}
              onChange={(e) => setCfg((p) => ({ ...p, minRestBetweenShiftsMinutes: Number(e.target.value) }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium">Max consecutive days</span>
            <input
              type="number"
              disabled={!canManage}
              value={cfg.maxConsecutiveWorkingDays}
              onChange={(e) => setCfg((p) => ({ ...p, maxConsecutiveWorkingDays: Number(e.target.value) }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium">Max weekly scheduled (m)</span>
            <input
              type="number"
              disabled={!canManage}
              value={cfg.maxWeeklyScheduledMinutes}
              onChange={(e) => setCfg((p) => ({ ...p, maxWeeklyScheduledMinutes: Number(e.target.value) }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium">Swap request expiry (h)</span>
            <input
              type="number"
              disabled={!canManage}
              value={cfg.swapExpiryHours}
              onChange={(e) => setCfg((p) => ({ ...p, swapExpiryHours: Number(e.target.value) }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={cfg.allowEmployeeShiftSwap}
              onChange={(e) => setCfg((p) => ({ ...p, allowEmployeeShiftSwap: e.target.checked }))}
            />
            Allow employee shift swap requests
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={cfg.requirePeerAcceptanceForSwap}
              onChange={(e) => setCfg((p) => ({ ...p, requirePeerAcceptanceForSwap: e.target.checked }))}
            />
            Require peer acceptance before manager swap approval
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={cfg.requireScheduleAcknowledgment}
              onChange={(e) => setCfg((p) => ({ ...p, requireScheduleAcknowledgment: e.target.checked }))}
            />
            Require schedule acknowledgment on publish
          </label>
        </div>

        <div className="grid gap-2 border-t border-border pt-3 sm:grid-cols-5">
          {Object.entries(cfg.conflictEnforcement).map(([ruleKey, mode]) => (
            <label key={ruleKey} className="space-y-1">
              <span className="text-[11px] font-medium capitalize text-muted-foreground">
                {ruleKey.replace(/([A-Z])/g, ' $1')}
              </span>
              <select
                disabled={!canManage}
                value={mode}
                onChange={(e) =>
                  setCfg((p) => ({
                    ...p,
                    conflictEnforcement: { ...p.conflictEnforcement, [ruleKey]: e.target.value },
                  }))
                }
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="BLOCK">BLOCK</option>
                <option value="WARN">WARN</option>
                <option value="OFF">OFF</option>
              </select>
            </label>
          ))}
        </div>
      </form>
    </div>
  );
}
