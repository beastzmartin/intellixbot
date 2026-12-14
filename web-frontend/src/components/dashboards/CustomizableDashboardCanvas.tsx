'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlarmClock,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  CreditCard,
  FileCheck2,
  Flag,
  FolderKanban,
  Globe,
  GripVertical,
  Lightbulb,
  LogIn,
  LogOut,
  ShieldAlert,
  Sliders,
  Square,
  Target,
  Timer,
  Trash2,
  TrendingUp,
  UserCheck,
  Users,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Avatar } from '@/components/ui/Avatar';
import { Tooltip } from '@/components/ui/Tooltip';
import { AvatarStack } from '@/components/workspace-ui/AvatarStack';
import { DueLabel } from '@/components/workspace-ui/DueLabel';
import { ProgressBar } from '@/components/workspace-ui/ProgressBar';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { queryCache } from '@/lib/data/query-cache';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  TONE_CLASSES,
  completionTone,
  priorityToken,
  projectHealthToken,
  type Tone,
} from '@/lib/ui/status-tokens';
import { cn } from '@/lib/utils';
import type {
  DashboardOverviewQuery,
  DashboardOverviewResponse,
  DashboardWidgetPlacement,
  WidgetColSpan,
  WidgetRegistryDescriptor,
} from '@/lib/api/dashboards.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { hrApi } from '@/lib/api/hr.api';
import { notificationsApi } from '@/lib/api/notifications.api';
import {
  DashboardKpiCard,
  DashboardKpiCards,
  DashboardKpiGrid,
} from './DashboardKpiCards';
import {
  DashboardSection,
  DashboardUnavailableBanner,
} from './DashboardWidgetShell';
import {
  AttendanceDailyTrendBars,
  DistributionDonut,
  HorizontalComparisonBars,
  ProjectHealthPill,
  VelocityTrendChart,
} from './DashboardCharts';
import { SmartActionCenterWidget } from './SmartActionCenterWidget';
import { CommandCenterKpisWidget, DeviceAndPayrollHealthWidget } from '@/components/attendance/command-center';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';

const LAVENDER_TAG =
  'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-400/20 dark:bg-violet-400/10 dark:text-violet-200';

const PRIORITY_PILL: Record<string, string> = {
  URGENT: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200',
  HIGH: 'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-400/20 dark:bg-orange-400/10 dark:text-orange-200',
  MEDIUM: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200',
  LOW: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-400/20 dark:bg-slate-400/10 dark:text-slate-300',
};

function formatDurationSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatTimerClock(sec: number): string {
  const total = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatCheckInTime(iso: string | null | undefined, timeZone = 'UTC'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timeZone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }
}

const COLSPAN_CLASS: Record<WidgetColSpan, string> = {
  4: 'col-span-12 md:col-span-6 lg:col-span-4',
  6: 'col-span-12 lg:col-span-6',
  8: 'col-span-12 lg:col-span-8',
  12: 'col-span-12',
};

const ATTENDANCE_STATUS_TONE: Record<string, { label: string; tone: Tone }> = {
  PRESENT: { label: 'Present', tone: 'success' },
  ON_TIME: { label: 'On time', tone: 'success' },
  LATE: { label: 'Late', tone: 'danger' },
  ABSENT: { label: 'Absent', tone: 'danger' },
  ON_LEAVE: { label: 'On leave', tone: 'info' },
  HALF_DAY: { label: 'Half day', tone: 'warning' },
  NOT_CHECKED_IN: { label: 'Not checked in', tone: 'neutral' },
};

const LOAD_BAND_TONE: Record<string, { label: string; tone: Tone }> = {
  HIGH: { label: 'High', tone: 'danger' },
  BUSY: { label: 'Busy', tone: 'warning' },
  BALANCED: { label: 'Balanced', tone: 'success' },
  FREE: { label: 'Free', tone: 'info' },
};

