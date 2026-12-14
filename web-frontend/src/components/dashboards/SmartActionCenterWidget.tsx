'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BellOff,
  CheckCircle2,
  ExternalLink,
  LogIn,
  RotateCcw,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { TONE_CLASSES, type Tone } from '@/lib/ui/status-tokens';
import { queryCache } from '@/lib/data/query-cache';
import { tasksApi } from '@/lib/api/tasks.api';
import {
  dashboardsApi,
  type ActionPriorityCategory,
  type SmartActionCenterResponse,
  type SmartActionItem,
} from '@/lib/api/dashboards.api';
import { hrApi } from '@/lib/api/hr.api';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { cn } from '@/lib/utils';

/** "Overdue by 6 days - MEDIUM priority" reads as "Overdue by 6 days · Medium priority". */
function readableReason(reason: string): string {
  return reason
    .replace(/\s+-\s+/g, ' · ')
    .replace(/\b(URGENT|HIGH|MEDIUM|LOW)\b/g, (m) => m.charAt(0) + m.slice(1).toLowerCase());
}

const CATEGORY_META: Record<ActionPriorityCategory, { label: string; tone: Tone }> = {
  CRITICAL: { label: 'Critical', tone: 'danger' },
  HIGH_PRIORITY: { label: 'High priority', tone: 'warning' },
  DUE_TODAY: { label: 'Due today', tone: 'warning' },
  AWAITING_ACTION: { label: 'Awaiting', tone: 'accent' },
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  INFORMATIONAL: { label: 'Info', tone: 'neutral' },
};

const SOURCE_MODULE_META: Record<string, { label: string; tone: Tone }> = {
  TASKS: { label: 'Task', tone: 'accent' },
  CHECKLISTS: { label: 'Checklist', tone: 'info' },
  ATTENDANCE: { label: 'Attendance', tone: 'sky' as unknown as Tone },
  LEAVE: { label: 'Leave', tone: 'warning' },
  APPROVALS: { label: 'Approval', tone: 'warning' },
  PROJECTS: { label: 'Project', tone: 'info' },
};

function moduleTag(sourceModule: string): { label: string; tone: Tone } {
  const key = (sourceModule || '').toUpperCase();
  if (key === 'ATTENDANCE') return { label: 'Attendance', tone: 'info' };
  if (SOURCE_MODULE_META[key]) return SOURCE_MODULE_META[key];
  const normalized = key ? key.charAt(0) + key.slice(1).toLowerCase().replace(/_/g, ' ') : 'Item';
  return { label: normalized, tone: 'neutral' };
}

const TAB_TONE: Record<string, { pill: string; count: string; ring: string }> = {
  ALL: {
    pill: 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-400/20 dark:bg-indigo-400/10 dark:text-indigo-200',
    count: 'bg-indigo-100 dark:bg-indigo-400/20',
    ring: 'ring-indigo-500/40',
  },
  CRITICAL: {
    pill: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200',
    count: 'bg-rose-100 dark:bg-rose-400/20',
    ring: 'ring-rose-500/40',
  },
  DUE_TODAY: {
    pill: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200',
    count: 'bg-amber-100 dark:bg-amber-400/20',
    ring: 'ring-amber-500/40',
  },
  AWAITING_ACTION: {
    pill: 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-400/20 dark:bg-violet-400/10 dark:text-violet-200',
    count: 'bg-violet-100 dark:bg-violet-400/20',
    ring: 'ring-violet-500/40',
  },
  UPCOMING: {
    pill: 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200',
    count: 'bg-sky-100 dark:bg-sky-400/20',
    ring: 'ring-sky-500/40',
  },
};

