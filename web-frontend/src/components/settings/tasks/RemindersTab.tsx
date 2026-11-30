'use client';

import React, { useState, useEffect } from 'react';
import { Bell, MessageSquare, AlertTriangle, CheckCircle2, Plus, Trash2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  WorkspaceTaskSettingsBundle,
  ORIGIN_LABELS,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';

interface RemindersTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onUpdated: (bundle: WorkspaceTaskSettingsBundle, msg?: string) => void;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

export function RemindersTab({ workspaceId, bundle, onUpdated, onStatusChange }: RemindersTabProps) {
  const eff = bundle.effective;
  const canManage = bundle.capabilities?.canManageReminders ?? false;

  const [maxReminders, setMaxReminders] = useState<number>(eff.maxRemindersPerTask);
  const [defaultMode, setDefaultMode] = useState<'REMINDERS' | 'NO_REMINDER'>(eff.defaultReminderMode);
  const [intervals, setIntervals] = useState<number[]>(eff.defaultReminderIntervals);
  const [allowOverride, setAllowOverride] = useState<boolean>(eff.allowCreatorReminderOverride);
  const [smartSuggest, setSmartSuggest] = useState<boolean>(eff.reminderSmartSuggestEnabled);
  const [channels, setChannels] = useState<string[]>(eff.reminderChannels);
  const [customAmt, setCustomAmt] = useState('45');
  const [customUnit, setCustomUnit] = useState<'minutes' | 'hours' | 'days'>('minutes');
  const [estimate, setEstimate] = useState<any>(null);
  const [warningNotice, setWarningNotice] = useState<string | null>(null);

  useEffect(() => {
    setMaxReminders(bundle.effective.maxRemindersPerTask);
    setDefaultMode(bundle.effective.defaultReminderMode);
    setIntervals(bundle.effective.defaultReminderIntervals);
    setAllowOverride(bundle.effective.allowCreatorReminderOverride);
    setSmartSuggest(bundle.effective.reminderSmartSuggestEnabled);
    setChannels(bundle.effective.reminderChannels);
  }, [bundle]);

  useEffect(() => {
    taskSettingsApi.getWhatsAppEstimate(workspaceId).then(setEstimate).catch(() => null);
  }, [workspaceId, bundle]);

  const handleToggleInterval = (mins: number) => {
    if (!canManage || maxReminders === 0) return;
    setWarningNotice(null);
    if (intervals.includes(mins)) {
      setIntervals(intervals.filter((m) => m !== mins));
      return;
    }
    const combined = [...intervals, mins].sort((a, b) => a - b);
    if (combined.length > maxReminders) {
      setIntervals(combined.slice(0, maxReminders));
      setWarningNotice(
        `Maximum of ${maxReminders} reminder(s) allowed; retained the intervals closest to deadline.`,
      );
    } else {
      setIntervals(combined);
    }
  };

  const handleAddCustomInterval = () => {
    if (!canManage || maxReminders === 0) return;
    const raw = parseInt(customAmt, 10);
    if (!raw || raw <= 0) return;
    const mins = customUnit === 'days' ? raw * 1440 : customUnit === 'hours' ? raw * 60 : raw;
    if (mins > 43200) {
      setWarningNotice('Custom reminder interval cannot exceed 30 days (43,200 minutes).');
      return;
    }
    if (intervals.includes(mins)) {
      setWarningNotice('That reminder interval is already selected.');
      return;
    }
    handleToggleInterval(mins);
  };

  const handleSave = async () => {
    try {
      onStatusChange('saving');
      setWarningNotice(null);
      const res = await taskSettingsApi.updateReminders(workspaceId, {
        maxRemindersPerTask: maxReminders,
        defaultReminderMode: maxReminders === 0 ? 'NO_REMINDER' : defaultMode,
        defaultReminderIntervals: intervals,
        allowCreatorReminderOverride: allowOverride,
        reminderSmartSuggestEnabled: smartSuggest,
        reminderChannels: channels,
      });
      if (res.warnings?.length) {
        setWarningNotice(res.warnings.join(' '));
      }
      onUpdated(res.bundle, 'Reminder settings saved');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to save reminder settings');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-foreground">Task Reminders Configuration</h2>
            <Badge variant="outline" className="text-[10px]">
              {ORIGIN_LABELS[bundle.sources.maxRemindersPerTask]}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
            A reminder is a WhatsApp message sent to the people responsible for completing a task, including the
            assigned employee and eligible members of the assigned team. Task creators and watchers do not receive
            these reminders unless they are also responsible for completing the task.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={handleSave} className="shrink-0">
            Save Reminder Settings
          </Button>
        )}
      </div>

      {warningNotice && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600 dark:text-amber-400 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{warningNotice}</span>
        </div>
      )}

      {/* Maximum Reminders Per Task */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Maximum Reminders Allowed Per Task</h3>
            <p className="text-xs text-muted-foreground">
              Selecting 0 completely disables deadline reminders workspace-wide. Employees cannot exceed this limit.
            </p>
          </div>
          <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1">
            {[0, 1, 2, 3, 4, 5].map((num) => (
              <button
                key={num}
                type="button"
                disabled={!canManage}
                onClick={() => {
                  setMaxReminders(num);
                  if (num === 0) {
                    setDefaultMode('NO_REMINDER');
                    setIntervals([]);
                  } else if (intervals.length > num) {
                    setIntervals(intervals.slice(0, num));
                    setWarningNotice(`Limit reduced to ${num}; retained reminders closest to task deadline.`);
                  }
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  maxReminders === num
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                } ${!canManage ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                {num}
              </button>
            ))}
          </div>
        </div>

        {/* Default Reminder Mode */}
        <div className="pt-3 border-t border-border/60 grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={!canManage || maxReminders === 0}
            onClick={() => setDefaultMode('REMINDERS')}
            className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
              defaultMode === 'REMINDERS' && maxReminders > 0
                ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                : 'border-border bg-surface hover:bg-surface-hover'
            } ${maxReminders === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground">Reminders Enabled by Default</span>
              {defaultMode === 'REMINDERS' && maxReminders > 0 && (
                <CheckCircle2 className="w-4 h-4 text-primary" />
              )}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              New tasks with due dates automatically schedule workspace default reminder intervals.
            </p>
          </button>

          <button
            type="button"
            disabled={!canManage}
            onClick={() => setDefaultMode('NO_REMINDER')}
            className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
              defaultMode === 'NO_REMINDER' || maxReminders === 0
                ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                : 'border-border bg-surface hover:bg-surface-hover'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground">No Reminder by Default</span>
              {(defaultMode === 'NO_REMINDER' || maxReminders === 0) && (
                <CheckCircle2 className="w-4 h-4 text-primary" />
              )}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              New tasks start without reminders unless explicitly added during task creation.
            </p>
          </button>
        </div>
      </div>

      {/* Default Reminder Intervals */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Default Reminder Intervals</h3>
            <p className="text-xs text-muted-foreground">
              Choose up to {maxReminders} interval(s) before task deadline. Duplicate intervals are automatically prevented.
            </p>
          </div>
          <span className="text-xs font-semibold text-primary">
            {intervals.length} / {maxReminders} selected
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {bundle.reminderIntervalsCatalog.map((item) => {
            const selected = intervals.includes(item.minutes);
            return (
              <button
                key={item.key}
                type="button"
                disabled={!canManage || maxReminders === 0}
                onClick={() => handleToggleInterval(item.minutes)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition-all cursor-pointer ${
                  selected
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-surface border-border text-foreground hover:bg-surface-hover'
                } ${maxReminders === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Selected Custom / Active Intervals */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/60">
          <Input
            type="number"
            min="1"
            value={customAmt}
            onChange={(e) => setCustomAmt(e.target.value)}
            disabled={!canManage || maxReminders === 0}
            className="w-24 h-8 text-xs"
          />
          <select
            value={customUnit}
            onChange={(e) => setCustomUnit(e.target.value as any)}
            disabled={!canManage || maxReminders === 0}
            className="h-8 px-2.5 text-xs rounded-lg border border-border bg-input text-foreground"
          >
            <option value="minutes">Minutes before</option>
            <option value="hours">Hours before</option>
            <option value="days">Days before</option>
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canManage || maxReminders === 0}
            onClick={handleAddCustomInterval}
            className="h-8 text-xs gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add Custom Interval
          </Button>
        </div>

        {intervals.some((m) => !bundle.reminderIntervalsCatalog.some((c) => c.minutes === m)) && (
          <div className="flex flex-wrap gap-2 pt-1">
            {intervals
              .filter((m) => !bundle.reminderIntervalsCatalog.some((c) => c.minutes === m))
              .map((m) => (
                <Badge key={m} variant="secondary" className="gap-1.5 text-xs">
                  {m} min before
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setIntervals(intervals.filter((x) => x !== m))}
                      className="hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </Badge>
              ))}
          </div>
        )}
      </div>

      {/* Task Creator Override & Delivery Channels */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <label className="flex items-center justify-between gap-4 cursor-pointer">
          <div>
            <span className="text-sm font-semibold text-foreground block">
              Let people change reminders while creating a task
            </span>
            <span className="text-xs text-muted-foreground">
              When off, assignees and task creators cannot modify or remove workspace default reminders.
            </span>
          </div>
          <input
            type="checkbox"
            checked={allowOverride}
            disabled={!canManage}
            onChange={(e) => setAllowOverride(e.target.checked)}
            className="w-4 h-4 rounded border-border text-primary"
          />
        </label>

        <label className="flex items-center justify-between gap-4 pt-3 border-t border-border/60 cursor-pointer">
          <div className="flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-primary mt-0.5 shrink-0" />
            <div>
              <span className="text-sm font-semibold text-foreground block">
                Smart interval suggestions based on task deadline window
              </span>
              <span className="text-xs text-muted-foreground">
                Automatically picks valid intervals closer to the due date when a task is created with a short horizon.
              </span>
            </div>
          </div>
          <input
            type="checkbox"
            checked={smartSuggest}
            disabled={!canManage}
            onChange={(e) => setSmartSuggest(e.target.checked)}
            className="w-4 h-4 rounded border-border text-primary"
          />
        </label>

        <div className="pt-3 border-t border-border/60">
          <span className="text-xs font-semibold text-foreground block mb-2">Delivery Channels</span>
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'WHATSAPP', label: 'WhatsApp (IntellixAPI)' },
              { id: 'IN_APP', label: 'In-App Notifications' },
              { id: 'WEB_PUSH', label: 'Web Push' },
            ].map((ch) => {
              const active = channels.includes(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  disabled={!canManage}
                  onClick={() =>
                    setChannels(
                      active ? channels.filter((c) => c !== ch.id) : [...channels, ch.id],
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                    active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-muted-foreground'
                  }`}
                >
                  {ch.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Dynamic WhatsApp Estimator */}
      <div className="p-5 rounded-2xl border border-border bg-muted/20 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-foreground">Dynamic WhatsApp Usage Estimator</h3>
          </div>
          <Badge variant={estimate?.templateConfigured ? 'success' : 'warning'} className="text-[10px]">
            {estimate?.templateConfigured ? 'Template Configured' : 'Reminder Template Pending Config'}
          </Badge>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-card border border-border">
            <span className="text-muted-foreground block">Active Members</span>
            <span className="text-base font-bold text-foreground">{estimate?.activeMembersCount ?? '-'}</span>
          </div>
          <div className="p-3 rounded-xl bg-card border border-border">
            <span className="text-muted-foreground block">Open Tasks w/ Due Date</span>
            <span className="text-base font-bold text-foreground">{estimate?.activeTasksWithDueCount ?? '-'}</span>
          </div>
          <div className="p-3 rounded-xl bg-card border border-border">
            <span className="text-muted-foreground block">Queued WA Reminders</span>
            <span className="text-base font-bold text-foreground">{estimate?.pendingWhatsAppRemindersCount ?? '-'}</span>
          </div>
          <div className="p-3 rounded-xl bg-card border border-border">
            <span className="text-muted-foreground block">Est. Monthly Volume</span>
            <span className="text-base font-bold text-primary">{estimate?.estimatedMonthlyMessages ?? '-'} msgs</span>
          </div>
        </div>

        {!estimate?.templateConfigured && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Configure <code className="px-1 py-0.5 rounded bg-muted">INTELLIX_TASK_REMINDER_TEMPLATE</code> and{' '}
            <code className="px-1 py-0.5 rounded bg-muted">INTELLIX_ACCESS_TOKEN</code> in backend environment
            for live WhatsApp reminder dispatch. (Never uses OTP `authentication_template`.)
          </p>
        )}
      </div>
    </div>
  );
}
