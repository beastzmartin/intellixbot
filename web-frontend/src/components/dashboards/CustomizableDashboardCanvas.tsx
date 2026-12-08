'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  Calendar,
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
  Mail,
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
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Avatar } from '@/components/ui/Avatar';
import { formatDue } from '@/lib/tasks/task-format';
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
  DashboardMetricCard,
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

const PRIO_COLOR: Record<string, string> = {
  // Priority reads as text; only the two that ask for attention get a colour
  URGENT: 'border-transparent px-0 text-destructive',
  HIGH: 'border-transparent px-0 text-amber-700 dark:text-amber-400',
  MEDIUM: 'border-transparent px-0 text-muted-foreground',
  LOW: 'border-transparent px-0 text-muted-foreground',
  NONE: 'border-transparent px-0 text-muted-foreground',
}

function formatPriorityLabel(priority: string): string {
  if (!priority || priority === 'NONE') return 'None';
  return priority.charAt(0) + priority.slice(1).toLowerCase();
}

function formatDurationSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const COLSPAN_CLASS: Record<WidgetColSpan, string> = {
  4: 'col-span-12 md:col-span-6 lg:col-span-4',
  6: 'col-span-12 lg:col-span-6',
  8: 'col-span-12 lg:col-span-8',
  12: 'col-span-12',
};