export function SmartActionCenterWidget({
  data,
  workspaceId,
  config = {},
  onOpenTask,
  onMutated,
}: {
  data: SmartActionCenterResponse | null | undefined;
  workspaceId: string;
  config?: Record<string, any>;
  onOpenTask?: (taskId: string) => void;
  onMutated?: () => Promise<void> | void;
}) {
  const [selectedCategory, setSelectedCategory] = useState<string>(config.categoryFilter || 'ALL');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    },
    [],
  );

  const prefetchTask = useCallback(
    (taskId: string) => {
      if (!workspaceId || !taskId) return;
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = setTimeout(() => {
        queryCache
          .fetch([workspaceId, 'task', taskId], () => tasksApi.getTask(taskId), { staleMs: 15_000 })
          .catch(() => undefined);
      }, 180);
    },
    [workspaceId],
  );

  const completionGate = useTaskCompletionAction({
    onCompleted: () => void onMutated?.(),
    onTaskUpdated: () => void onMutated?.(),
    onOpenTaskDetail: (t) => onOpenTask?.(t.id),
    onError: (msg) => setFeedback(msg),
  });

  const maxItems = Number(config.maxItems || 6);
  const items = (data?.items || []).filter((it) => {
    if (selectedCategory === 'ALL') return true;
    if (selectedCategory === 'CRITICAL') {
      return it.category === 'CRITICAL' || it.category === 'HIGH_PRIORITY';
    }
    return it.category === selectedCategory;
  });

  const handleCompleteTask = async (item: SmartActionItem) => {
    setBusyKey(item.actionKey);
    setFeedback(null);
    await completionGate.attemptComplete({
      id: item.sourceResourceId,
      title: item.title,
      workspaceId,
    } as any);
    setBusyKey(null);
  };

  const handleCheckIn = async (item: SmartActionItem) => {
    try {
      setBusyKey(item.actionKey);
      setFeedback(null);
      await hrApi.checkIn(workspaceId);
      await onMutated?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Unable to check in.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleLeaveDecision = async (item: SmartActionItem, decision: 'approve' | 'reject') => {
    try {
      setBusyKey(item.actionKey);
      setFeedback(null);
      if (decision === 'approve') {
        await hrApi.approveLeaveRequest(workspaceId, item.sourceResourceId);
      } else {
        await hrApi.rejectLeaveRequest(workspaceId, item.sourceResourceId, 'Actioned from Smart Action Center');
      }
      await onMutated?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Leave decision failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSnooze = async (item: SmartActionItem, minutes = 120) => {
    try {
      setBusyKey(item.actionKey);
      setFeedback(null);
      await dashboardsApi.snoozeActionItem(workspaceId, item.actionKey, { minutes });
      await onMutated?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Unable to snooze alert.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDismiss = async (item: SmartActionItem) => {
    if (!item.canDismiss) return;
    try {
      setBusyKey(item.actionKey);
      setFeedback(null);
      await dashboardsApi.dismissActionItem(workspaceId, item.actionKey, item.category);
      await onMutated?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Critical required items cannot be dismissed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestoreAll = async () => {
    try {
      setBusyKey('__restore__');
      await dashboardsApi.restoreActionItems(workspaceId);
      await onMutated?.();
    } catch {
      // Soft fail
    } finally {
      setBusyKey(null);
    }
  };

  const counts = data?.countsByCategory || {
    CRITICAL: 0,
    HIGH_PRIORITY: 0,
    DUE_TODAY: 0,
    AWAITING_ACTION: 0,
    UPCOMING: 0,
    INFORMATIONAL: 0,
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:thin]"
          role="tablist"
          aria-label="Action center priority categories"
        >
          {[
            { key: 'ALL', label: 'All', count: data?.totalCount ?? 0 },
            { key: 'CRITICAL', label: 'Critical & high', count: counts.CRITICAL + counts.HIGH_PRIORITY },
            { key: 'DUE_TODAY', label: 'Due today', count: counts.DUE_TODAY },
            { key: 'AWAITING_ACTION', label: 'Awaiting', count: counts.AWAITING_ACTION },
            { key: 'UPCOMING', label: 'Upcoming', count: counts.UPCOMING },
          ].map((tab) => {
            const active = selectedCategory === tab.key;
            const tone = TAB_TONE[tab.key] || TAB_TONE.ALL;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(tab.key)}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-[box-shadow,filter,background-color] duration-150 hover:brightness-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:brightness-125 cursor-pointer',
                  tone.pill,
                  active && cn('font-semibold ring-2', tone.ring),
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums',
                    tone.count,
                  )}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {(data?.snoozedCount || 0) > 0 && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busyKey === '__restore__'}
            onClick={handleRestoreAll}
            className="h-7 gap-1 text-xs text-muted-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Restore {data?.snoozedCount} snoozed
          </Button>
        )}
      </div>

      {feedback && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning-ink">
          {feedback}
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-8 px-4 text-center space-y-1">
          <CheckCircle2 className="h-5 w-5 text-muted-foreground mx-auto" strokeWidth={1.5} />
          <p className="text-xs font-medium text-foreground">All caught up</p>
          <p className="text-xs text-muted-foreground">
            No critical, overdue, or awaiting items match your active filters.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border">
          {items.slice(0, maxItems).map((item) => {
            const meta = CATEGORY_META[item.category] || CATEGORY_META.INFORMATIONAL;
            const mod = moduleTag(item.sourceModule);
            const isBusy = busyKey === item.actionKey;
            const isTask = item.sourceModule === 'TASKS' || item.sourceModule === 'CHECKLISTS';
            const canPrefetchTask = isTask && item.sourceModule === 'TASKS' && Boolean(item.sourceResourceId);

            return (
              <li
                key={item.actionKey}
                onMouseEnter={canPrefetchTask ? () => prefetchTask(item.sourceResourceId) : undefined}
                onFocus={canPrefetchTask ? () => prefetchTask(item.sourceResourceId) : undefined}
                className="flex flex-col justify-between gap-3 px-3.5 py-3 transition-colors duration-150 hover:bg-surface-hover sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span
                    className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', TONE_CLASSES[meta.tone].dot)}
                    title={meta.label}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {isTask && onOpenTask ? (
                        <button
                          type="button"
                          data-row-open
                          onClick={() => onOpenTask(item.sourceResourceId)}
                          className="min-w-0 truncate rounded-sm text-left text-[13px] font-medium text-foreground hover:text-primary-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                        >
                          {item.title}
                        </button>
                      ) : (
                        <Link
                          href={item.destinationHref}
                          className="min-w-0 truncate text-[13px] font-medium text-foreground hover:text-primary-ink hover:underline"
                        >
                          {item.title}
                        </Link>
                      )}
                      <StatusPill tone={mod.tone} label={mod.label} className="shrink-0" />
                    </div>

                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className={cn(item.category === 'CRITICAL' && 'font-medium text-destructive-ink')}>
                        <span className="sr-only">{meta.label}: </span>
                        {readableReason(item.reason)}
                      </span>
                      {item.description && (
                        <>
                          <span aria-hidden>·</span>
                          <span className="truncate">{item.description.replace(/^Project:\s*/, '')}</span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {item.availableActions.includes('COMPLETE_TASK') && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => handleCompleteTask(item)}
                      className="h-7 px-2.5 text-xs gap-1"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      Complete
                    </Button>
                  )}

                  {item.availableActions.includes('CHECK_IN') && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => handleCheckIn(item)}
                      className="h-7 px-2.5 text-xs gap-1"
                    >
                      <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />
                      Check in
                    </Button>
                  )}

                  {item.availableActions.includes('APPROVE_LEAVE') && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => handleLeaveDecision(item, 'approve')}
                      className="h-7 px-2.5 text-xs"
                    >
                      Approve
                    </Button>
                  )}

                  {item.availableActions.includes('REJECT_LEAVE') && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => handleLeaveDecision(item, 'reject')}
                      className="h-7 px-2.5 text-xs"
                    >
                      Reject
                    </Button>
                  )}

                  {!(isTask && onOpenTask) && (
                    <Link href={item.destinationHref}>
                      <Button size="sm" variant="ghost" className="h-7 gap-1 px-2.5 text-xs">
                        <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                        Open
                      </Button>
                    </Link>
                  )}

                  {item.availableActions.includes('SNOOZE') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => handleSnooze(item, 120)}
                      title="Snooze alert for 2 hours"
                      aria-label="Snooze alert for 2 hours"
                      className="h-7 px-2 text-xs text-muted-foreground"
                    >
                      <BellOff className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </Button>
                  )}

                  {item.canDismiss && item.availableActions.includes('DISMISS') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => handleDismiss(item)}
                      title="Dismiss"
                      aria-label="Dismiss alert"
                      className="h-7 px-1.5 text-xs text-muted-foreground hover:text-destructive-ink"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {completionGate.renderGateModals()}
    </div>
  );
}
