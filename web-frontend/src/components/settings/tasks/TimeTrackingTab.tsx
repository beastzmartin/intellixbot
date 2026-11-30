'use client';

import React, { useState, useEffect } from 'react';
import { Timer, Plus, Pause, Play, Trash2, Clock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import {
  WorkspaceTaskSettingsBundle,
  TaskTimeTrackingRule,
  ORIGIN_LABELS,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { projectsApi } from '@/lib/api/projects.api';

interface TimeTrackingTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onUpdated: (bundle: WorkspaceTaskSettingsBundle, msg?: string) => void;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

export function TimeTrackingTab({ workspaceId, bundle, onUpdated, onStatusChange }: TimeTrackingTabProps) {
  const canManage = bundle.capabilities?.canManageTimeTracking ?? false;
  const eff = bundle.effective;

  const [enabled, setEnabled] = useState(eff.timeTrackingEnabled);
  const [autoStart, setAutoStart] = useState(eff.autoStartTimerOnInProgress);
  const [allowSimultaneous, setAllowSimultaneous] = useState(eff.allowSimultaneousTimers);
  const [autoPause, setAutoPause] = useState(eff.autoPauseRunningTimers);
  const [requireEstimate, setRequireEstimate] = useState(eff.requireEstimateForAutoTrack);
  const [requireApprovalManual, setRequireApprovalManual] = useState(eff.requireApprovalForManualEdits);
  const [pct1, setPct1] = useState(eff.timeAlertPercent1);
  const [pct2, setPct2] = useState(eff.timeAlertPercent2);
  const [alertExceeded, setAlertExceeded] = useState(eff.timeAlertOnExceeded);

  const [rules, setRules] = useState<TaskTimeTrackingRule[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);

  const [showRuleModal, setShowRuleModal] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [applyToType, setApplyToType] = useState<TaskTimeTrackingRule['applyToType']>('WORKSPACE');
  const [targetId, setTargetId] = useState('');
  const [targetValue, setTargetValue] = useState('');
  const [durationMode, setDurationMode] = useState<'ONGOING' | 'FIXED_PERIOD'>('ONGOING');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveUntil, setEffectiveUntil] = useState('');
  const [isBillableDefault, setIsBillableDefault] = useState(true);

  useEffect(() => {
    setEnabled(bundle.effective.timeTrackingEnabled);
    setAutoStart(bundle.effective.autoStartTimerOnInProgress);
    setAllowSimultaneous(bundle.effective.allowSimultaneousTimers);
    setAutoPause(bundle.effective.autoPauseRunningTimers);
    setRequireEstimate(bundle.effective.requireEstimateForAutoTrack);
    setRequireApprovalManual(bundle.effective.requireApprovalForManualEdits);
    setPct1(bundle.effective.timeAlertPercent1);
    setPct2(bundle.effective.timeAlertPercent2);
    setAlertExceeded(bundle.effective.timeAlertOnExceeded);
  }, [bundle]);

  const loadRules = async () => {
    const [ruleList, depts, projs, mems] = await Promise.all([
      taskSettingsApi.listTimeTrackingRules(workspaceId).catch(() => []),
      workspacesApi.getDepartments(workspaceId).catch(() => []),
      projectsApi.getProjects(workspaceId).catch(() => []),
      workspacesApi.getMembers(workspaceId).catch(() => []),
    ]);
    setRules(ruleList);
    setDepartments(depts);
    setProjects(projs);
    setMembers(mems);
  };

  useEffect(() => {
    loadRules();
  }, [workspaceId]);

  const handleSavePolicy = async () => {
    try {
      onStatusChange('saving');
      const updated = await taskSettingsApi.updateTimeTracking(workspaceId, {
        timeTrackingEnabled: enabled,
        autoStartTimerOnInProgress: autoStart,
        allowSimultaneousTimers: allowSimultaneous,
        autoPauseRunningTimers: autoPause,
        requireEstimateForAutoTrack: requireEstimate,
        requireApprovalForManualEdits: requireApprovalManual,
        timeAlertPercent1: Number(pct1),
        timeAlertPercent2: Number(pct2),
        timeAlertOnExceeded: alertExceeded,
      });
      onUpdated(updated, 'Time tracking policy saved');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to save time tracking settings');
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) return;
    let targetLabel = 'Entire Workspace';
    if (applyToType === 'DEPARTMENT') {
      targetLabel = departments.find((d) => d.id === targetId)?.name || 'Department';
    } else if (applyToType === 'PROJECT') {
      targetLabel = projects.find((p) => p.id === targetId)?.name || 'Project';
    } else if (applyToType === 'EMPLOYEE') {
      targetLabel = members.find((m) => m.userId === targetId)?.user?.displayName || 'Employee';
    } else if (applyToType === 'TASK_TYPE' || applyToType === 'PRIORITY') {
      targetLabel = targetValue || applyToType;
    }

    try {
      onStatusChange('saving');
      await taskSettingsApi.createTimeTrackingRule(workspaceId, {
        name: ruleName.trim(),
        applyToType,
        targetId: ['DEPARTMENT', 'PROJECT', 'EMPLOYEE'].includes(applyToType) ? targetId || null : null,
        targetValue: ['TASK_TYPE', 'PRIORITY'].includes(applyToType) ? targetValue || null : null,
        targetLabel,
        durationMode,
        effectiveFrom: effectiveFrom ? new Date(effectiveFrom).toISOString() : undefined,
        effectiveUntil:
          durationMode === 'FIXED_PERIOD' && effectiveUntil
            ? new Date(effectiveUntil).toISOString()
            : undefined,
        isBillableDefault,
      });
      setShowRuleModal(false);
      setRuleName('');
      await loadRules();
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to create rule');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-foreground">Automatic Time Tracking & Rules</h2>
            <Badge variant="outline" className="text-[10px]">
              {ORIGIN_LABELS[bundle.sources.autoStartTimerOnInProgress]}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Automatically track task effort when tasks enter In Progress. Task time logs remain logically separate from HR Attendance hours.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={handleSavePolicy}>
            Save Time Policy
          </Button>
        )}
      </div>

      {/* Policy Controls */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-3 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            { label: 'Enable task time tracking workspace-wide', checked: enabled, set: setEnabled },
            { label: 'Auto-start timer when a task moves to In Progress', checked: autoStart, set: setAutoStart },
            { label: 'Allow simultaneous timers across multiple tasks', checked: allowSimultaneous, set: setAllowSimultaneous },
            { label: 'Auto-pause previous running timer when starting a new one', checked: autoPause, set: setAutoPause },
            { label: 'Require estimated minutes before auto-tracking starts', checked: requireEstimate, set: setRequireEstimate },
            { label: 'Require manager approval for manual time log edits', checked: requireApprovalManual, set: setRequireApprovalManual },
          ].map((item) => (
            <label key={item.label} className="flex items-center justify-between p-3 rounded-xl border border-border bg-surface cursor-pointer">
              <span className="font-medium text-foreground pr-2">{item.label}</span>
              <input
                type="checkbox"
                checked={item.checked}
                disabled={!canManage}
                onChange={(e) => item.set(e.target.checked)}
                className="w-4 h-4 rounded border-border text-primary"
              />
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-3 border-t border-border/60">
          <div className="flex items-center gap-2">
            <span className="font-semibold">Alert 1 (%)</span>
            <Input
              type="number"
              min="10"
              max="100"
              value={pct1}
              disabled={!canManage}
              onChange={(e) => setPct1(parseInt(e.target.value, 10) || 75)}
              className="w-16 h-7 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="font-semibold">Alert 2 (%)</span>
            <Input
              type="number"
              min="10"
              max="200"
              value={pct2}
              disabled={!canManage}
              onChange={(e) => setPct2(parseInt(e.target.value, 10) || 100)}
              className="w-16 h-7 text-xs"
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={alertExceeded}
              disabled={!canManage}
              onChange={(e) => setAlertExceeded(e.target.checked)}
            />
            <span>Notify assignees & owner when logged time exceeds estimate</span>
          </label>
        </div>
      </div>

      {/* Tracking Rules Table */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Timer className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-bold text-foreground">Tracking Rules</h3>
          </div>
          {canManage && (
            <Button size="sm" variant="outline" onClick={() => setShowRuleModal(true)} className="text-xs gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Add Tracking Rule
            </Button>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/40 text-muted-foreground border-b border-border">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Apply To</th>
                <th className="py-2.5 px-3 font-semibold">Target</th>
                <th className="py-2.5 px-3 font-semibold">From</th>
                <th className="py-2.5 px-3 font-semibold">Duration</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rules.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-muted-foreground">
                    <Clock className="w-6 h-6 mx-auto mb-2 opacity-60" />
                    No rules yet. Add a rule to start tracking time.
                  </td>
                </tr>
              ) : (
                rules.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/20">
                    <td className="py-2.5 px-3 font-semibold text-foreground">{r.applyToType}</td>
                    <td className="py-2.5 px-3">{r.targetLabel || r.name}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">
                      {r.effectiveFrom ? new Date(r.effectiveFrom).toLocaleDateString() : 'Immediate'}
                    </td>
                    <td className="py-2.5 px-3">
                      {r.durationMode === 'ONGOING'
                        ? 'Ongoing'
                        : `Until ${r.effectiveUntil ? new Date(r.effectiveUntil).toLocaleDateString() : '-'}`}
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge
                        variant={
                          (r.effectiveStatus || r.status) === 'ACTIVE'
                            ? 'success'
                            : (r.effectiveStatus || r.status) === 'PAUSED'
                              ? 'warning'
                              : 'secondary'
                        }
                        className="text-[10px]"
                      >
                        {r.effectiveStatus || r.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {canManage && (
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0"
                            onClick={async () => {
                              await taskSettingsApi.updateTimeTrackingRule(r.id, {
                                overrideStatus: r.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE',
                              });
                              loadRules();
                            }}
                          >
                            {r.status === 'ACTIVE' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0 text-rose-500"
                            onClick={async () => {
                              await taskSettingsApi.deleteTimeTrackingRule(r.id);
                              loadRules();
                            }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Tracking Rule Dialog */}
      <Dialog open={showRuleModal} onOpenChange={(o) => !o && setShowRuleModal(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Automatic Time Tracking Rule</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateRule} className="space-y-3 text-xs">
            <Input
              label="Rule Name"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder="e.g., Auto-Track Client Delivery Projects"
              required
            />
            <div>
              <label className="font-semibold block mb-1">Apply To</label>
              <select
                value={applyToType}
                onChange={(e) => {
                  setApplyToType(e.target.value as any);
                  setTargetId('');
                  setTargetValue('');
                }}
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="WORKSPACE">Entire Workspace</option>
                <option value="DEPARTMENT">Specific Department</option>
                <option value="PROJECT">Specific Project</option>
                <option value="EMPLOYEE">Specific Employee</option>
                <option value="TASK_TYPE">Task Type</option>
                <option value="PRIORITY">Task Priority</option>
              </select>
            </div>

            {applyToType === 'DEPARTMENT' && (
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}

            {applyToType === 'PROJECT' && (
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select project...</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}

            {applyToType === 'EMPLOYEE' && (
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select employee...</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.user.displayName || m.user.phoneNumber}
                  </option>
                ))}
              </select>
            )}

            {applyToType === 'PRIORITY' && (
              <select
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select priority...</option>
                {['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}

            {applyToType === 'TASK_TYPE' && (
              <select
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select task type...</option>
                {['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Duration</label>
                <select
                  value={durationMode}
                  onChange={(e) => setDurationMode(e.target.value as any)}
                  className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
                >
                  <option value="ONGOING">Ongoing</option>
                  <option value="FIXED_PERIOD">Fixed Period</option>
                </select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Start Date</label>
                <input
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
                />
              </div>
            </div>

            {durationMode === 'FIXED_PERIOD' && (
              <div>
                <label className="font-semibold block mb-1">End Date</label>
                <input
                  type="date"
                  required
                  value={effectiveUntil}
                  onChange={(e) => setEffectiveUntil(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
                />
              </div>
            )}

            <label className="flex items-center gap-2 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={isBillableDefault}
                onChange={(e) => setIsBillableDefault(e.target.checked)}
              />
              <span>Mark auto-tracked entries as Billable by default</span>
            </label>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setShowRuleModal(false)}>
                Cancel
              </Button>
              <Button type="submit">Save Rule</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