function WidgetTaskRow({
  task,
  onOpenTask,
  onToggleComplete,
  reasonLabel,
}: {
  task: any;
  onOpenTask: (taskId: string) => void;
  onToggleComplete?: (task: any) => void;
  reasonLabel?: string;
}) {
  const isDone = (task.status?.category || '').toUpperCase() === 'DONE';
  const prio = (task.priority || 'NONE').toUpperCase();
  const isOverdue = !isDone && task.dueDate && new Date(task.dueDate).getTime() < Date.now();

  return (
    <div className="flex items-center justify-between gap-2.5 px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {onToggleComplete && (
          <button
            type="button"
            onClick={() => onToggleComplete(task)}
            aria-label={isDone ? `Reopen ${task.title}` : `Complete ${task.title}`}
            className="text-muted-foreground hover:text-primary-ink shrink-0 cursor-pointer"
          >
            {isDone ? (
              <CheckCircle2 className="h-4 w-4 text-success" strokeWidth={1.5} />
            ) : (
              <CheckSquare className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenTask(task.id)}
          className="text-left min-w-0 flex-1 cursor-pointer group"
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {task.taskKey && (
              <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                {task.taskKey}
              </span>
            )}
            <span
              className={cn(
                'text-xs font-medium truncate group-hover:text-primary-ink transition-colors duration-150',
                isDone ? 'line-through text-muted-foreground' : 'text-foreground',
              )}
            >
              {task.title}
            </span>
          </div>
          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-muted-foreground flex-wrap">
            {task.project?.name && <span className="truncate max-w-[140px]">{task.project.name}</span>}
            {reasonLabel && <span className="font-medium text-primary-ink">{reasonLabel}</span>}
          </div>
        </button>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {task.dueDate && (
          <span
            className={cn(
              'text-[11px] font-mono tabular-nums font-medium px-1.5 py-0.5 rounded-md border',
              isOverdue ? 'border-transparent px-0 text-destructive' : 'border-transparent px-0 text-muted-foreground',
            )}
          >
            {formatDue(task.dueDate, task.dueTimezone)}
          </span>
        )}
        <span className={cn('text-[11px] font-medium px-1.5 py-0.5 rounded-md border', PRIO_COLOR[prio] || PRIO_COLOR.NONE)}>
          {formatPriorityLabel(prio)}
        </span>
      </div>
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

  const completionGate = useTaskCompletionAction({
    onCompleted: () => void onRefresh(),
    onTaskUpdated: () => void onRefresh(),
    onOpenTaskDetail: (t) => onOpenTask(t.id),
  });

  const descriptorMap = new Map(availableWidgets.map((w) => [w.id, w]));

  const hasNonDateTaskFilter = Boolean(
    activeFilters.priority || activeFilters.status || activeFilters.search,
  );

  return (
    <div
      className={cn(
        'grid grid-cols-12 gap-4',
        editMode && 'rounded-xl border border-dashed border-border-strong bg-muted/20 p-3',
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
              editMode && 'rounded-xl border border-border bg-surface p-1.5',
              editMode && dragOverIndex === idx && 'ring-2 ring-primary bg-primary/5',
            )}
          >
            {editMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 mb-1.5 rounded-lg bg-muted/70 border border-border text-xs">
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
                              ? 'bg-surface-active text-foreground'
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
                    className="p-1 rounded-md hover:bg-destructive/10 text-muted-foreground hover:text-destructive cursor-pointer"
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
                onRefresh={onRefresh}
                onToggleTaskGate={async (t: any) => {
                  const done = (t.status?.category || '').toUpperCase() === 'DONE';
                  if (done) await completionGate.attemptReopen(t);
                  else await completionGate.attemptComplete(t);
                }}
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
  onRefresh,
  onToggleTaskGate,
}: {
  placement: DashboardWidgetPlacement;
  descriptor?: WidgetRegistryDescriptor;
  overview: DashboardOverviewResponse;
  workspaceId: string;
  filterHint?: string;
  onOpenTask: (taskId: string) => void;
  onRefresh: () => Promise<void> | void;
  onToggleTaskGate: (t: any) => Promise<void>;
}) {
  const s = overview.summary || {};
  const sec = overview.sections || {};
  const charts = overview.charts || {};
  const cfg = placement.config || {};
  const customTitle = placement.title;

  const [queueTab, setQueueTab] = useState<string>(cfg.defaultQueue || 'assigned');
  const [teamTab, setTeamTab] = useState<string>(cfg.defaultQueue || 'assignedToTeam');
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleToggleTask = async (t: any) => {
    await onToggleTaskGate(t);
  };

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
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <DashboardMetricCard
            label="Total Tasks"
            value={s.totalTasks ?? 0}
            sublabel={`${s.completedTasks ?? 0} done · ${s.inProgressTasks ?? 0} active`}
            icon={CheckSquare}
            tone="indigo"
            href="/my-tasks"
          />
          <DashboardMetricCard
            label="Overdue tasks"
            value={s.overdueTasks ?? 0}
            sublabel={`${s.dueTodayTasks ?? 0} due today · all dates`}
            icon={AlertTriangle}
            tone={s.overdueTasks > 0 ? 'rose' : 'emerald'}
            href="/overdue"
          />
          <DashboardMetricCard
            label="Active Projects"
            value={s.activeProjects ?? 0}
            sublabel={`${s.totalProjects ?? 0} total`}
            icon={FolderKanban}
            tone="sky"
            href="/projects"
          />
          <DashboardMetricCard
            label="Completion rate"
            value={s.completionRate !== null && s.completionRate !== undefined ? `${s.completionRate}%` : null}
            unavailableLabel="—"
            sublabel={
              s.onTimeCompletionRate !== null && s.onTimeCompletionRate !== undefined
                ? `${s.onTimeCompletionRate}% on-time`
                : 'No dated completions'
            }
            icon={TrendingUp}
            tone="emerald"
            href="/reports"
          />
          <DashboardMetricCard
            label={isOwner ? 'Active Employees' : 'Active Members'}
            value={isOwner ? (s.totalEmployees ?? 0) : (s.activeMembers ?? 0)}
            sublabel={
              isOwner
                ? `${s.activeMembers ?? 0} members · ${s.pendingInvitations ?? 0} invites`
                : `${s.suspendedMembers ?? 0} suspended · ${s.pendingInvitations ?? 0} pending`
            }
            icon={Users}
            tone="default"
            href="/people"
          />
          <DashboardMetricCard
            label="Pending Approvals"
            value={s.pendingApprovals ?? 0}
            sublabel={
              s.pendingClientApprovals !== null && s.pendingClientApprovals !== undefined
                ? `${s.pendingClientApprovals} client sign-offs`
                : 'Internal review queue'
            }
            icon={FileCheck2}
            tone={s.pendingApprovals > 0 ? 'amber' : 'default'}
            href="/approvals"
          />
        </div>
      );
    }

    case 'team_kpis':
      return (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <DashboardMetricCard
            label="Team Members"
            value={s.teamMemberCount ?? 0}
            sublabel={`${s.managedDepartmentsCount ?? 0} department(s) in scope`}
            icon={Users}
            tone="indigo"
            href="/workload"
          />
          <DashboardMetricCard
            label="Active Team Tasks"
            value={s.pendingTasks ?? 0}
            sublabel={`${s.inProgressTasks ?? 0} in progress · ${s.dueTodayTasks ?? 0} due today`}
            icon={CheckSquare}
            tone="sky"
            href="/my-tasks"
          />
          <DashboardMetricCard
            label="Overdue Team Work"
            value={s.overdueTasks ?? 0}
            sublabel={`${s.unassignedTasks ?? 0} unassigned in scope`}
            icon={AlertTriangle}
            tone={s.overdueTasks > 0 ? 'rose' : 'emerald'}
            href="/overdue"
          />
          <DashboardMetricCard
            label="Reviews & Proofs"
            value={(s.pendingApprovalCount ?? 0) + (s.checklistProofReviewCount ?? 0)}
            sublabel={`${s.pendingApprovalCount ?? 0} approvals · ${s.checklistProofReviewCount ?? 0} proofs`}
            icon={FileCheck2}
            tone={(s.pendingApprovalCount ?? 0) > 0 ? 'amber' : 'default'}
            href="/approvals"
          />
        </div>
      );

    case 'project_portfolio_kpis':
      return (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <DashboardMetricCard
            label="Managed Projects"
            value={s.managedProjects ?? 0}
            sublabel={`${s.activeProjects ?? 0} active · ${s.completedProjects ?? 0} completed`}
            icon={FolderKanban}
            tone="indigo"
            href="/projects"
          />
          <DashboardMetricCard
            label="Project Tasks"
            value={s.totalTasks ?? 0}
            sublabel={`${s.overdueTasks ?? 0} overdue · ${s.pendingTasks ?? 0} open`}
            icon={CheckSquare}
            tone={s.overdueTasks > 0 ? 'rose' : 'emerald'}
          />
          <DashboardMetricCard
            label="Upcoming milestones"
            value={s.upcomingMilestones ?? 0}
            sublabel={`${s.pendingClientApprovals ?? 0} client deliverables`}
            icon={Flag}
            tone="amber"
          />
          <DashboardMetricCard
            label="Project Time"
            value={`${s.recordedHours ?? 0}h`}
            sublabel={`of ${s.estimatedHours ?? 0}h estimated`}
            icon={Clock}
            tone="sky"
          />
        </div>
      );

    case 'hr_attendance_kpis':
      return (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <DashboardMetricCard
            label="Active Employees"
            value={s.totalEmployees ?? 0}
            sublabel={`${s.presentToday ?? 0} present · ${s.lateArrivals ?? 0} late`}
            icon={Users}
            tone="indigo"
            href="/attendance/employees"
          />
          <DashboardMetricCard
            label="Not Yet Checked In"
            value={s.notCheckedIn ?? 0}
            sublabel={`${s.absentToday ?? 0} marked absent (post-shift)`}
            icon={Clock}
            tone="sky"
            href="/attendance"
          />
          <DashboardMetricCard
            label="Pending Leave Requests"
            value={s.pendingLeaveRequests ?? 0}
            sublabel={`${s.onLeave ?? 0} on leave today`}
            icon={UserCheck}
            tone={s.pendingLeaveRequests > 0 ? 'amber' : 'emerald'}
            href="/attendance/leave"
          />
          <DashboardMetricCard
            label="Work Hours Today"
            value={`${Math.floor((s.totalWorkMinutesToday || 0) / 60)}h ${(s.totalWorkMinutesToday || 0) % 60}m`}
            sublabel={`Overtime: ${Math.floor((s.overtimeMinutesToday || 0) / 60)}h ${(s.overtimeMinutesToday || 0) % 60}m`}
            icon={TrendingUp}
            tone="emerald"
            href="/attendance/reports"
          />
        </div>
      );

    case 'personal_focus_kpis': {
      const isPersonal = overview.perspective === 'PERSONAL_OVERVIEW';
      return (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <DashboardMetricCard
            label="Due Today"
            value={s.dueTodayTasks ?? 0}
            sublabel={`${s.overdueTasks ?? 0} overdue`}
            icon={Clock}
            tone={s.overdueTasks > 0 ? 'rose' : 'indigo'}
            href="/today"
          />
          <DashboardMetricCard
            label={isPersonal ? 'Active Tasks' : 'Open Assigned'}
            value={s.pendingTasks ?? 0}
            sublabel={isPersonal ? `${s.completedTasks ?? 0} completed` : `${s.inProgressTasks ?? 0} in progress`}
            icon={CheckSquare}
            tone="sky"
            href="/my-tasks"
          />
          <DashboardMetricCard
            label={isPersonal ? 'Personal Projects' : 'My Completion Rate'}
            value={
              isPersonal
                ? (s.personalProjectsCount ?? 0)
                : s.completionRate !== null && s.completionRate !== undefined
                  ? `${s.completionRate}%`
                  : null
            }
            unavailableLabel="N/A"
            sublabel={isPersonal ? `${s.completionRate ?? 0}% done` : `${s.weeklyCompleted ?? 0} completed this week`}
            icon={isPersonal ? FolderKanban : TrendingUp}
            tone="emerald"
            href={isPersonal ? '/projects' : undefined}
          />
          <DashboardMetricCard
            label={isPersonal ? 'Captured Ideas' : 'Checklists Pending'}
            value={isPersonal ? (s.ideasCount ?? 0) : (s.checklistPendingCount ?? 0)}
            sublabel={
              isPersonal
                ? `${s.convertedIdeasCount ?? 0} converted`
                : s.checklistReturnedCount
                  ? `${s.checklistReturnedCount} need correction`
                  : 'Personal items'
            }
            icon={isPersonal ? Lightbulb : CheckCircle2}
            tone="amber"
            href={isPersonal ? '/ideas' : '/checklists'}
          />
        </div>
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
                className="flex items-center justify-between gap-3 px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-foreground truncate">{dept.name}</p>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {dept.headName ? `Head: ${dept.headName} · ` : ''}
                    {dept.activeMembers} member{dept.activeMembers === 1 ? '' : 's'} · {dept.assignedTasks} tasks
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums font-medium text-foreground">
                  {dept.completionRate !== null ? `${dept.completionRate}%` : '—'}
                </span>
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
            {list.slice(0, Number(cfg.maxItems || 6)).map((proj: any) => (
              <Link
                key={proj.id}
                href={`/projects/${proj.id}`}
                className="block px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground truncate">{proj.name}</span>
                  <ProjectHealthPill health={proj.health} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>{proj.completedTasks}/{proj.totalTasks} tasks</span>
                  <span className="font-mono font-medium text-foreground">{proj.progress}%</span>
                </div>
                <div className="h-1 rounded-full bg-muted overflow-hidden">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, proj.progress || 0))}%` }} />
                </div>
              </Link>
            ))}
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
          <div className="space-y-2">
            {(sec.upcomingMilestones || []).slice(0, Number(cfg.maxItems || 8)).map((m: any) => (
              <div key={m.id} className="flex items-center justify-between p-2.5 rounded-xl border border-border text-xs">
                <span className="font-semibold text-foreground truncate">{m.title}</span>
                <span className="text-[11px] text-muted-foreground shrink-0">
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
          <div className="-mx-1 divide-y divide-border-subtle">
            {rows.slice(0, Number(cfg.maxItems || 8)).map((m: any) => (
              <div key={m.userId} className="flex items-center justify-between gap-2.5 px-1 py-2.5 rounded-md hover:bg-surface-hover">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">{m.name}</p>
                    <p className="text-[11px] text-muted-foreground truncate">{m.designation}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px]">
                  <span className="font-mono tabular-nums font-medium text-foreground">{m.activeTasks} active</span>
                  <Badge variant={m.loadBand === 'HIGH' ? 'destructive' : m.loadBand === 'BUSY' ? 'warning' : 'default'}>
                    {m.loadBand ? m.loadBand.charAt(0) + m.loadBand.slice(1).toLowerCase() : 'Normal'}
                  </Badge>
                </div>
              </div>
            ))}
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
          headerRight={
            <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-border bg-muted/70 p-0.5">
              {(
                [
                  ['assignedToTeam', 'Team'],
                  ['assignedByMe', 'Delegated'],
                  ['overdueTeam', 'Overdue'],
                  ['returnedTasks', 'Returned'],
                  ['unassignedTasks', 'Unassigned'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTeamTab(k)}
                  className={cn(
                    'px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer tabular-nums transition-colors duration-150',
                    teamTab === k ? 'bg-surface text-foreground shadow-card' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {lbl} ({(queues[k] || []).length})
                </button>
              ))}
            </div>
          }
          isEmpty={activeQ.length === 0}
          emptyTitle="Clean queue"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {activeQ.slice(0, Number(cfg.maxItems || 8)).map((t: any) => (
              <WidgetTaskRow key={t.id} task={t} onOpenTask={onOpenTask} />
            ))}
          </div>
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
          <div className="space-y-2">
            {approvals.slice(0, Number(cfg.maxItems || 6)).map((a: any) => (
              <Link key={a.id} href="/approvals" className="flex items-center justify-between p-2.5 rounded-xl border border-border hover:border-primary/40 text-xs">
                <span className="font-semibold text-foreground truncate">{a.title || `${a.entityType} Review`}</span>
                <Badge variant="warning" className="text-[10px]">{a.status}</Badge>
              </Link>
            ))}
            {proofs.slice(0, 4).map((sub: any) => (
              <Link key={sub.id} href="/checklists" className="flex items-center justify-between p-2.5 rounded-xl border border-border hover:border-primary/40 text-xs">
                <span className="font-semibold text-foreground truncate">Proof: {sub.checklistItem?.title || sub.task?.title}</span>
                <Badge variant="default" className="text-[10px]">{sub.status}</Badge>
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
          description={filterHint || 'Automations, messaging integrations, and plan governance'}
          icon={Zap}
        >
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground font-medium">Automations</p>
                {sec.operationsHealth?.automations?.available ? (
                  <p className="font-medium text-foreground mt-1 font-mono tabular-nums">
                    {sec.operationsHealth.automations.activeRules} active ·{' '}
                    <span className={sec.operationsHealth.automations.failedExecutionsRecent > 0 ? 'text-destructive' : 'text-success'}>
                      {sec.operationsHealth.automations.failedExecutionsRecent} failed
                    </span>
                  </p>
                ) : (
                  <p className="text-muted-foreground mt-1">Disabled</p>
                )}
              </div>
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
                    <p className="font-medium text-foreground">{sec.billingSummary.planName} ({sec.billingSummary.status})</p>
                    <p className="text-[11px] text-muted-foreground font-mono tabular-nums">
                      {sec.billingSummary.activeMembers}/{sec.billingSummary.memberLimit} seats · Wallet {(sec.billingSummary.walletBalanceCents / 100).toFixed(2)} {sec.billingSummary.walletCurrency}
                    </p>
                  </div>
                </div>
                <Link href="/settings?tab=billing" className="text-xs font-medium text-primary-ink hover:underline">Manage</Link>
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
        <DashboardSection widgetId="subscription_usage_card" title={customTitle || 'Plan, seats & wallet'} icon={CreditCard} actionHref="/settings?tab=billing">
          <div className="space-y-2 text-xs">
            <p className="font-medium text-foreground text-sm">{sec.billingSummary.planName}</p>
            <p className="text-muted-foreground tabular-nums">
              {sec.billingSummary.activeMembers}/{sec.billingSummary.memberLimit} active seats · Status: {sec.billingSummary.status}
            </p>
            <p className="font-medium text-foreground font-mono tabular-nums">
              Wallet balance: {(sec.billingSummary.walletBalanceCents / 100).toFixed(2)} {sec.billingSummary.walletCurrency}
            </p>
          </div>
        </DashboardSection>
      ) : (
        <DashboardUnavailableBanner title="Billing Restricted" message="Billing controls are available only to workspace owners or billing administrators." tone="warning" />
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
          <div className="space-y-2">
            {(sec.recentActivity || []).slice(0, Number(cfg.maxItems || 8)).map((act: any) => (
              <div key={act.id} className="flex items-center justify-between gap-2 py-1.5 border-b border-border/50 last:border-0 text-xs">
                <span className="text-foreground truncate">
                  <span className="font-semibold">{act.actor?.displayName || 'User'}</span>{' '}
                  <span className="text-muted-foreground">{String(act.actionType || 'updated').replace(/\./g, ' ')}</span>
                </span>
                <span className="text-[10px] text-muted-foreground shrink-0">
                  {new Date(act.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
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
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.todaysFocus || []).slice(0, Number(cfg.maxItems || 6)).map((t: any) => (
              <WidgetTaskRow key={t.id} task={t} reasonLabel={t.reason} onOpenTask={onOpenTask} onToggleComplete={handleToggleTask} />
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
          actionHref="/my-tasks"
          headerRight={
            sec.workQueues ? (
              <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-border bg-muted/70 p-0.5">
                {(
                  [
                    ['assigned', 'Open'],
                    ['dueToday', 'Today'],
                    ['overdue', 'Overdue'],
                    ['inProgress', 'Active'],
                    ['returnedForCorrection', 'Returned'],
                    ['completed', 'Done'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setQueueTab(k)}
                    className={cn(
                      'px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer tabular-nums transition-colors duration-150',
                      queueTab === k ? 'bg-surface text-foreground shadow-card' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {lbl} ({(workQueues[k] || []).length})
                  </button>
                ))}
              </div>
            ) : undefined
          }
          isEmpty={q.length === 0}
          emptyTitle="Nothing in this view"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {q.slice(0, Number(cfg.maxItems || 8)).map((t: any) => (
              <WidgetTaskRow key={t.id} task={t} onOpenTask={onOpenTask} onToggleComplete={handleToggleTask} />
            ))}
          </div>
        </DashboardSection>
      );
    }

    case 'my_time_tracker': {
      const myTime = sec.myTime || sec.personalTime || {};
      if (!myTime.available) {
        return <DashboardUnavailableBanner title="Time tracking disabled" message="Time tracking module is disabled in this workspace." />;
      }
      return (
        <DashboardSection widgetId="my_time_tracker" title={customTitle || 'My time tracking'} icon={Timer} actionHref="/my-tasks">
          <div className="space-y-3 text-xs">
            {myTime.activeTimer ? (
              <div className="p-2.5 rounded-lg border border-primary/30 bg-primary/10 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-primary-ink">Active timer</p>
                  <p className="truncate font-medium text-foreground">{myTime.activeTimer.task?.title}</p>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busyId === 'timer'}
                  onClick={async () => {
                    setBusyId('timer');
                    await tasksApi.stopTimer(myTime.activeTimer.id).finally(() => setBusyId(null));
                    await onRefresh();
                  }}
                  className="h-7 px-2 text-xs gap-1"
                >
                  <Square className="h-3 w-3" strokeWidth={1.5} /> Stop
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No active timer running.</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground">Today</p>
                <p className="text-sm font-medium font-mono tabular-nums text-foreground">{formatDurationSeconds(myTime.todaySeconds)}</p>
              </div>
              <div className="p-2.5 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground">This week</p>
                <p className="text-sm font-medium font-mono tabular-nums text-foreground">{formatDurationSeconds(myTime.weekSeconds)}</p>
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
        <DashboardSection widgetId="my_attendance_card" title={customTitle || 'My attendance today'} icon={Clock} actionHref="/attendance">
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
                {myAtt.checkedIn ? <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} /> : <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />}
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
                className="flex items-center justify-between px-1 py-2.5 rounded-md hover:bg-surface-hover text-xs hover:border-border-strong transition-colors duration-150"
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
            {(sec.myProjects || []).slice(0, Number(cfg.maxItems || 6)).map((p: any) => (
              <Link key={p.id} href={`/projects/${p.id}`} className="flex items-center justify-between px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-foreground truncate">{p.name}</p>
                  <p className="text-[11px] text-muted-foreground tabular-nums">{p.myTaskCount} assigned tasks</p>
                </div>
                <span className="font-mono tabular-nums font-medium text-foreground">{Math.round(p.progress || 0)}%</span>
              </Link>
            ))}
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
          <div className="space-y-2">
            {(sec.personalIdeas || []).slice(0, Number(cfg.maxItems || 6)).map((idea: any) => (
              <Link key={idea.id} href="/ideas" className="flex items-center justify-between p-2.5 rounded-xl border border-border hover:border-primary/40 text-xs">
                <span className="font-semibold text-foreground truncate">{idea.title}</span>
                <Badge variant={idea.convertedTaskId ? 'success' : 'default'} className="text-[10px]">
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
          <div className="space-y-2">
            {(sec.myInbox || []).slice(0, Number(cfg.maxItems || 6)).map((n: any) => (
              <div key={n.id} className="flex items-center justify-between gap-2 p-2 rounded-xl border border-border/70 text-xs">
                <Link href="/notifications" className="min-w-0 flex-1">
                  <p className="font-semibold text-foreground truncate">{n.title}</p>
                  {n.body && <p className="text-[10px] text-muted-foreground truncate">{n.body}</p>}
                </Link>
                {!n.readAt && (
                  <button
                    type="button"
                    onClick={async () => {
                      await notificationsApi.markAsRead(n.id);
                      await onRefresh();
                    }}
                    className="text-[10px] font-semibold text-primary hover:underline shrink-0 cursor-pointer"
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
              <div key={lv.id} className="px-1 py-2.5 rounded-md hover:bg-surface-hover flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-foreground truncate">{lv.employee?.fullName || 'Employee'} · {lv.leaveType}</p>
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
      const rows = (sec.employeeAttendanceToday || []).filter((r: any) => !cfg.exceptionsOnly || r.hasException);
      return (
        <DashboardSection
          widgetId="employee_attendance_today"
          title={customTitle || "Today's attendance roster"}
          icon={Users}
          actionHref="/attendance"
          isEmpty={rows.length === 0}
          emptyTitle="No matching attendance rows"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Employee</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Check in</th>
                  <th className="py-2 font-medium">Worked</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 12).map((row: any) => (
                  <tr key={row.employeeId} className="border-b border-border/50 last:border-0">
                    <td className="py-2 pr-3 font-medium text-foreground">{row.fullName}</td>
                    <td className="py-2 pr-3">
                      <Badge variant={row.todayStatus === 'LATE' || row.todayStatus === 'ABSENT' ? 'destructive' : row.todayStatus === 'PRESENT' ? 'success' : 'default'}>
                        {row.todayStatus.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-muted-foreground">
                      {row.checkInAt ? new Date(row.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                    </td>
                    <td className="py-2 font-mono tabular-nums font-medium text-foreground">
                      {Math.floor((row.workMinutes || 0) / 60)}h {(row.workMinutes || 0) % 60}m
                    </td>
                  </tr>
                ))}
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
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.sharedProjects || []).map((p: any) => (
              <Link key={p.id} href={`/projects/${p.id}`} className="flex items-center justify-between px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 text-xs">
                <span className="font-medium text-foreground">{p.name}</span>
                <span className="font-mono tabular-nums font-medium text-foreground">{Math.round(p.progress || 0)}%</span>
              </Link>
            ))}
            {(sec.sharedTasks || []).map((t: any) => (
              <WidgetTaskRow key={t.id} task={t} onOpenTask={onOpenTask} />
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