function WidgetTaskRow({
  task,
  timezone,
  onOpenTask,
  onPrefetch,
  onToggleComplete,
  reasonLabel,
}: {
  task: any;
  timezone?: string | null;
  onOpenTask: (taskId: string) => void;
  onPrefetch?: (taskId: string) => void;
  onToggleComplete?: (task: any) => Promise<boolean>;
  reasonLabel?: string;
}) {
  const [pending, setPending] = useState<boolean | null>(null);
  const serverDone = (task.status?.category || '').toUpperCase() === 'DONE';
  const done = pending ?? serverDone;
  const prioKey = (task.priority || 'NONE').toUpperCase();
  const prio = priorityToken(prioKey);
  const isOverdue = !done && Boolean(task.dueDate) && new Date(task.dueDate).getTime() < Date.now();
  const people = (task.assignments || []).map((a: any) => ({
    id: a.userId || a.id,
    name: a.user?.displayName || a.displayName || 'Member',
    avatarUrl: a.user?.avatarUrl ?? a.avatarUrl ?? null,
  }));

  useEffect(() => {
    if (pending !== null && pending === serverDone) {
      setPending(null);
    }
  }, [pending, serverDone]);

  const handleToggle = async () => {
    if (!onToggleComplete || pending !== null) return;
    const target = !serverDone;
    setPending(target);
    const ended = await onToggleComplete(task).catch(() => serverDone);
    if (ended !== target) setPending(null);
  };

  return (
    <div
      onMouseEnter={() => onPrefetch?.(task.id)}
      onFocus={() => onPrefetch?.(task.id)}
      className={cn(
        'group relative flex min-h-[50px] items-center justify-between gap-3 px-4 py-2 transition-colors duration-150 hover:bg-surface-hover focus-within:bg-surface-hover',
        isOverdue && 'shadow-[inset_2px_0_0_rgb(var(--destructive-rgb))]',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {onToggleComplete ? (
          <button
            type="button"
            onClick={handleToggle}
            aria-pressed={done}
            aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
            className={cn(
              'relative z-10 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
              done
                ? 'border-success bg-success text-success-foreground'
                : 'border-border-strong hover:border-primary',
            )}
          >
            {done && <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden />}
          </button>
        ) : (
          <span
            aria-hidden="true"
            className={cn('h-2 w-2 shrink-0 rounded-full', TONE_CLASSES[prio.tone].dot)}
          />
        )}

        <div className={cn('min-w-0 flex-1 transition-opacity duration-200', done && 'opacity-60')}>
          <div className="flex min-w-0 items-center gap-2">
            {prio.tone !== 'neutral' && (
              <span
                title={`${prio.label} priority`}
                aria-label={`${prio.label} priority`}
                className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TONE_CLASSES[prio.tone].dot)}
              />
            )}
            <button
              type="button"
              data-row-open
              onClick={() => onOpenTask(task.id)}
              className="min-w-0 truncate rounded-sm text-left text-[13px] font-medium text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring cursor-pointer"
            >
              <span className={cn(done && 'text-muted-foreground line-through decoration-muted-foreground/60')}>
                {task.title}
              </span>
            </button>
            {task.taskKey && (
              <span className="hidden shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
                {task.taskKey}
              </span>
            )}
          </div>
          {(task.project?.name || reasonLabel) && (
            <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              {task.project?.name && (
                <span
                  className={cn(
                    'inline-block max-w-[160px] truncate rounded-full border px-2 py-0 text-[11px] font-medium',
                    LAVENDER_TAG,
                  )}
                >
                  {task.project.name}
                </span>
              )}
              {reasonLabel && (
                <span className="truncate text-[11px] font-medium text-primary-ink">{reasonLabel}</span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="relative z-10 flex shrink-0 items-center gap-2.5 text-xs">
        <DueLabel
          dueDate={task.dueDate}
          statusCategory={done ? 'DONE' : task.status?.category}
          timeZone={task.dueTimezone || timezone}
          className="hidden sm:inline-flex"
        />
        {people.length > 0 && <AvatarStack people={people} max={2} className="hidden md:inline-flex" />}
        {prioKey !== 'NONE' && (
          <span
            className={cn(
              'inline-flex h-5 items-center gap-1 rounded-full border px-2 text-[11px] font-medium',
              PRIORITY_PILL[prioKey] || TONE_CLASSES.neutral.pill,
            )}
          >
            {prio.label}
          </span>
        )}
      </div>
    </div>
  );
}

function LiveTimerCard({
  activeTimer,
  busy,
  onStop,
}: {
  activeTimer: any;
  busy: boolean;
  onStop: () => Promise<void>;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!activeTimer?.startedAt || typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeTimer?.startedAt]);

  const elapsedSec = activeTimer?.startedAt
    ? Math.max(0, Math.floor((nowMs - new Date(activeTimer.startedAt).getTime()) / 1000))
    : 0;

  return (
    <div className="p-3 rounded-[14px] border border-primary/25 bg-primary/10 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-primary shrink-0" aria-hidden="true" />
          <p className="font-medium text-primary-ink">Active timer</p>
          {activeTimer.startedAt && (
            <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
              {formatTimerClock(elapsedSec)}
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate font-medium text-foreground">{activeTimer.task?.title}</p>
      </div>
      <Button
        size="sm"
        variant="destructive"
        disabled={busy}
        onClick={onStop}
        className="h-7 px-2.5 text-xs gap-1 shrink-0"
      >
        <Square className="h-3 w-3" strokeWidth={1.5} /> Stop
      </Button>
    </div>
  );
}

export function CustomizableDashboardCanvas({
  layout,
  availableWidgets,
  overview,
  workspaceId,
  editMode,
  activeFilters,
  onOpenTask,
  onRefresh,
  onReorder,
  onResize,
  onRemove,
  onConfigure,
}: {
  layout: DashboardWidgetPlacement[];
  availableWidgets: WidgetRegistryDescriptor[];
  overview: DashboardOverviewResponse;
  workspaceId: string;
  editMode: boolean;
  activeFilters: DashboardOverviewQuery;
  onOpenTask: (taskId: string) => void;
  onRefresh: () => Promise<void> | void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onResize: (instanceId: string, colSpan: WidgetColSpan) => void;
  onRemove: (instanceId: string) => void;
  onConfigure: (placement: DashboardWidgetPlacement) => void;
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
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
    onCompleted: () => void onRefresh(),
    onTaskUpdated: () => void onRefresh(),
    onOpenTaskDetail: (t) => onOpenTask(t.id),
  });

  const gateRef = useRef(completionGate);
  gateRef.current = completionGate;

  const handleToggleTaskGate = useCallback(async (t: any): Promise<boolean> => {
    const wasDone = (t.status?.category || '').toUpperCase() === 'DONE';
    const updated = wasDone
      ? await gateRef.current.attemptReopen(t)
      : await gateRef.current.attemptComplete(t);
    if (!updated) return wasDone;
    return (updated.status?.category || '').toUpperCase() === 'DONE';
  }, []);

  const descriptorMap = new Map(availableWidgets.map((w) => [w.id, w]));

  const hasNonDateTaskFilter = Boolean(
    activeFilters.priority || activeFilters.status || activeFilters.search,
  );

  return (
    <div
      className={cn(
        'grid grid-cols-12 gap-4',
        editMode && 'rounded-[14px] border border-dashed border-border-strong bg-muted/20 p-3',
      )}
    >
      {layout.map((placement, idx) => {
        const descriptor = descriptorMap.get(placement.widgetId);
        const minSpan = descriptor?.minColSpan ?? 4;
        const maxSpan = descriptor?.maxColSpan ?? 12;
        const allowedSpans = ([4, 6, 8, 12] as WidgetColSpan[]).filter(
          (sp) => sp >= minSpan && sp <= maxSpan,
        );
        const filterMismatchHint =
          hasNonDateTaskFilter &&
          descriptor &&
          descriptor.supportedFilters.length > 0 &&
          !descriptor.supportedFilters.includes('priority')
            ? 'Fixed operational scope (unaffected by priority filter)'
            : undefined;

        return (
          <div
            key={placement.instanceId}
            data-widget-id={placement.widgetId}
            draggable={editMode}
            onDragStart={(e) => {
              if (!editMode) return;
              setDragIndex(idx);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!editMode) return;
              e.preventDefault();
              if (dragOverIndex !== idx) setDragOverIndex(idx);
            }}
            onDrop={(e) => {
              if (!editMode) return;
              e.preventDefault();
              if (dragIndex !== null && dragIndex !== idx) {
                onReorder(dragIndex, idx);
              }
              setDragIndex(null);
              setDragOverIndex(null);
            }}
            onDragEnd={() => {
              setDragIndex(null);
              setDragOverIndex(null);
            }}
            className={cn(
              COLSPAN_CLASS[placement.colSpan] || 'col-span-12',
              'relative flex flex-col',
              editMode && 'rounded-[14px] border border-border bg-surface p-2 shadow-card',
              editMode && dragOverIndex === idx && 'ring-2 ring-primary bg-primary/5',
            )}
          >
            {editMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 mb-2 rounded-lg bg-muted/70 border border-border text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GripVertical className="h-3.5 w-3.5 text-muted-foreground cursor-grab shrink-0" strokeWidth={1.5} />
                  <span className="font-medium text-foreground truncate">
                    {placement.title || descriptor?.title || placement.widgetId}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onReorder(idx, idx - 1)}
                    aria-label={`Move ${placement.title || placement.widgetId} earlier`}
                    className="p-1 rounded-md hover:bg-surface disabled:opacity-40 cursor-pointer text-muted-foreground hover:text-foreground"
                    title="Move left / up"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === layout.length - 1}
                    onClick={() => onReorder(idx, idx + 1)}
                    aria-label={`Move ${placement.title || placement.widgetId} later`}
                    className="p-1 rounded-md hover:bg-surface disabled:opacity-40 cursor-pointer text-muted-foreground hover:text-foreground"
                    title="Move right / down"
                  >
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>

                  {allowedSpans.length > 1 && (
                    <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5 ml-1">
                      {allowedSpans.map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => onResize(placement.instanceId, sp)}
                          className={cn(
                            'px-1.5 py-0.5 rounded text-[11px] font-medium cursor-pointer transition-colors duration-150',
                            placement.colSpan === sp
                              ? 'bg-primary/10 text-primary-ink font-semibold'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                          title={`Width ${sp}/12`}
                        >
                          {sp === 4 ? 'S' : sp === 6 ? 'M' : sp === 8 ? 'L' : 'Full'}
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => onConfigure(placement)}
                    aria-label={`Configure ${placement.title || placement.widgetId}`}
                    className="p-1 rounded-md hover:bg-surface text-muted-foreground hover:text-foreground cursor-pointer ml-1"
                    title="Configure widget"
                  >
                    <Sliders className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemove(placement.instanceId)}
                    aria-label={`Remove ${placement.title || placement.widgetId}`}
                    className="p-1 rounded-md hover:bg-destructive/10 text-muted-foreground hover:text-destructive-ink cursor-pointer"
                    title="Remove widget"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            )}

            <div className={cn('flex-1', editMode && 'pointer-events-none select-none opacity-85')}>
              <RenderedDashboardWidget
                placement={placement}
                descriptor={descriptor}
                overview={overview}
                workspaceId={workspaceId}
                filterHint={filterMismatchHint}
                onOpenTask={onOpenTask}
                onPrefetchTask={prefetchTask}
                onRefresh={onRefresh}
                onToggleTaskGate={handleToggleTaskGate}
              />
            </div>
          </div>
        );
      })}
      {completionGate.renderGateModals()}
    </div>
  );
}

function RenderedDashboardWidget({
  placement,
  overview,
  workspaceId,
  filterHint,
  onOpenTask,
  onPrefetchTask,
  onRefresh,
  onToggleTaskGate,
}: {
  placement: DashboardWidgetPlacement;
  descriptor?: WidgetRegistryDescriptor;
  overview: DashboardOverviewResponse;
  workspaceId: string;
  filterHint?: string;
  onOpenTask: (taskId: string) => void;
  onPrefetchTask: (taskId: string) => void;
  onRefresh: () => Promise<void> | void;
  onToggleTaskGate: (t: any) => Promise<boolean>;
}) {
  const { hasPermission } = useWorkspace();
  const s = overview.summary || {};
  const sec = overview.sections || {};
  const charts = overview.charts || {};
  const cfg = placement.config || {};
  const customTitle = placement.title;
  const wsTimezone = overview.workspaceMeta?.timezone || 'UTC';
  const canCompleteTasks = hasPermission('task.complete');

  const [queueTab, setQueueTab] = useState<string>(cfg.defaultQueue || 'assigned');
  const [teamTab, setTeamTab] = useState<string>(cfg.defaultQueue || 'assignedToTeam');
  const [busyId, setBusyId] = useState<string | null>(null);

  switch (placement.widgetId) {
    case 'smart_action_center':
      return (
        <DashboardSection
          widgetId="smart_action_center"
          title={customTitle || 'Action center'}
          description="Priority actions across workspace modules"
          icon={Zap}
          badgeText={sec.actionCenter?.totalCount ?? 0}
        >
          <SmartActionCenterWidget
            data={sec.actionCenter}
            workspaceId={workspaceId}
            config={cfg}
            onOpenTask={onOpenTask}
            onMutated={onRefresh}
          />
        </DashboardSection>
      );

    case 'workspace_kpis':
    case 'admin_governance_kpis': {
      const isOwner = overview.perspective === 'OWNER_OVERVIEW';
      return (
        <DashboardKpiCards
          columns={6}
          ariaLabel="Workspace KPI summary"
          items={[
            {
              key: 'total_tasks',
              label: 'Total Tasks',
              value: s.totalTasks ?? 0,
              hint: `${s.completedTasks ?? 0} done · ${s.inProgressTasks ?? 0} active`,
              pill: 'Tasks',
              accent: 'indigo',
              href: '/my-tasks',
            },
            {
              key: 'overdue_tasks',
              label: 'Overdue tasks',
              value: s.overdueTasks ?? 0,
              hint: `${s.dueTodayTasks ?? 0} due today · all dates`,
              pill: s.overdueTasks > 0 ? 'Needs attention' : 'On track',
              accent: s.overdueTasks > 0 ? 'rose' : 'emerald',
              watermark: AlarmClock,
              href: '/overdue',
            },
            {
              key: 'active_projects',
              label: 'Active Projects',
              value: s.activeProjects ?? 0,
              hint: `${s.totalProjects ?? 0} total`,
              pill: 'Portfolio',
              accent: 'sky',
              watermark: FolderKanban,
              href: '/projects',
            },
            {
              key: 'completion_rate',
              label: 'Completion rate',
              value:
                s.completionRate !== null && s.completionRate !== undefined
                  ? `${s.completionRate}%`
                  : null,
              unavailableLabel: '—',
              hint:
                s.onTimeCompletionRate !== null && s.onTimeCompletionRate !== undefined
                  ? `${s.onTimeCompletionRate}% on-time`
                  : 'No dated completions',
              pill: 'Velocity',
              accent: 'emerald',
              href: '/reports',
            },
            {
              key: 'active_members',
              label: isOwner ? 'Active Employees' : 'Active Members',
              value: isOwner ? (s.totalEmployees ?? 0) : (s.activeMembers ?? 0),
              hint: isOwner
                ? `${s.activeMembers ?? 0} members · ${s.pendingInvitations ?? 0} invites`
                : `${s.suspendedMembers ?? 0} suspended · ${s.pendingInvitations ?? 0} pending`,
              pill: 'People',
              accent: 'slate',
              watermark: Users,
              href: '/people',
            },
            {
              key: 'pending_approvals',
              label: 'Pending Approvals',
              value: s.pendingApprovals ?? 0,
              hint:
                s.pendingClientApprovals !== null && s.pendingClientApprovals !== undefined
                  ? `${s.pendingClientApprovals} client sign-offs`
                  : 'Internal review queue',
              pill: s.pendingApprovals > 0 ? 'Pending' : 'Clear',
              accent: s.pendingApprovals > 0 ? 'amber' : 'slate',
              watermark: FileCheck2,
              href: '/approvals',
            },
          ]}
        />
      );
    }

    case 'team_kpis':
      return (
        <DashboardKpiCards
          columns={4}
          ariaLabel="Team KPI summary"
          items={[
            {
              key: 'team_members',
              label: 'Team Members',
              value: s.teamMemberCount ?? 0,
              hint: `${s.managedDepartmentsCount ?? 0} department(s) in scope`,
              pill: 'Capacity',
              accent: 'indigo',
              watermark: Users,
              href: '/workload',
            },
            {
              key: 'active_team_tasks',
              label: 'Active Team Tasks',
              value: s.pendingTasks ?? 0,
              hint: `${s.inProgressTasks ?? 0} in progress · ${s.dueTodayTasks ?? 0} due today`,
              pill: 'Active',
              accent: 'sky',
              href: '/my-tasks',
            },
            {
              key: 'overdue_team_work',
              label: 'Overdue Team Work',
              value: s.overdueTasks ?? 0,
              hint: `${s.unassignedTasks ?? 0} unassigned in scope`,
              pill: s.overdueTasks > 0 ? 'Needs attention' : 'On track',
              accent: s.overdueTasks > 0 ? 'rose' : 'emerald',
              watermark: AlarmClock,
              href: '/overdue',
            },
            {
              key: 'reviews_proofs',
              label: 'Reviews & Proofs',
              value: (s.pendingApprovalCount ?? 0) + (s.checklistProofReviewCount ?? 0),
              hint: `${s.pendingApprovalCount ?? 0} approvals · ${s.checklistProofReviewCount ?? 0} proofs`,
              pill: (s.pendingApprovalCount ?? 0) > 0 ? 'Pending' : 'Clear',
              accent: (s.pendingApprovalCount ?? 0) > 0 ? 'amber' : 'slate',
              watermark: FileCheck2,
              href: '/approvals',
            },
          ]}
        />
      );

    case 'project_portfolio_kpis':
      return (
        <DashboardKpiCards
          columns={4}
          ariaLabel="Project portfolio summary"
          items={[
            {
              key: 'managed_projects',
              label: 'Managed Projects',
              value: s.managedProjects ?? 0,
              hint: `${s.activeProjects ?? 0} active · ${s.completedProjects ?? 0} completed`,
              pill: 'Portfolio',
              accent: 'indigo',
              watermark: FolderKanban,
              href: '/projects',
            },
            {
              key: 'project_tasks',
              label: 'Project Tasks',
              value: s.totalTasks ?? 0,
              hint: `${s.overdueTasks ?? 0} overdue · ${s.pendingTasks ?? 0} open`,
              pill: s.overdueTasks > 0 ? 'Needs attention' : 'On track',
              accent: s.overdueTasks > 0 ? 'rose' : 'emerald',
            },
            {
              key: 'upcoming_milestones',
              label: 'Upcoming milestones',
              value: s.upcomingMilestones ?? 0,
              hint: `${s.pendingClientApprovals ?? 0} client deliverables`,
              pill: 'Milestones',
              accent: 'amber',
              watermark: Flag,
            },
            {
              key: 'project_time',
              label: 'Project Time',
              value: `${s.recordedHours ?? 0}h`,
              hint: `of ${s.estimatedHours ?? 0}h estimated`,
              pill: 'Hours',
              accent: 'sky',
              watermark: Clock,
            },
          ]}
        />
      );

    case 'hr_attendance_kpis':
      return (
        <DashboardKpiCards
          columns={4}
          ariaLabel="HR attendance summary"
          items={[
            {
              key: 'hr_employees',
              label: 'Active Employees',
              value: s.totalEmployees ?? 0,
              hint: `${s.presentToday ?? 0} present · ${s.lateArrivals ?? 0} late`,
              pill: 'Roster',
              accent: 'indigo',
              watermark: Users,
              href: '/attendance/employees',
            },
            {
              key: 'not_checked_in',
              label: 'Not Yet Checked In',
              value: s.notCheckedIn ?? 0,
              hint: `${s.absentToday ?? 0} marked absent (post-shift)`,
              pill: 'Pending',
              accent: 'sky',
              watermark: Clock,
              href: '/attendance',
            },
            {
              key: 'pending_leave',
              label: 'Pending Leave Requests',
              value: s.pendingLeaveRequests ?? 0,
              hint: `${s.onLeave ?? 0} on leave today`,
              pill: s.pendingLeaveRequests > 0 ? 'Review' : 'Clear',
              accent: s.pendingLeaveRequests > 0 ? 'amber' : 'emerald',
              watermark: UserCheck,
              href: '/attendance/leave',
            },
            {
              key: 'work_hours_today',
              label: 'Work Hours Today',
              value: `${Math.floor((s.totalWorkMinutesToday || 0) / 60)}h ${(s.totalWorkMinutesToday || 0) % 60}m`,
              hint: `Overtime: ${Math.floor((s.overtimeMinutesToday || 0) / 60)}h ${(s.overtimeMinutesToday || 0) % 60}m`,
              pill: 'Logged',
              accent: 'emerald',
              href: '/attendance/reports',
            },
          ]}
        />
      );

    case 'personal_focus_kpis': {
      const isPersonal = overview.perspective === 'PERSONAL_OVERVIEW';
      return (
        <DashboardKpiGrid columns={4} ariaLabel="Personal focus summary">
          <DashboardKpiCard
            label="Due Today"
            value={s.dueTodayTasks ?? 0}
            hint={`${s.overdueTasks ?? 0} overdue`}
            pill={s.overdueTasks > 0 ? `${s.overdueTasks} overdue` : 'Today'}
            accent={s.overdueTasks > 0 ? 'rose' : 'indigo'}
            watermark={Clock}
            href="/today"
          />
          {isPersonal ? (
            <DashboardKpiCard
              label="Active Tasks"
              value={s.pendingTasks ?? 0}
              hint={`${s.completedTasks ?? 0} completed`}
              pill="Active"
              accent="sky"
              watermark={CheckSquare}
              href="/tasks"
            />
          ) : (
            <DashboardKpiCard
              label="Open Assigned"
              value={s.pendingTasks ?? 0}
              hint={`${s.inProgressTasks ?? 0} in progress`}
              pill="My work"
              accent="sky"
              watermark={CheckSquare}
              href="/my-tasks?mine=MY_WORK"
            />
          )}
          <DashboardKpiCard
            label={isPersonal ? 'Personal Projects' : 'My Completion Rate'}
            value={
              isPersonal
                ? (s.personalProjectsCount ?? 0)
                : s.completionRate !== null && s.completionRate !== undefined
                  ? `${s.completionRate}%`
                  : null
            }
            unavailableLabel="—"
            hint={
              isPersonal
                ? `${s.completionRate ?? 0}% done`
                : `${s.weeklyCompleted ?? 0} completed this week`
            }
            pill={isPersonal ? 'Projects' : 'Rate'}
            accent="emerald"
            watermark={isPersonal ? FolderKanban : undefined}
            href={isPersonal ? '/projects' : undefined}
          />
          <DashboardKpiCard
            label={isPersonal ? 'Captured Ideas' : 'Checklists Pending'}
            value={isPersonal ? (s.ideasCount ?? 0) : (s.checklistPendingCount ?? 0)}
            hint={
              isPersonal
                ? `${s.convertedIdeasCount ?? 0} converted`
                : s.checklistReturnedCount
                  ? `${s.checklistReturnedCount} need correction`
                  : 'Personal items'
            }
            pill={isPersonal ? 'Ideas' : 'Checklists'}
            accent="amber"
            watermark={isPersonal ? Lightbulb : CheckCircle2}
            href={isPersonal ? '/ideas' : '/checklists'}
          />
        </DashboardKpiGrid>
      );
    }

    case 'task_completion_trend':
      return (
        <DashboardSection
          widgetId="task_completion_trend"
          title={customTitle || 'Task Creation & Completion Trend'}
          description={filterHint || '14-day authorized throughput'}
          icon={TrendingUp}
          actionHref="/reports"
          actionLabel="Full Reports"
        >
          <VelocityTrendChart data={charts.completionTrend || []} />
        </DashboardSection>
      );

    case 'status_distribution':
      return (
        <DashboardSection
          widgetId="status_distribution"
          title={customTitle || 'Task Status Distribution'}
          description="Deduplicated live task counts"
          icon={Activity}
        >
          <DistributionDonut
            items={(charts.statusDistribution || []).map((st: any) => ({
              label: st.label,
              value: st.count,
              color: st.color,
            }))}
          />
        </DashboardSection>
      );

    case 'priority_distribution':
      return (
        <DashboardSection
          widgetId="priority_distribution"
          title={customTitle || 'Work Priority Breakdown'}
          description="Deduplicated open & done priorities"
          icon={AlertTriangle}
        >
          <DistributionDonut
            items={(charts.priorityBreakdown || []).map((pr: any) => ({
              label: pr.label,
              value: pr.count,
              color: pr.color,
            }))}
          />
        </DashboardSection>
      );

    case 'my_calendar_upcoming':
      return (
        <DashboardSection
          widgetId="my_calendar_upcoming"
          title={customTitle || 'Upcoming Deadlines Breakdown'}
          description="Tasks distributed by deadline horizon"
          icon={Calendar}
          actionHref="/calendar"
        >
          <HorizontalComparisonBars
            items={(charts.upcomingDeadlines || []).map((b: any) => ({
              id: b.bucket,
              label: b.label,
              value: b.count,
              max: Math.max(1, s.pendingTasks || 5),
              sublabel: `${b.count} task(s)`,
              color: b.bucket === 'OVERDUE' ? 'var(--destructive)' : 'var(--primary)',
            }))}
          />
        </DashboardSection>
      );

    case 'department_performance':
      return (
        <DashboardSection
          widgetId="department_performance"
          title={customTitle || 'Department overview'}
          description="Authorized departments, headcounts, and completion progress"
          icon={Building2}
          badgeText={(sec.departments || sec.managedDepartments || []).length}
          actionHref="/departments"
          isEmpty={!(sec.departments || sec.managedDepartments)?.length}
          emptyTitle="No departments configured"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.departments || sec.managedDepartments || []).slice(0, Number(cfg.maxItems || 6)).map((dept: any) => (
              <Link
                key={dept.id}
                href={`/departments/${dept.id}`}
                className="block px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">{dept.name}</p>
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {dept.headName ? `Head: ${dept.headName} · ` : ''}
                      {dept.activeMembers} member{dept.activeMembers === 1 ? '' : 's'} · {dept.assignedTasks} tasks
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {dept.overdueTasks > 0 && (
                      <span className="text-[11px] font-medium tabular-nums text-destructive-ink">
                        {dept.overdueTasks} overdue
                      </span>
                    )}
                    <span className="text-xs font-mono tabular-nums font-medium text-foreground">
                      {dept.completionRate !== null && dept.completionRate !== undefined
                        ? `${Math.round(dept.completionRate)}%`
                        : '—'}
                    </span>
                  </div>
                </div>
                <ProgressBar
                  value={dept.completionRate}
                  tone={completionTone(dept.completionRate)}
                  showValue={false}
                  label={`${dept.name} completion`}
                />
              </Link>
            ))}
          </div>
        </DashboardSection>
      );

    case 'project_health_list': {
      const list = sec.projects || sec.projectSummaries || sec.personalProjects || [];
      return (
        <DashboardSection
          widgetId="project_health_list"
          title={customTitle || 'Active projects & health'}
          description="Progress and deadline status across projects"
          icon={FolderKanban}
          badgeText={list.length}
          actionHref="/projects"
          isEmpty={list.length === 0}
          emptyTitle="No active projects"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {list.slice(0, Number(cfg.maxItems || 6)).map((proj: any) => {
              const pct = Math.max(0, Math.min(100, Math.round(proj.progress || 0)));
              return (
                <Link
                  key={proj.id}
                  href={`/projects/${proj.id}`}
                  className="block px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">{proj.name}</span>
                    <ProjectHealthPill health={proj.health} />
                  </div>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {proj.completedTasks}/{proj.totalTasks} tasks
                    {proj.overdueTasks > 0 && (
                      <span className="ml-2 text-destructive-ink">{proj.overdueTasks} overdue</span>
                    )}
                  </p>
                  <ProgressBar
                    value={pct}
                    tone={pct === 100 ? 'success' : undefined}
                    label={`${proj.name} progress`}
                  />
                </Link>
              );
            })}
          </div>
        </DashboardSection>
      );
    }

    case 'project_health_donut':
      return (
        <DashboardSection
          widgetId="project_health_donut"
          title={customTitle || 'Project Health Breakdown'}
          description="Schedule and risk health rules"
          icon={Activity}
        >
          <DistributionDonut
            items={(charts.projectHealthChart || []).map((h: any) => ({
              label: h.label,
              value: h.count,
              color: h.color,
            }))}
            emptyLabel="No projects in scope"
          />
        </DashboardSection>
      );

    case 'upcoming_milestones':
      return (
        <DashboardSection
          widgetId="upcoming_milestones"
          title={customTitle || 'Upcoming Milestones'}
          icon={Calendar}
          isEmpty={!sec.upcomingMilestones || sec.upcomingMilestones.length === 0}
          emptyTitle="No upcoming milestones"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.upcomingMilestones || []).slice(0, Number(cfg.maxItems || 8)).map((m: any) => (
              <div key={m.id} className="flex items-center justify-between gap-2 px-1 py-2.5 text-xs">
                <span className="font-medium text-foreground truncate">{m.title}</span>
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                  {m.targetDate ? new Date(m.targetDate).toLocaleDateString() : 'TBD'}
                </span>
              </div>
            ))}
          </div>
        </DashboardSection>
      );

    case 'project_department_contributions':
      return (
        <DashboardSection
          widgetId="project_department_contributions"
          title={customTitle || 'Department Contributions'}
          icon={Building2}
          isEmpty={!sec.departmentContributions || sec.departmentContributions.length === 0}
          emptyTitle="No department breakdown"
        >
          <HorizontalComparisonBars
            items={(sec.departmentContributions || []).map((d: any) => ({
              id: d.departmentId,
              label: d.name,
              value: d.completed,
              max: Math.max(1, d.total),
              sublabel: `${d.completed}/${d.total} done`,
              color: 'var(--success)',
            }))}
          />
        </DashboardSection>
      );

    case 'team_workload_table': {
      const rows = sec.teamWorkload || sec.projectTeamWorkload || charts.workloadDistribution || [];
      return (
        <DashboardSection
          widgetId="team_workload_table"
          title={customTitle || 'Team member workload'}
          description="Active assigned workload and due commitments"
          icon={Users}
          actionHref="/workload"
          isEmpty={rows.length === 0}
          emptyTitle="No workload records in scope"
        >
          <div className="-mx-5 -mb-5 overflow-x-auto rounded-b-[14px]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground dark:bg-canvas">
                  <th className="py-2.5 pl-5 pr-3">Member</th>
                  <th className="px-3 py-2.5 text-right">Active</th>
                  <th className="px-3 py-2.5 text-right">Overdue</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Load</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, Number(cfg.maxItems || 8)).map((m: any) => {
                  const band = LOAD_BAND_TONE[(m.loadBand || '').toUpperCase()] || {
                    label: m.loadBand ? m.loadBand.charAt(0) + m.loadBand.slice(1).toLowerCase() : 'Normal',
                    tone: 'neutral' as Tone,
                  };
                  return (
                    <tr
                      key={m.userId}
                      className="border-b border-border-subtle transition-colors duration-150 last:border-b-0 hover:bg-slate-50 dark:hover:bg-surface-hover"
                    >
                      <td className="py-2.5 pl-5 pr-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Tooltip label={m.designation ? `${m.name} · ${m.designation}` : m.name} side="top">
                            <span className="inline-flex shrink-0 rounded-full">
                              <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                            </span>
                          </Tooltip>
                          <div className="min-w-0">
                            <p className="font-medium text-foreground truncate">{m.name}</p>
                            {m.designation && (
                              <p className="text-[11px] text-muted-foreground truncate">{m.designation}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-foreground">
                        {m.activeTasks ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {(m.overdueTasks || 0) > 0 ? (
                          <span className="font-semibold text-destructive-ink">{m.overdueTasks}</span>
                        ) : (
                          <span className="text-muted-foreground">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right">
                        <StatusPill tone={band.tone} label={band.label} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </DashboardSection>
      );
    }

    case 'team_task_queues': {
      const queues = sec.taskQueues || {};
      const activeQ = queues[teamTab] || [];
      return (
        <DashboardSection
          widgetId="team_task_queues"
          title={customTitle || 'Team task queues'}
          icon={CheckSquare}
          actionHref="/tasks"
          isEmpty={false}
        >
          <div className="-mx-5 -mt-2 mb-3 border-b border-border px-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div role="tablist" aria-label="Team task queues" className="-mb-px flex min-w-max items-center gap-4">
              {(
                [
                  ['assignedToTeam', 'Team'],
                  ['assignedByMe', 'Delegated'],
                  ['overdueTeam', 'Overdue'],
                  ['returnedTasks', 'Returned'],
                  ['unassignedTasks', 'Unassigned'],
                ] as const
              ).map(([k, lbl]) => {
                const active = teamTab === k;
                const count = (queues[k] || []).length;
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTeamTab(k)}
                    className={cn(
                      'relative inline-flex h-9 shrink-0 items-center gap-1.5 text-xs transition-colors cursor-pointer after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:transition-transform after:duration-200 after:ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'font-semibold text-primary-ink after:scale-x-100'
                        : 'font-medium text-muted-foreground after:scale-x-0 hover:text-foreground',
                    )}
                  >
                    <span>{lbl}</span>
                    <span
                      className={cn(
                        'inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums',
                        active ? 'bg-primary/10 text-primary-ink' : 'bg-surface-active text-muted-foreground',
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {activeQ.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-8 px-4 text-center space-y-1">
              <p className="text-xs font-medium text-foreground">Clean queue</p>
              <p className="text-xs text-muted-foreground">No tasks match this queue.</p>
            </div>
          ) : (
            <div className="-mx-5 -mb-5 divide-y divide-border-subtle">
              {activeQ.slice(0, Number(cfg.maxItems || 8)).map((t: any) => (
                <WidgetTaskRow
                  key={t.id}
                  task={t}
                  timezone={wsTimezone}
                  onOpenTask={onOpenTask}
                  onPrefetch={onPrefetchTask}
                  onToggleComplete={canCompleteTasks ? onToggleTaskGate : undefined}
                />
              ))}
            </div>
          )}
        </DashboardSection>
      );
    }

    case 'approval_review_queue': {
      const approvals = sec.approvalsQueue || sec.pendingApprovals || sec.pendingInternalApprovals || [];
      const proofs = sec.checklistReviewQueue || [];
      return (
        <DashboardSection
          widgetId="approval_review_queue"
          title={customTitle || 'Pending Approvals & Proof Queue'}
          icon={FileCheck2}
          actionHref="/approvals"
          isEmpty={approvals.length === 0 && proofs.length === 0}
          emptyTitle="No pending approvals"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {approvals.slice(0, Number(cfg.maxItems || 6)).map((a: any) => (
              <Link
                key={a.id}
                href="/approvals"
                className="flex items-center justify-between gap-2 px-1 py-2.5 rounded-md hover:bg-surface-hover text-xs transition-colors"
              >
                <span className="font-medium text-foreground truncate">{a.title || `${a.entityType} Review`}</span>
                <Badge variant="warning" className="text-[10px] shrink-0">
                  {a.status}
                </Badge>
              </Link>
            ))}
            {proofs.slice(0, 4).map((sub: any) => (
              <Link
                key={sub.id}
                href="/checklists"
                className="flex items-center justify-between gap-2 px-1 py-2.5 rounded-md hover:bg-surface-hover text-xs transition-colors"
              >
                <span className="font-medium text-foreground truncate">
                  Proof: {sub.checklistItem?.title || sub.task?.title}
                </span>
                <Badge variant="default" className="text-[10px] shrink-0">
                  {sub.status}
                </Badge>
              </Link>
            ))}
          </div>
        </DashboardSection>
      );
    }

    case 'operations_health':
      return (
        <DashboardSection
          widgetId="operations_health"
          title={customTitle || 'Operations & Integrations Health'}
          description={filterHint || 'Messaging integrations and plan governance'}
          icon={Zap}
        >
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground font-medium">WhatsApp / Email</p>
                <p className="font-medium text-foreground mt-1 font-mono">
                  WA: {sec.operationsHealth?.integrations?.whatsappOtp?.status || 'UNKNOWN'}
                </p>
                <p className="text-[11px] text-muted-foreground font-mono">
                  Email: {sec.operationsHealth?.integrations?.email?.status || 'NOT_CONFIGURED'}
                </p>
              </div>
            </div>
            {sec.billingSummary?.available && (
              <div className="p-3 rounded-lg border border-border bg-background/50 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CreditCard className="h-4 w-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                  <div>
                    <p className="font-medium text-foreground">
                      {sec.billingSummary.planName} ({sec.billingSummary.status})
                    </p>
                    <p className="text-[11px] text-muted-foreground font-mono tabular-nums">
                      {sec.billingSummary.activeMembers}/{sec.billingSummary.memberLimit} seats · Wallet{' '}
                      {(sec.billingSummary.walletBalanceCents / 100).toFixed(2)}{' '}
                      {sec.billingSummary.walletCurrency}
                    </p>
                  </div>
                </div>
                <Link href="/settings?tab=billing" className="text-xs font-medium text-primary-ink hover:underline">
                  Manage
                </Link>
              </div>
            )}
            {sec.restrictions && !sec.restrictions.canManageBilling && (
              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                Owner-only billing and ownership transfer controls are restricted.
              </p>
            )}
          </div>
        </DashboardSection>
      );

    case 'subscription_usage_card':
      return sec.billingSummary?.available ? (
        <DashboardSection
          widgetId="subscription_usage_card"
          title={customTitle || 'Plan, seats & wallet'}
          icon={CreditCard}
          actionHref="/settings?tab=billing"
        >
          <div className="space-y-2 text-xs">
            <p className="font-medium text-foreground text-sm">{sec.billingSummary.planName}</p>
            <p className="text-muted-foreground tabular-nums">
              {sec.billingSummary.activeMembers}/{sec.billingSummary.memberLimit} active seats · Status:{' '}
              {sec.billingSummary.status}
            </p>
            <p className="font-medium text-foreground font-mono tabular-nums">
              Wallet balance: {(sec.billingSummary.walletBalanceCents / 100).toFixed(2)}{' '}
              {sec.billingSummary.walletCurrency}
            </p>
          </div>
        </DashboardSection>
      ) : (
        <DashboardUnavailableBanner
          title="Billing Restricted"
          message="Billing controls are available only to workspace owners or billing administrators."
          tone="warning"
        />
      );

    case 'recent_activity':
      return (
        <DashboardSection
          widgetId="recent_activity"
          title={customTitle || 'Recent Workspace Activity'}
          icon={Activity}
          actionHref="/activity"
          isEmpty={!sec.recentActivity || sec.recentActivity.length === 0}
          emptyTitle="No recent activity recorded"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.recentActivity || []).slice(0, Number(cfg.maxItems || 8)).map((act: any) => (
              <div key={act.id} className="flex items-center justify-between gap-2 px-1 py-2 text-xs">
                <span className="text-foreground truncate">
                  <span className="font-semibold">{act.actor?.displayName || 'User'}</span>{' '}
                  <span className="text-muted-foreground">
                    {String(act.actionType || 'updated').replace(/\./g, ' ')}
                  </span>
                </span>
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                  {formatCheckInTime(act.createdAt, wsTimezone)}
                </span>
              </div>
            ))}
          </div>
        </DashboardSection>
      );

    case 'todays_focus':
      return (
        <DashboardSection
          widgetId="todays_focus"
          title={customTitle || "Today's focus"}
          description="Prioritized by deadline and urgency"
          icon={Target}
          isEmpty={!sec.todaysFocus || sec.todaysFocus.length === 0}
          emptyTitle="All caught up"
        >
          <div className="-mx-5 -mb-5 divide-y divide-border-subtle">
            {(sec.todaysFocus || []).slice(0, Number(cfg.maxItems || 6)).map((t: any) => (
              <WidgetTaskRow
                key={t.id}
                task={t}
                timezone={wsTimezone}
                reasonLabel={t.reason}
                onOpenTask={onOpenTask}
                onPrefetch={onPrefetchTask}
                onToggleComplete={canCompleteTasks ? onToggleTaskGate : undefined}
              />
            ))}
          </div>
        </DashboardSection>
      );

    case 'my_work_queues': {
      const workQueues = sec.workQueues || { assigned: sec.myTasks || [] };
      const q = workQueues[queueTab] || sec.myTasks || [];
      return (
        <DashboardSection
          widgetId="my_work_queues"
          title={customTitle || 'My work queues'}
          icon={CheckSquare}
          actionHref={overview.perspective === 'MY_WORK' ? '/my-tasks?mine=MY_WORK' : '/my-tasks'}
          isEmpty={false}
        >
          {sec.workQueues && (
            <div className="-mx-5 -mt-2 mb-3 border-b border-border px-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div role="tablist" aria-label="My work queues" className="-mb-px flex min-w-max items-center gap-4">
                {(
                  [
                    ['assigned', 'Open'],
                    ['dueToday', 'Today'],
                    ['overdue', 'Overdue'],
                    ['inProgress', 'Active'],
                    ['returnedForCorrection', 'Returned'],
                    ['completed', 'Done'],
                  ] as const
                ).map(([k, lbl]) => {
                  const active = queueTab === k;
                  const count = (workQueues[k] || []).length;
                  return (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setQueueTab(k)}
                      className={cn(
                        'relative inline-flex h-9 shrink-0 items-center gap-1.5 text-xs transition-colors cursor-pointer after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:transition-transform after:duration-200 after:ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active
                          ? 'font-semibold text-primary-ink after:scale-x-100'
                          : 'font-medium text-muted-foreground after:scale-x-0 hover:text-foreground',
                      )}
                    >
                      <span>{lbl}</span>
                      <span
                        className={cn(
                          'inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums',
                          active ? 'bg-primary/10 text-primary-ink' : 'bg-surface-active text-muted-foreground',
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {q.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-8 px-4 text-center space-y-1">
              <p className="text-xs font-medium text-foreground">Nothing in this view</p>
              <p className="text-xs text-muted-foreground">Items matching this queue will appear here.</p>
            </div>
          ) : (
            <div className="-mx-5 -mb-5 divide-y divide-border-subtle">
              {q.slice(0, Number(cfg.maxItems || 8)).map((t: any) => (
                <WidgetTaskRow
                  key={t.id}
                  task={t}
                  timezone={wsTimezone}
                  onOpenTask={onOpenTask}
                  onPrefetch={onPrefetchTask}
                  onToggleComplete={canCompleteTasks ? onToggleTaskGate : undefined}
                />
              ))}
            </div>
          )}
        </DashboardSection>
      );
    }

    case 'my_time_tracker': {
      const myTime = sec.myTime || sec.personalTime || {};
      if (!myTime.available) {
        return (
          <DashboardUnavailableBanner
            title="Time tracking disabled"
            message="Time tracking module is disabled in this workspace."
          />
        );
      }
      return (
        <DashboardSection
          widgetId="my_time_tracker"
          title={customTitle || 'My time tracking'}
          icon={Timer}
          actionHref="/my-tasks"
        >
          <div className="space-y-3 text-xs">
            {myTime.activeTimer ? (
              <LiveTimerCard
                activeTimer={myTime.activeTimer}
                busy={busyId === 'timer'}
                onStop={async () => {
                  setBusyId('timer');
                  await tasksApi.stopTimer(myTime.activeTimer.id).finally(() => setBusyId(null));
                  await onRefresh();
                }}
              />
            ) : (
              <p className="text-xs text-muted-foreground">No active timer running.</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground">Today</p>
                <p className="text-sm font-medium font-mono tabular-nums text-foreground">
                  {formatDurationSeconds(myTime.todaySeconds)}
                </p>
              </div>
              <div className="p-2.5 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground">This week</p>
                <p className="text-sm font-medium font-mono tabular-nums text-foreground">
                  {formatDurationSeconds(myTime.weekSeconds)}
                </p>
              </div>
            </div>
          </div>
        </DashboardSection>
      );
    }

    case 'my_attendance_card': {
      const myAtt = sec.myAttendance || {};
      if (!myAtt.available) return null;
      return (
        <DashboardSection
          widgetId="my_attendance_card"
          title={customTitle || 'My attendance today'}
          icon={Clock}
          actionHref="/attendance"
        >
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Status</span>
              <Badge variant={myAtt.checkedIn ? 'success' : 'default'}>
                {String(myAtt.status || 'NOT_CHECKED_IN').replace(/_/g, ' ')}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Worked</span>
              <span className="font-mono tabular-nums font-medium text-foreground">
                {Math.floor((myAtt.workMinutes || 0) / 60)}h {(myAtt.workMinutes || 0) % 60}m
              </span>
            </div>
            {!myAtt.checkedOut && (
              <Button
                size="sm"
                variant={myAtt.checkedIn ? 'outline' : 'primary'}
                disabled={busyId === 'att'}
                onClick={async () => {
                  setBusyId('att');
                  try {
                    if (!myAtt.checkedIn) await hrApi.checkIn(workspaceId);
                    else await hrApi.checkOut(workspaceId);
                    await onRefresh();
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="w-full gap-1.5 text-xs"
              >
                {myAtt.checkedIn ? (
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                {myAtt.checkedIn ? 'Check out' : 'Check in'}
              </Button>
            )}
          </div>
        </DashboardSection>
      );
    }

    case 'my_checklists': {
      const cl = sec.myChecklists || sec.personalChecklists || [];
      return (
        <DashboardSection
          widgetId="my_checklists"
          title={customTitle || 'My checklists & proof'}
          icon={CheckCircle2}
          actionHref="/checklists"
          isEmpty={cl.length === 0}
          emptyTitle="No checklist items"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {cl.slice(0, Number(cfg.maxItems || 8)).map((item: any) => (
              <Link
                key={item.id}
                href={item.checklist?.task?.id ? `/tasks/${item.checklist.task.id}` : '/checklists'}
                className="flex items-center justify-between gap-2 px-1 py-2.5 rounded-md hover:bg-surface-hover text-xs transition-colors duration-150"
              >
                <span className={cn('truncate font-medium', item.isCompleted && 'line-through text-muted-foreground')}>
                  {item.title}
                </span>
                <Badge variant={item.isCompleted ? 'success' : 'secondary'}>
                  {item.approvalStatus || (item.isCompleted ? 'Done' : 'Pending')}
                </Badge>
              </Link>
            ))}
          </div>
        </DashboardSection>
      );
    }

    case 'my_projects':
      return (
        <DashboardSection
          widgetId="my_projects"
          title={customTitle || 'My projects'}
          icon={FolderKanban}
          actionHref="/projects"
          isEmpty={!sec.myProjects || sec.myProjects.length === 0}
          emptyTitle="No assigned project tasks"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.myProjects || []).slice(0, Number(cfg.maxItems || 6)).map((p: any) => {
              const healthTok = projectHealthToken(p.health || p.progressStatus);
              const pct = Math.max(0, Math.min(100, Math.round(p.progress || 0)));
              return (
                <Link
                  key={p.id}
                  href={`/projects/${p.id}`}
                  className="block px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">{p.name}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {p.myTaskCount} assigned tasks
                      </p>
                    </div>
                    {healthTok && <StatusPill tone={healthTok.tone} label={healthTok.label} />}
                  </div>
                  <ProgressBar
                    value={pct}
                    tone={pct === 100 ? 'success' : undefined}
                    label={`${p.name} progress`}
                  />
                </Link>
              );
            })}
          </div>
        </DashboardSection>
      );

    case 'personal_ideas_notes':
      return (
        <DashboardSection
          widgetId="personal_ideas_notes"
          title={customTitle || 'Ideas & Captures'}
          icon={Lightbulb}
          actionHref="/ideas"
          isEmpty={!sec.personalIdeas || sec.personalIdeas.length === 0}
          emptyTitle="No saved ideas yet"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.personalIdeas || []).slice(0, Number(cfg.maxItems || 6)).map((idea: any) => (
              <Link
                key={idea.id}
                href="/ideas"
                className="flex items-center justify-between gap-2 px-1 py-2.5 rounded-md hover:bg-surface-hover text-xs transition-colors"
              >
                <span className="font-medium text-foreground truncate">{idea.title}</span>
                <Badge variant={idea.convertedTaskId ? 'success' : 'default'} className="text-[10px] shrink-0">
                  {idea.convertedTaskId ? 'Converted' : 'Idea'}
                </Badge>
              </Link>
            ))}
          </div>
        </DashboardSection>
      );

    case 'notifications_widget':
      return (
        <DashboardSection
          widgetId="notifications_widget"
          title={customTitle || 'Workspace Notifications'}
          icon={Bell}
          actionHref="/notifications"
          isEmpty={!sec.myInbox || sec.myInbox.length === 0}
          emptyTitle="Inbox zero"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.myInbox || []).slice(0, Number(cfg.maxItems || 6)).map((n: any) => (
              <div
                key={n.id}
                className="flex items-center justify-between gap-2 px-1 py-2.5 rounded-md hover:bg-surface-hover text-xs transition-colors"
              >
                <Link href="/notifications" className="min-w-0 flex-1">
                  <p className="font-medium text-foreground truncate">{n.title}</p>
                  {n.body && <p className="text-[11px] text-muted-foreground truncate">{n.body}</p>}
                </Link>
                {!n.readAt && (
                  <button
                    type="button"
                    onClick={async () => {
                      await notificationsApi.markAsRead(n.id);
                      await onRefresh();
                    }}
                    className="text-[11px] font-medium text-primary-ink hover:underline shrink-0 cursor-pointer"
                  >
                    Mark read
                  </button>
                )}
              </div>
            ))}
          </div>
        </DashboardSection>
      );

    case 'attendance_daily_trend':
      return (
        <DashboardSection
          widgetId="attendance_daily_trend"
          title={customTitle || '7-Day Attendance Trends'}
          description={`Shift ${overview.workspaceMeta?.workStartTime || '09:00'}–${overview.workspaceMeta?.workEndTime || '18:00'}`}
          icon={TrendingUp}
          actionHref="/attendance/reports"
        >
          <AttendanceDailyTrendBars data={charts.dailyTrend || []} />
        </DashboardSection>
      );

    case 'pending_leave_requests':
      return (
        <DashboardSection
          widgetId="pending_leave_requests"
          title={customTitle || 'Pending Leave Approvals'}
          icon={FileCheck2}
          actionHref="/attendance/leave"
          isEmpty={!sec.pendingLeaveRequests || sec.pendingLeaveRequests.length === 0}
          emptyTitle="No pending leave requests"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.pendingLeaveRequests || []).slice(0, 6).map((lv: any) => (
              <div
                key={lv.id}
                className="px-1 py-2.5 rounded-md hover:bg-surface-hover flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-foreground truncate">
                    {lv.employee?.fullName || 'Employee'} · {lv.leaveType}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-muted-foreground">{lv.totalDays}d</p>
                </div>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busyId === lv.id}
                    onClick={async () => {
                      setBusyId(lv.id);
                      await hrApi.approveLeaveRequest(workspaceId, lv.id).finally(() => setBusyId(null));
                      await onRefresh();
                    }}
                    className="h-7 px-2.5 text-xs"
                  >
                    Approve
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </DashboardSection>
      );

    case 'employee_attendance_today': {
      const rows = (sec.employeeAttendanceToday || []).filter(
        (r: any) => !cfg.exceptionsOnly || r.hasException,
      );
      return (
        <DashboardSection
          widgetId="employee_attendance_today"
          title={customTitle || "Today's attendance roster"}
          icon={Users}
          actionHref="/attendance"
          isEmpty={rows.length === 0}
          emptyTitle="No matching attendance rows"
        >
          <div className="-mx-5 -mb-5 overflow-x-auto rounded-b-[14px]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground dark:bg-canvas">
                  <th className="py-2.5 pl-5 pr-3">Employee</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Check in</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Worked</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 12).map((row: any) => {
                  const st =
                    ATTENDANCE_STATUS_TONE[(row.todayStatus || '').toUpperCase()] || {
                      label: String(row.todayStatus || 'UNKNOWN').replace(/_/g, ' '),
                      tone: 'neutral' as Tone,
                    };
                  return (
                    <tr
                      key={row.employeeId}
                      className="border-b border-border-subtle transition-colors duration-150 last:border-b-0 hover:bg-slate-50 dark:hover:bg-surface-hover"
                    >
                      <td className="py-2.5 pl-5 pr-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Tooltip label={row.fullName || 'Employee'} side="top">
                            <span className="inline-flex shrink-0 rounded-full">
                              <Avatar name={row.fullName || 'Employee'} src={row.avatarUrl} size="sm" />
                            </span>
                          </Tooltip>
                          <span className="font-medium text-foreground truncate">{row.fullName}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusPill tone={st.tone} label={st.label} />
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-muted-foreground">
                        {formatCheckInTime(row.checkInAt, wsTimezone)}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right font-mono tabular-nums font-medium text-foreground">
                        {Math.floor((row.workMinutes || 0) / 60)}h {(row.workMinutes || 0) % 60}m
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </DashboardSection>
      );
    }

    case 'client_portal_summary':
      return (
        <DashboardSection
          widgetId="client_portal_summary"
          title={customTitle || 'Client collaboration portal'}
          icon={Globe}
          actionHref="/client-portal"
          actionLabel="Open portal"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
            <div className="space-y-1">
              <p className="font-medium text-foreground tabular-nums">
                {s.sharedProjects ?? 0} shared project(s) · {s.pendingApprovals ?? 0} pending client sign-off(s)
              </p>
              <p className="text-muted-foreground">
                Review deliverables, download shared files, and track upcoming milestones.
              </p>
            </div>
            <Link href="/client-portal">
              <Button size="sm" variant="primary" className="gap-1.5">
                <Globe className="h-3.5 w-3.5" strokeWidth={1.5} /> Open portal
              </Button>
            </Link>
          </div>
        </DashboardSection>
      );

    case 'guest_shared_scope':
      return (
        <DashboardSection
          widgetId="guest_shared_scope"
          title={customTitle || 'Shared guest workspace'}
          icon={FolderKanban}
          isEmpty={!sec.sharedTasks?.length && !sec.sharedProjects?.length}
          emptyTitle="No shared resources"
        >
          <div className="-mx-5 -mb-5 divide-y divide-border-subtle">
            {(sec.sharedProjects || []).map((p: any) => (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-surface-hover transition-colors duration-150 text-xs"
              >
                <span className="font-medium text-foreground truncate">{p.name}</span>
                <span className="font-mono tabular-nums font-medium text-foreground shrink-0">
                  {Math.round(p.progress || 0)}%
                </span>
              </Link>
            ))}
            {(sec.sharedTasks || []).map((t: any) => (
              <WidgetTaskRow
                key={t.id}
                task={t}
                timezone={wsTimezone}
                onOpenTask={onOpenTask}
                onPrefetch={onPrefetchTask}
              />
            ))}
          </div>
        </DashboardSection>
      );

    case 'att_command_kpis': {
      const ccSummary = (overview as any)?.commandCenter?.summary;
      return (
        <DashboardSection
          widgetId="att_command_kpis"
          title={customTitle || 'Workforce Attendance KPIs'}
          icon={Users}
          actionHref="/attendance"
          actionLabel="Open Command Center"
        >
          {ccSummary ? (
            <CommandCenterKpisWidget summary={ccSummary} />
          ) : (
            <p className="text-xs text-muted-foreground">
              Open the live Attendance Command Center to view role-scoped workforce attendance KPIs.
            </p>
          )}
        </DashboardSection>
      );
    }

    case 'att_device_sync_health': {
      const ccHealth = (overview as any)?.commandCenter?.deviceAndPayrollHealth;
      if (ccHealth) {
        return <DeviceAndPayrollHealthWidget health={ccHealth} />;
      }
      return (
        <DashboardSection
          widgetId="att_device_sync_health"
          title={customTitle || 'Channels & Payroll Readiness'}
          icon={Clock}
          actionHref="/attendance"
          actionLabel="Open Command Center"
        >
          <p className="text-xs text-muted-foreground">
            Monitor biometric webhook adapters, QR kiosks, offline queues, and payroll lock readiness in Attendance Command Center.
          </p>
        </DashboardSection>
      );
    }

    case 'att_self_service_hero':
    case 'att_live_workforce_board':
    case 'att_realtime_activity_feed':
    case 'att_exception_inbox':
    case 'att_org_breakdown':
    case 'att_analytics_suite':
    case 'att_records_table': {
      const ccSum = (overview as any)?.commandCenter?.summary;
      return (
        <DashboardSection
          widgetId={placement.widgetId}
          title={customTitle || placement.title || 'Attendance Command Center'}
          icon={Clock}
          actionHref="/attendance"
          actionLabel="Open Command Center"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-muted-foreground tabular-nums">
              {ccSum ? (
                <>
                  <span>Working: <strong className="text-foreground">{ccSum.currentlyWorking}</strong></span>
                  <span>On break: <strong className="text-foreground">{ccSum.employeesOnBreak}</strong></span>
                  <span>Late: <strong className="text-foreground">{ccSum.lateArrivals}</strong></span>
                  <span>Rate: <strong className="text-foreground">{ccSum.attendanceRate != null ? `${ccSum.attendanceRate}%` : 'N/A'}</strong></span>
                </>
              ) : (
                <span>Live workforce sessions, analytics, exceptions, and paginated records are active inside Attendance Command Center.</span>
              )}
            </div>
          </div>
        </DashboardSection>
      );
    }

    default:
      return (
        <DashboardUnavailableBanner
          title={placement.title || placement.widgetId}
          message="This widget is currently unavailable for your active workspace scope."
        />
      );
  }
}
