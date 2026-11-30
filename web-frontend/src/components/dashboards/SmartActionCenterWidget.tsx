'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BellOff,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  Info,
  LogIn,
  RotateCcw,
  Sparkles,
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
import { tasksApi } from '@/lib/api/tasks.api';
import { hrApi } from '@/lib/api/hr.api';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { cn } from '@/lib/utils';

const CATEGORY_META: Record<
  ActionPriorityCategory,
  { label: string; badgeVariant: 'destructive' | 'warning' | 'default' | 'secondary' }
> = {
  CRITICAL: { label: 'Critical', badgeVariant: 'destructive' },
  HIGH_PRIORITY: { label: 'High Priority', badgeVariant: 'warning' },
  DUE_TODAY: { label: 'Due Today', badgeVariant: 'warning' },
  AWAITING_ACTION: { label: 'Awaiting Action', badgeVariant: 'default' },
  UPCOMING: { label: 'Upcoming', badgeVariant: 'secondary' },
  INFORMATIONAL: { label: 'Info', badgeVariant: 'secondary' },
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
      {/* Category Switcher + Snoozed Restore */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]" role="tablist" aria-label="Action Center priority categories">
          {[
            { key: 'ALL', label: `All (${data?.totalCount ?? 0})` },
            { key: 'CRITICAL', label: `Critical & High (${counts.CRITICAL + counts.HIGH_PRIORITY})` },
            { key: 'DUE_TODAY', label: `Due Today (${counts.DUE_TODAY})` },
            { key: 'AWAITING_ACTION', label: `Awaiting (${counts.AWAITING_ACTION})` },
            { key: 'UPCOMING', label: `Upcoming (${counts.UPCOMING})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selectedCategory === tab.key}
              onClick={() => setSelectedCategory(tab.key)}
              className={cn(
                'px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer',
                selectedCategory === tab.key
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {(data?.snoozedCount || 0) > 0 && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busyKey === '__restore__'}
            onClick={handleRestoreAll}
            className="h-7 gap-1 text-[11px] text-muted-foreground"
          >
            <RotateCcw className="h-3 w-3" />
            Restore {data?.snoozedCount} snoozed
          </Button>
        )}
      </div>

      {feedback && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
          {feedback}
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-7 px-4 text-center space-y-1">
          <Sparkles className="h-5 w-5 text-emerald-500 mx-auto" />
          <p className="text-xs font-bold text-foreground">All caught up in Action Center</p>
          <p className="text-[11px] text-muted-foreground">
            No critical, overdue, or awaiting items match your active filters.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {items.slice(0, maxItems).map((item) => {
            const meta = CATEGORY_META[item.category] || CATEGORY_META.INFORMATIONAL;
            const isBusy = busyKey === item.actionKey;
            const isTask = item.sourceModule === 'TASKS' || item.sourceModule === 'CHECKLISTS';

            return (
              <div
                key={item.actionKey}
                className={cn(
                  'rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors',
                  item.category === 'CRITICAL'
                    ? 'border-rose-500/30 bg-rose-500/5'
                    : item.category === 'AWAITING_ACTION' || item.category === 'DUE_TODAY'
                      ? 'border-amber-500/25 bg-amber-500/5'
                      : 'border-border bg-background/60',
                )}
              >
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={meta.badgeVariant} className="text-[10px] gap-1">
                      {item.category === 'CRITICAL' ? (
                        <Flame className="h-2.5 w-2.5" />
                      ) : item.category === 'INFORMATIONAL' ? (
                        <Info className="h-2.5 w-2.5" />
                      ) : (
                        <AlertTriangle className="h-2.5 w-2.5" />
                      )}
                      {meta.label}
                    </Badge>
                    <span className="text-[10px] font-mono uppercase text-muted-foreground">
                      {item.sourceModule.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[10px] font-semibold text-primary">
                      {item.reason}
                    </span>
                  </div>

                  {isTask && onOpenTask ? (
                    <button
                      type="button"
                      onClick={() => onOpenTask(item.sourceResourceId)}
                      className="text-left text-xs font-bold text-foreground hover:text-primary hover:underline block truncate cursor-pointer"
                    >
                      {item.title}
                    </button>
                  ) : (
                    <Link
                      href={item.destinationHref}
                      className="text-xs font-bold text-foreground hover:text-primary hover:underline block truncate"
                    >
                      {item.title}
                    </Link>
                  )}

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate">{item.description}</span>
                    {item.deadline && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium shrink-0">
                        <Clock className="h-3 w-3" />
                        {new Date(item.deadline).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {item.availableActions.includes('COMPLETE_TASK') && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => handleCompleteTask(item)}
                      className="h-7 px-2 text-[11px] gap-1"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Complete
                    </Button>
                  )}

                  {item.availableActions.includes('CHECK_IN') && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => handleCheckIn(item)}
                      className="h-7 px-2 text-[11px] gap-1"
                    >
                      <LogIn className="h-3 w-3" />
                      Check In
                    </Button>
                  )}

                  {item.availableActions.includes('APPROVE_LEAVE') && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => handleLeaveDecision(item, 'approve')}
                      className="h-7 px-2 text-[11px]"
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
                      className="h-7 px-2 text-[11px]"
                    >
                      Reject
                    </Button>
                  )}

                  {isTask && onOpenTask ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onOpenTask(item.sourceResourceId)}
                      className="h-7 px-2 text-[11px] gap-1"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Open
                    </Button>
                  ) : (
                    <Link href={item.destinationHref}>
                      <Button size="sm" variant="outline" className="h-7 px-2 text-[11px] gap-1">
                        <ExternalLink className="h-3 w-3" />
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
                      title="Snooze alert for 2 hours (does not change due date)"
                      className="h-7 px-2 text-[11px] text-muted-foreground"
                    >
                      <BellOff className="h-3 w-3" />
                    </Button>
                  )}

                  {item.canDismiss && item.availableActions.includes('DISMISS') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => handleDismiss(item)}
                      title="Dismiss informational alert"
                      className="h-7 px-1.5 text-[11px] text-muted-foreground hover:text-rose-500"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {completionGate.renderGateModals()}
    </div>
  );
}
