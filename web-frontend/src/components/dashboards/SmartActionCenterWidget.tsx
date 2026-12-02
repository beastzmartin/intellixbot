'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  BellOff,
  CheckCircle2,
  ExternalLink,
  Info,
  LogIn,
  RotateCcw,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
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

const CATEGORY_META: Record<
  ActionPriorityCategory,
  { label: string; badgeVariant: 'destructive' | 'warning' | 'default' | 'secondary'; dot: string }
> = {
  CRITICAL: { label: 'Critical', badgeVariant: 'destructive', dot: 'bg-destructive' },
  HIGH_PRIORITY: { label: 'High priority', badgeVariant: 'warning', dot: 'bg-warning' },
  DUE_TODAY: { label: 'Due today', badgeVariant: 'warning', dot: 'bg-warning' },
  AWAITING_ACTION: { label: 'Awaiting action', badgeVariant: 'default', dot: 'bg-primary' },
  UPCOMING: { label: 'Upcoming', badgeVariant: 'secondary', dot: 'bg-muted-foreground' },
  INFORMATIONAL: { label: 'Info', badgeVariant: 'secondary', dot: 'bg-muted-foreground' },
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
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/60 p-1 text-xs"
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
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(tab.key)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 cursor-pointer',
                  active
                    ? 'bg-surface text-foreground border border-border shadow-card'
                    : 'border border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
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
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-foreground">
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
        <ul className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border">
          {items.slice(0, maxItems).map((item) => {
            const meta = CATEGORY_META[item.category] || CATEGORY_META.INFORMATIONAL;
            const isBusy = busyKey === item.actionKey;
            const isTask = item.sourceModule === 'TASKS' || item.sourceModule === 'CHECKLISTS';

            return (
              <li
                key={item.actionKey}
                className="flex flex-col justify-between gap-3 px-3.5 py-3 transition-colors duration-150 hover:bg-surface-hover sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', meta.dot)} title={meta.label} aria-hidden />
                <div className="min-w-0 flex-1 space-y-0.5">

                  {isTask && onOpenTask ? (
                    <button
                      type="button"
                      onClick={() => onOpenTask(item.sourceResourceId)}
                      className="text-left text-[13px] font-medium text-foreground hover:text-primary-ink hover:underline block truncate cursor-pointer"
                    >
                      {item.title}
                    </button>
                  ) : (
                    <Link
                      href={item.destinationHref}
                      className="text-[13px] font-medium text-foreground hover:text-primary-ink hover:underline block truncate"
                    >
                      {item.title}
                    </Link>
                  )}

                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span className={cn(item.category === 'CRITICAL' && 'text-destructive')}>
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
                      className="h-7 px-1.5 text-xs text-muted-foreground hover:text-destructive"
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
