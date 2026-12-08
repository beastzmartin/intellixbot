'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  CreditCard,
  FileCheck2,
  Flag,
  FolderKanban,
  Lightbulb,
  LogIn,
  LogOut,
  Mail,
  ShieldAlert,
  Square,
  Target,
  Timer,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Avatar } from '@/components/ui/Avatar';
import { formatDue } from '@/lib/tasks/task-format';
import { cn } from '@/lib/utils';
import type { DashboardOverviewResponse } from '@/lib/api/dashboards.api';
import { hrApi } from '@/lib/api/hr.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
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

function TaskPreviewRow({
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
  const isOverdue =
    !isDone && task.dueDate && new Date(task.dueDate).getTime() < Date.now();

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
            {task.project?.name && (
              <span className="truncate max-w-[140px]">{task.project.name}</span>
            )}
            {reasonLabel && (
              <span className="font-medium text-primary-ink">{reasonLabel}</span>
            )}
            {task.approvalStatus &&
              ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(task.approvalStatus) && (
                <span className="text-warning font-medium">
                  {task.approvalStatus.replace(/_/g, ' ')}
                </span>
              )}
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
        <span
          className={cn(
            'text-[11px] font-medium px-1.5 py-0.5 rounded-md border',
            PRIO_COLOR[prio] || PRIO_COLOR.NONE,
          )}
        >
          {formatPriorityLabel(prio)}
        </span>
      </div>
    </div>
  );
}

// ============================================================================
// 1. OWNER & ADMINISTRATOR EXECUTIVE VIEW
// ============================================================================

export function ExecutiveOverviewView({
  data,
  onOpenTask,
}: {
  data: DashboardOverviewResponse;
  onOpenTask: (taskId: string) => void;
}) {
  const s = data.summary || {};
  const sec = data.sections || {};
  const charts = data.charts || {};
  const isOwner = data.perspective === 'OWNER_OVERVIEW';

  const statusDonut = (charts.statusDistribution || []).map((st: any) => ({
    label: st.label,
    value: st.count,
    color: st.color,
  }));

  return (
    <div className="space-y-5">
      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <DashboardMetricCard
          widgetId="kpi_total_tasks"
          label="Total Tasks"
          value={s.totalTasks ?? 0}
          sublabel={`${s.completedTasks ?? 0} done · ${s.inProgressTasks ?? 0} active`}
          icon={CheckSquare}
          tone="indigo"
          href="/my-tasks"
        />
        <DashboardMetricCard
          widgetId="kpi_overdue_tasks"
          label="Overdue tasks"
          value={s.overdueTasks ?? 0}
          sublabel={`${s.dueTodayTasks ?? 0} due today · all dates`}
          icon={AlertTriangle}
          tone={s.overdueTasks > 0 ? 'rose' : 'emerald'}
          href="/overdue"
        />
        <DashboardMetricCard
          widgetId="kpi_active_projects"
          label="Active Projects"
          value={s.activeProjects ?? 0}
          sublabel={`${s.totalProjects ?? 0} total`}
          icon={FolderKanban}
          tone="sky"
          href="/projects"
        />
        <DashboardMetricCard
          widgetId="kpi_completion_rate"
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
          widgetId="kpi_team_members"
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
          widgetId="kpi_approvals"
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

      {/* Business Intelligence Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <DashboardSection
          widgetId="task_completion_trend"
          title="Task Creation & Completion Trend"
          description="14-day authorized workspace throughput"
          icon={TrendingUp}
          actionHref="/reports"
          actionLabel="Full Reports"
          className="lg:col-span-8"
        >
          <VelocityTrendChart data={charts.completionTrend || []} />
        </DashboardSection>

        <DashboardSection
          widgetId="status_distribution"
          title="Task Status Distribution"
          description="Deduplicated live task counts"
          icon={Activity}
          className="lg:col-span-4"
        >
          <DistributionDonut items={statusDonut} />
        </DashboardSection>
      </div>

      {/* Department & Project Health Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DashboardSection
          widgetId="department_performance"
          title="Department Overview"
          description="Authorized departments, active headcounts, and completion progress"
          icon={Building2}
          badgeText={(sec.departments || []).length}
          actionHref="/departments"
          isEmpty={!sec.departments || sec.departments.length === 0}
          emptyTitle="No departments configured"
          emptyDescription="Create functional departments to organize members and measure team execution."
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.departments || []).slice(0, 6).map((dept: any) => (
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
                <div className="flex items-center gap-2 shrink-0">
                  {dept.overdueTasks > 0 && (
                    <Badge variant="destructive">
                      {dept.overdueTasks} overdue
                    </Badge>
                  )}
                  <span className="text-xs font-mono tabular-nums font-medium text-foreground">
                    {dept.completionRate !== null ? `${dept.completionRate}%` : '—'}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </DashboardSection>

        <DashboardSection
          widgetId="project_health_list"
          title="Active projects & health"
          description="Progress and deadline status across workspace projects"
          icon={FolderKanban}
          badgeText={(sec.projects || []).length}
          actionHref="/projects"
          isEmpty={!sec.projects || sec.projects.length === 0}
          emptyTitle="No active projects"
          emptyDescription="Launch a project to monitor milestones, team progress, and deliverables."
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.projects || []).slice(0, 6).map((proj: any) => (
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
                  <span>
                    {proj.completedTasks}/{proj.totalTasks} tasks · {proj.memberCount} members
                  </span>
                  <span className="font-mono font-medium text-foreground">{proj.progress}%</span>
                </div>
                <div className="h-1 rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${Math.min(100, Math.max(0, proj.progress || 0))}%` }}
                  />
                </div>
              </Link>
            ))}
          </div>
        </DashboardSection>
      </div>

      {/* Operations, Governance, Billing (Owner Only) & Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <DashboardSection
          widgetId="operations_health"
          title="Operations, Integrations & Governance"
          description={isOwner ? 'Automations, messaging integrations, attendance & plan health' : 'Governance & system integration health'}
          icon={Zap}
          className="lg:col-span-6"
        >
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground font-medium">Automations</p>
                {sec.operationsHealth?.automations?.available ? (
                  <p className="font-medium font-mono tabular-nums text-foreground mt-1">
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
                <p className="font-medium font-mono text-foreground mt-1">
                  WA: {sec.operationsHealth?.integrations?.whatsappOtp?.status || 'UNKNOWN'}
                </p>
                <p className="text-[11px] font-mono text-muted-foreground">
                  Email: {sec.operationsHealth?.integrations?.email?.status || 'NOT_CONFIGURED'}
                </p>
              </div>
            </div>

            {sec.attendanceSummary && (
              <div className="p-3 rounded-lg border border-border bg-background/50 flex items-center justify-between">
                <div>
                  <p className="font-medium text-foreground">Today&apos;s attendance</p>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {sec.attendanceSummary.presentToday} present · {sec.attendanceSummary.lateArrivals} late · {sec.attendanceSummary.onLeave} on leave
                  </p>
                </div>
                <Link href="/attendance" className="text-xs font-medium text-primary-ink hover:underline">
                  HR console
                </Link>
              </div>
            )}

            {sec.billingSummary?.available && (
              <div className="p-3 rounded-lg border border-border bg-background/50 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CreditCard className="h-4 w-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                  <div>
                    <p className="font-medium text-foreground">
                      {sec.billingSummary.planName} ({sec.billingSummary.status})
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      {sec.billingSummary.activeMembers}/{sec.billingSummary.memberLimit} seats · Wallet{' '}
                      {(sec.billingSummary.walletBalanceCents / 100).toFixed(2)} {sec.billingSummary.walletCurrency}
                    </p>
                  </div>
                </div>
                <Link href="/settings?tab=billing" className="text-xs font-medium text-primary-ink hover:underline">
                  Manage
                </Link>
              </div>
            )}

            {!isOwner && sec.restrictions && (
              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 pt-1">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                Owner-only billing, workspace deletion, and ownership transfer controls are restricted.
              </p>
            )}
          </div>
        </DashboardSection>

        <DashboardSection
          widgetId="recent_activity"
          title="Recent activity & pending reviews"
          description="Latest workspace audit trail and items awaiting attention"
          icon={Activity}
          actionHref="/activity"
          className="lg:col-span-6"
          isEmpty={(!sec.recentActivity || sec.recentActivity.length === 0) && (!sec.pendingApprovals || sec.pendingApprovals.length === 0)}
          emptyTitle="Quiet workspace feed"
          emptyDescription="New task mutations, approvals, and membership events will appear here."
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.pendingApprovals || []).slice(0, 3).map((apr: any) => (
              <Link
                key={apr.id}
                href="/approvals"
                className="flex items-center justify-between px-1 py-2.5 rounded-md hover:bg-surface-hover text-xs transition-colors duration-150"
              >
                <span className="font-medium text-foreground truncate">
                  Approval: {apr.title || apr.entityType}
                </span>
                <Badge variant="warning">
                  {apr.status}
                </Badge>
              </Link>
            ))}
            {(sec.recentActivity || []).slice(0, 6).map((act: any) => (
              <div
                key={act.id}
                className="flex items-center justify-between gap-2 py-1.5 border-b border-border/50 last:border-0 text-xs"
              >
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
      </div>
    </div>
  );
}

// ============================================================================
// 2. MANAGER & DEPARTMENT HEAD VIEW
// ============================================================================

export function TeamDepartmentOverviewView({
  data,
  onOpenTask,
}: {
  data: DashboardOverviewResponse;
  onOpenTask: (taskId: string) => void;
}) {
  const s = data.summary || {};
  const sec = data.sections || {};
  const charts = data.charts || {};
  const [queueTab, setQueueTab] = useState<'assignedToTeam' | 'assignedByMe' | 'overdueTeam' | 'upcomingTeam' | 'returnedTasks' | 'unassignedTasks'>('assignedToTeam');

  const queues = sec.taskQueues || {};
  const activeQueue = queues[queueTab] || [];

  return (
    <div className="space-y-5">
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

      {/* Team Task Queues & Workload Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <DashboardSection
          title="Team Task Queues"
          description="Actionable tasks scoped to your authorized team and departments"
          icon={CheckSquare}
          className="lg:col-span-7"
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
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setQueueTab(key)}
                  className={cn(
                    'px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer tabular-nums transition-colors duration-150',
                    queueTab === key
                      ? 'bg-surface text-foreground shadow-card'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label} ({(queues[key] || []).length})
                </button>
              ))}
            </div>
          }
          isEmpty={activeQueue.length === 0}
          emptyTitle="Clean queue"
          emptyDescription="No tasks match this queue in your authorized team scope."
        >
          <div className="space-y-2">
            {activeQueue.map((t: any) => (
              <TaskPreviewRow key={t.id} task={t} onOpenTask={onOpenTask} />
            ))}
          </div>
        </DashboardSection>

        <DashboardSection
          title="Team member workload"
          description="Active assigned workload and due commitments across authorized members"
          icon={Users}
          actionHref="/workload"
          className="lg:col-span-5"
          isEmpty={!sec.teamWorkload || sec.teamWorkload.length === 0}
          emptyTitle="No team members in scope"
          emptyDescription="Assign members to your reporting tree or managed departments to view live capacity."
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.teamWorkload || []).slice(0, 8).map((m: any) => (
              <div
                key={m.userId}
                className="flex items-center justify-between gap-2.5 px-1 py-2.5 rounded-md hover:bg-surface-hover"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">{m.name}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {m.designation} {m.departmentName ? `· ${m.departmentName}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px]">
                  <span className="font-mono tabular-nums font-medium text-foreground">{m.activeTasks} active</span>
                  {m.overdueTasks > 0 && (
                    <Badge variant="destructive">
                      {m.overdueTasks} late
                    </Badge>
                  )}
                  <Badge
                    variant={
                      m.loadBand === 'HIGH'
                        ? 'destructive'
                        : m.loadBand === 'BUSY'
                          ? 'warning'
                          : 'default'
                    }
                    className="text-[10px]"
                  >
                    {m.loadBand}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </DashboardSection>
      </div>

      {/* Approvals, Proof Review & Throughput */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DashboardSection
          title="Pending Approvals & Proof Reviews"
          description="Submissions and checklist proofs awaiting supervisor decision"
          icon={FileCheck2}
          actionHref="/approvals"
          isEmpty={
            (!sec.approvalsQueue || sec.approvalsQueue.length === 0) &&
            (!sec.checklistReviewQueue || sec.checklistReviewQueue.length === 0)
          }
          emptyTitle="No pending reviews"
          emptyDescription="All team deliverables and checklist proofs are reviewed."
        >
          <div className="space-y-2">
            {(sec.approvalsQueue || []).slice(0, 5).map((a: any) => (
              <Link
                key={a.id}
                href="/approvals"
                className="flex items-center justify-between p-2.5 rounded-xl border border-border hover:border-primary/40 text-xs"
              >
                <span className="font-semibold text-foreground truncate">
                  {a.title || `${a.entityType} Review`}
                </span>
                <Badge variant="warning" className="text-[10px]">
                  {a.status}
                </Badge>
              </Link>
            ))}
            {(sec.checklistReviewQueue || []).slice(0, 5).map((sub: any) => (
              <Link
                key={sub.id}
                href="/checklists"
                className="flex items-center justify-between p-2.5 rounded-xl border border-border hover:border-primary/40 text-xs"
              >
                <span className="font-semibold text-foreground truncate">
                  Proof: {sub.checklistItem?.title || sub.task?.title}
                </span>
                <Badge variant="default" className="text-[10px]">
                  {sub.status}
                </Badge>
              </Link>
            ))}
          </div>
        </DashboardSection>

        <DashboardSection
          title="Team Completion Velocity"
          description="Created vs completed deliverables in your scope"
          icon={TrendingUp}
        >
          <VelocityTrendChart data={charts.completionTrend || []} />
        </DashboardSection>
      </div>
    </div>
  );
}

// ============================================================================
// 3. PROJECT MANAGER DASHBOARD
// ============================================================================

export function ProjectManagerView({
  data,
  onOpenTask,
}: {
  data: DashboardOverviewResponse;
  onOpenTask: (taskId: string) => void;
}) {
  const s = data.summary || {};
  const sec = data.sections || {};
  const charts = data.charts || {};
  const healthDonut = (charts.projectHealthChart || []).map((h: any) => ({
    label: h.label,
    value: h.count,
    color: h.color,
  }));

  return (
    <div className="space-y-5">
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
          label="Project time"
          value={`${s.recordedHours ?? 0}h`}
          sublabel={`of ${s.estimatedHours ?? 0}h estimated`}
          icon={Clock}
          tone="sky"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <DashboardSection
          title="Managed project portfolio"
          description="Live progress, health status, and milestone deliverables across your authorized projects"
          icon={FolderKanban}
          actionHref="/projects"
          className="lg:col-span-8"
          isEmpty={!sec.projects || sec.projects.length === 0}
          emptyTitle="No managed projects"
          emptyDescription="Create or lead a project to monitor schedules, deliverables, and budgets."
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(sec.projects || []).map((p: any) => (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="block space-y-2 rounded-lg border border-border p-3.5 transition-colors duration-150 hover:bg-surface-hover"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">{p.name}</p>
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {p.completedTasks}/{p.totalTasks} tasks · {p.memberCount} members
                    </p>
                  </div>
                  <ProjectHealthPill health={p.health} />
                </div>
                <div className="h-1 rounded-full bg-muted overflow-hidden">
                  <div className="h-full bg-primary rounded-full" style={{ width: `${p.progress}%` }} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>{p.dueDate ? `Due ${new Date(p.dueDate).toLocaleDateString()}` : 'No due date'}</span>
                  <span className="font-mono font-medium text-foreground">{p.progress}%</span>
                </div>
              </Link>
            ))}
          </div>
        </DashboardSection>

        <DashboardSection
          title="Project health breakdown"
          description="Schedule and risk health rules"
          icon={Activity}
          className="lg:col-span-4"
        >
          <DistributionDonut items={healthDonut} emptyLabel="No projects in scope" />
        </DashboardSection>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DashboardSection
          title="Department contributions"
          description="Task deliverables across contributing departments"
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

        <DashboardSection
          title="Upcoming Project Milestones"
          description="Scheduled delivery targets"
          icon={Calendar}
          isEmpty={!sec.upcomingMilestones || sec.upcomingMilestones.length === 0}
          emptyTitle="No upcoming milestones"
        >
          <div className="space-y-2">
            {(sec.upcomingMilestones || []).map((m: any) => (
              <div
                key={m.id}
                className="flex items-center justify-between p-2.5 rounded-xl border border-border text-xs"
              >
                <span className="font-semibold text-foreground truncate">{m.title}</span>
                <span className="text-[11px] text-muted-foreground shrink-0">
                  {m.targetDate ? new Date(m.targetDate).toLocaleDateString() : 'TBD'}
                </span>
              </div>
            ))}
          </div>
        </DashboardSection>
      </div>
    </div>
  );
}

// ============================================================================
// 4. EMPLOYEE / MY WORK DAILY WORKSPACE VIEW
// ============================================================================

export function EmployeeMyWorkView({
  data,
  workspaceId,
  onOpenTask,
  onRefresh,
}: {
  data: DashboardOverviewResponse;
  workspaceId: string;
  onOpenTask: (taskId: string) => void;
  onRefresh: () => Promise<void> | void;
}) {
  const s = data.summary || {};
  const sec = data.sections || {};
  const [queueTab, setQueueTab] = useState<'assigned' | 'dueToday' | 'overdue' | 'upcoming' | 'inProgress' | 'completed' | 'awaitingApproval' | 'returnedForCorrection'>('assigned');
  const [attBusy, setAttBusy] = useState(false);
  const [timerBusy, setTimerBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const workQueues = sec.workQueues || {};
  const activeQueue = workQueues[queueTab] || [];
  const myTime = sec.myTime || {};
  const myAttendance = sec.myAttendance || {};

  const completionGate = useTaskCompletionAction({
    onCompleted: () => void onRefresh(),
    onTaskUpdated: () => void onRefresh(),
    onOpenTaskDetail: (t) => onOpenTask(t.id),
    onError: (m) => setMsg(m),
  });

  const handleToggleComplete = async (task: any) => {
    const done = (task.status?.category || '').toUpperCase() === 'DONE';
    if (done) {
      await completionGate.attemptReopen(task);
    } else {
      await completionGate.attemptComplete(task);
    }
  };

  const handleCheckInOut = async () => {
    try {
      setAttBusy(true);
      setMsg(null);
      if (!myAttendance.checkedIn) await hrApi.checkIn(workspaceId);
      else if (!myAttendance.checkedOut) await hrApi.checkOut(workspaceId);
      await onRefresh();
    } catch (err: any) {
      setMsg(err?.message || 'Attendance action failed.');
    } finally {
      setAttBusy(false);
    }
  };

  const handleStopTimer = async () => {
    if (!myTime.activeTimer?.id) return;
    try {
      setTimerBusy(true);
      await tasksApi.stopTimer(myTime.activeTimer.id);
      await onRefresh();
    } catch (err: any) {
      setMsg(err?.message || 'Could not stop active timer.');
    } finally {
      setTimerBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {msg && (
        <div className="rounded-xl border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning">
          {msg}
        </div>
      )}

      {/* Focused Personal KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <DashboardMetricCard
          label="Due today"
          value={s.dueTodayTasks ?? 0}
          sublabel={`${s.overdueTasks ?? 0} overdue`}
          icon={Clock}
          tone={s.overdueTasks > 0 ? 'rose' : 'indigo'}
          href="/today"
        />
        <DashboardMetricCard
          label="Open assigned"
          value={s.pendingTasks ?? 0}
          sublabel={`${s.inProgressTasks ?? 0} in progress · ${s.estimatedActiveHours ?? 0}h est`}
          icon={CheckSquare}
          tone="sky"
          href="/my-tasks"
        />
        <DashboardMetricCard
          label="My completion rate"
          value={s.completionRate !== null && s.completionRate !== undefined ? `${s.completionRate}%` : null}
          unavailableLabel="—"
          sublabel={`${s.weeklyCompleted ?? 0} completed this week`}
          icon={TrendingUp}
          tone="emerald"
        />
        <DashboardMetricCard
          label="Checklists pending"
          value={s.checklistPendingCount ?? 0}
          sublabel={s.checklistReturnedCount ? `${s.checklistReturnedCount} need correction` : 'Personal items'}
          icon={CheckCircle2}
          tone={s.checklistReturnedCount > 0 ? 'amber' : 'default'}
          href="/checklists"
        />
      </div>

      {/* Main Split: Today's Focus + My Work Queues vs Time/Attendance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 space-y-5">
          <DashboardSection
            widgetId="todays_focus"
            title="Today's focus"
            description="Prioritized by deadlines, urgency, and returned work"
            icon={Target}
            isEmpty={!sec.todaysFocus || sec.todaysFocus.length === 0}
            emptyTitle="All caught up"
            emptyDescription="No urgent, overdue, or due-today tasks require immediate focus."
          >
            <div className="space-y-2">
              {(sec.todaysFocus || []).map((t: any) => (
                <TaskPreviewRow
                  key={t.id}
                  task={t}
                  reasonLabel={t.reason}
                  onOpenTask={onOpenTask}
                  onToggleComplete={handleToggleComplete}
                />
              ))}
            </div>
          </DashboardSection>

          <DashboardSection
            widgetId="my_work_queues"
            title="My work queues"
            description="Switch across assigned tasks, deadlines, and review items"
            icon={CheckSquare}
            actionHref="/my-tasks"
            headerRight={
              <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-border bg-muted/70 p-0.5">
                {(
                  [
                    ['assigned', 'Open'],
                    ['dueToday', 'Today'],
                    ['overdue', 'Overdue'],
                    ['upcoming', 'Upcoming'],
                    ['inProgress', 'In progress'],
                    ['awaitingApproval', 'Approval'],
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
                      queueTab === k
                        ? 'bg-surface text-foreground shadow-card'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {lbl} ({(workQueues[k] || []).length})
                  </button>
                ))}
              </div>
            }
            isEmpty={activeQueue.length === 0}
            emptyTitle="Nothing in this view"
            emptyDescription="Tasks matching this filter will show up automatically."
          >
            <div className="space-y-2">
              {activeQueue.slice(0, 10).map((t: any) => (
                <TaskPreviewRow
                  key={t.id}
                  task={t}
                  onOpenTask={onOpenTask}
                  onToggleComplete={handleToggleComplete}
                />
              ))}
            </div>
          </DashboardSection>
        </div>

        {/* Right Column: My Time, My Attendance, My Projects, Inbox */}
        <div className="lg:col-span-4 space-y-5">
          {myTime.available ? (
            <DashboardSection title="My time tracking" icon={Timer} actionHref="/my-tasks" actionLabel="Time logs">
              <div className="space-y-3 text-xs">
                {myTime.activeTimer ? (
                  <div className="p-3 rounded-lg border border-primary/30 bg-primary/10 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-primary-ink">Active timer</p>
                      <p className="truncate text-foreground font-medium">{myTime.activeTimer.task?.title}</p>
                    </div>
                    <Button size="sm" variant="destructive" isLoading={timerBusy} onClick={handleStopTimer} className="gap-1 text-xs shrink-0">
                      <Square className="h-3 w-3" strokeWidth={1.5} /> Stop
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">No active timer running. Open any task to start tracking.</p>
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
          ) : (
            <DashboardUnavailableBanner title="Time tracking disabled" message="Time tracking module is currently disabled in this workspace." />
          )}

          {myAttendance.available ? (
            <DashboardSection title="My attendance" icon={Clock} actionHref="/attendance" actionLabel="History">
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Status today</span>
                  <Badge variant={myAttendance.checkedIn ? 'success' : 'default'}>
                    {String(myAttendance.status || 'NOT_CHECKED_IN').replace(/_/g, ' ')}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Hours recorded</span>
                  <span className="font-mono tabular-nums font-medium text-foreground">
                    {Math.floor((myAttendance.workMinutes || 0) / 60)}h {(myAttendance.workMinutes || 0) % 60}m
                  </span>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  {!myAttendance.checkedOut && (
                    <Button
                      size="sm"
                      variant={myAttendance.checkedIn ? 'outline' : 'primary'}
                      isLoading={attBusy}
                      onClick={handleCheckInOut}
                      className="flex-1 gap-1.5 text-xs"
                    >
                      {myAttendance.checkedIn ? <LogOut className="h-3.5 w-3.5" /> : <LogIn className="h-3.5 w-3.5" />}
                      {myAttendance.checkedIn ? 'Check Out' : 'Check In'}
                    </Button>
                  )}
                  <Link href="/attendance/leave" className="text-xs font-semibold text-primary hover:underline px-2">
                    Request Leave
                  </Link>
                </div>
              </div>
            </DashboardSection>
          ) : null}

          <DashboardSection
            title="My Projects"
            description="Only projects where you hold assigned work"
            icon={FolderKanban}
            actionHref="/projects"
            isEmpty={!sec.myProjects || sec.myProjects.length === 0}
            emptyTitle="No assigned project tasks"
          >
            <div className="-mx-1 divide-y divide-border-subtle">
              {(sec.myProjects || []).slice(0, 5).map((p: any) => (
                <Link
                  key={p.id}
                  href={`/projects/${p.id}`}
                  className="flex items-center justify-between px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-foreground truncate">{p.name}</p>
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {p.myTaskCount} assigned task{p.myTaskCount === 1 ? '' : 's'}
                      {p.myOverdueCount > 0 ? ` · ${p.myOverdueCount} overdue` : ''}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums font-medium text-foreground">{Math.round(p.progress || 0)}%</span>
                </Link>
              ))}
            </div>
          </DashboardSection>

          <DashboardSection
            title="My inbox"
            description="Latest assignments, mentions, and updates"
            icon={Mail}
            actionHref="/notifications"
            isEmpty={!sec.myInbox || sec.myInbox.length === 0}
            emptyTitle="Inbox zero"
            emptyDescription="No unread alerts or assignments right now."
          >
            <div className="-mx-1 divide-y divide-border-subtle">
              {(sec.myInbox || []).slice(0, 5).map((n: any) => (
                <Link
                  key={n.id}
                  href={n.actionUrl || '/notifications'}
                  className="block px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 text-xs"
                >
                  <p className="font-medium text-foreground truncate">{n.title}</p>
                  {n.body && <p className="text-[11px] text-muted-foreground truncate">{n.body}</p>}
                </Link>
              ))}
            </div>
          </DashboardSection>
        </div>
      </div>
      {completionGate.renderGateModals()}
    </div>
  );
}

// ============================================================================
// 5. HR & ATTENDANCE MANAGER DASHBOARD
// ============================================================================

export function HrAttendanceOverviewView({
  data,
  workspaceId,
  onRefresh,
}: {
  data: DashboardOverviewResponse;
  workspaceId: string;
  onRefresh: () => Promise<void> | void;
}) {
  const s = data.summary || {};
  const sec = data.sections || {};
  const charts = data.charts || {};
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const handleLeaveDecision = async (leaveId: string, action: 'approve' | 'reject') => {
    try {
      setBusyId(leaveId);
      setErrMsg(null);
      if (action === 'approve') await hrApi.approveLeaveRequest(workspaceId, leaveId);
      else await hrApi.rejectLeaveRequest(workspaceId, leaveId, 'Reviewed from HR dashboard');
      await onRefresh();
    } catch (err: any) {
      setErrMsg(err?.message || 'Leave decision failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {errMsg && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
          {errMsg}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <DashboardMetricCard
          label="Active Employees"
          value={s.totalEmployees ?? 0}
          sublabel={
            s.currentlyWorking != null
              ? `${s.currentlyWorking} working · ${s.employeesOnBreak ?? 0} on break · ${s.attendanceRate != null ? `${s.attendanceRate}% rate` : ''}`
              : `${s.presentToday ?? 0} present · ${s.lateArrivals ?? 0} late`
          }
          icon={Users}
          tone="indigo"
          href="/attendance"
        />
        <DashboardMetricCard
          label="Not Yet Checked In"
          value={s.notCheckedIn ?? 0}
          sublabel={`${s.absentToday ?? 0} absent · ${s.remoteAndWfhEmployees ?? 0} remote/WFH`}
          icon={Clock}
          tone="sky"
          href="/attendance"
        />
        <DashboardMetricCard
          label="Pending Leave Requests"
          value={s.pendingLeaveRequests ?? 0}
          sublabel={`${s.onLeave ?? 0} on leave · ${s.pendingVerification ?? 0} verification reviews`}
          icon={UserCheck}
          tone={s.pendingLeaveRequests > 0 || (s.pendingVerification ?? 0) > 0 ? 'amber' : 'emerald'}
          href="/attendance/leave"
        />
        <DashboardMetricCard
          label="Work Hours Today"
          value={`${Math.floor((s.totalWorkMinutesToday || 0) / 60)}h ${(s.totalWorkMinutesToday || 0) % 60}m`}
          sublabel={`Approved OT: ${s.approvedOvertimeHours ?? Math.round(((s.overtimeMinutesToday || 0) / 60) * 10) / 10}h`}
          icon={TrendingUp}
          tone="emerald"
          href="/attendance"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <DashboardSection
          title="7-Day Attendance Trends"
          description={`Workday window ${data.workspaceMeta?.workStartTime || '09:00'}–${data.workspaceMeta?.workEndTime || '18:00'} (${data.workspaceMeta?.timezone || 'UTC'})`}
          icon={TrendingUp}
          actionHref="/attendance/reports"
          actionLabel="HR Reports"
          className="lg:col-span-7"
        >
          <AttendanceDailyTrendBars data={charts.dailyTrend || []} />
        </DashboardSection>

        <DashboardSection
          title="Pending Leave Approvals"
          description="Approve or decline leave requests in real time"
          icon={FileCheck2}
          actionHref="/attendance/leave"
          className="lg:col-span-5"
          isEmpty={!sec.pendingLeaveRequests || sec.pendingLeaveRequests.length === 0}
          emptyTitle="No pending leave requests"
          emptyDescription="All employee leave applications are up to date."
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
                  <p className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {new Date(lv.startDate).toLocaleDateString()} – {new Date(lv.endDate).toLocaleDateString()} ({lv.totalDays}d)
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busyId === lv.id}
                    onClick={() => handleLeaveDecision(lv.id, 'approve')}
                    className="h-7 px-2.5 text-xs"
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === lv.id}
                    onClick={() => handleLeaveDecision(lv.id, 'reject')}
                    className="h-7 px-2.5 text-xs"
                  >
                    Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </DashboardSection>
      </div>

      {/* Today's Roster Table + Biometric Hardware Dependency Status */}
      <DashboardSection
        title="Employee attendance roster today"
        description="Live check-in, check-out, and schedule exception status"
        icon={Users}
        actionHref="/attendance"
        isEmpty={!sec.employeeAttendanceToday || sec.employeeAttendanceToday.length === 0}
        emptyTitle="No active employees recorded"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Employee</th>
                <th className="py-2 pr-3 font-medium">Department</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Check in</th>
                <th className="py-2 pr-3 font-medium">Check out</th>
                <th className="py-2 font-medium">Worked</th>
              </tr>
            </thead>
            <tbody>
              {(sec.employeeAttendanceToday || []).slice(0, 15).map((row: any) => (
                <tr key={row.employeeId} className="border-b border-border/50 last:border-0">
                  <td className="py-2 pr-3 font-medium text-foreground">{row.fullName}</td>
                  <td className="py-2 pr-3 text-muted-foreground">{row.departmentName || '—'}</td>
                  <td className="py-2 pr-3">
                    <Badge
                      variant={
                        row.todayStatus === 'LATE' || row.todayStatus === 'ABSENT'
                          ? 'destructive'
                          : row.todayStatus === 'PRESENT'
                            ? 'success'
                            : 'default'
                      }
                    >
                      {row.todayStatus.replace(/_/g, ' ')}
                    </Badge>
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-muted-foreground">
                    {row.checkInAt ? new Date(row.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-muted-foreground">
                    {row.checkOutAt ? new Date(row.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                  </td>
                  <td className="py-2 font-medium text-foreground">
                    {Math.floor((row.workMinutes || 0) / 60)}h {(row.workMinutes || 0) % 60}m
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DashboardSection>

      {sec.biometricDevices && !sec.biometricDevices.available && (
        <DashboardUnavailableBanner
          title="Biometric Hardware Sync Unavailable"
          message={sec.biometricDevices.message}
        />
      )}
    </div>
  );
}

// ============================================================================
// 6. PERSONAL WORKSPACE PRODUCTIVITY DASHBOARD (ZERO ORG LEAKAGE)
// ============================================================================

export function PersonalOverviewView({
  data,
  onOpenTask,
  onRefresh,
}: {
  data: DashboardOverviewResponse;
  onOpenTask: (taskId: string) => void;
  onRefresh: () => Promise<void> | void;
}) {
  const s = data.summary || {};
  const sec = data.sections || {};

  const completionGate = useTaskCompletionAction({
    onCompleted: () => void onRefresh(),
    onTaskUpdated: () => void onRefresh(),
    onOpenTaskDetail: (t) => onOpenTask(t.id),
  });

  const handleToggle = async (t: any) => {
    const done = (t.status?.category || '').toUpperCase() === 'DONE';
    if (done) {
      await completionGate.attemptReopen(t);
    } else {
      await completionGate.attemptComplete(t);
    }
  };

  return (
    <div className="space-y-5">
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
          label="Active Tasks"
          value={s.pendingTasks ?? 0}
          sublabel={`${s.completedTasks ?? 0} completed`}
          icon={CheckSquare}
          tone="sky"
          href="/my-tasks"
        />
        <DashboardMetricCard
          label="Personal Projects"
          value={s.personalProjectsCount ?? 0}
          sublabel={`${s.completionRate !== null && s.completionRate !== undefined ? `${s.completionRate}% rate` : 'No rate yet'}`}
          icon={FolderKanban}
          tone="emerald"
          href="/projects"
        />
        <DashboardMetricCard
          label="Captured Ideas"
          value={s.ideasCount ?? 0}
          sublabel={`${s.convertedIdeasCount ?? 0} converted to tasks`}
          icon={Lightbulb}
          tone="amber"
          href="/ideas"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <DashboardSection
          title="Today's focus"
          description="Your highest-priority personal work right now"
          icon={Target}
          actionHref="/today"
          className="lg:col-span-7"
          isEmpty={!sec.todaysFocus || sec.todaysFocus.length === 0}
          emptyTitle="Clear focus list"
          emptyDescription="Create a task or convert a captured idea to plan your day."
        >
          <div className="space-y-2">
            {(sec.todaysFocus || []).map((t: any) => (
              <TaskPreviewRow
                key={t.id}
                task={t}
                reasonLabel={t.reason}
                onOpenTask={onOpenTask}
                onToggleComplete={handleToggle}
              />
            ))}
          </div>
        </DashboardSection>

        <div className="lg:col-span-5 space-y-5">
          <DashboardSection
            title="Recent personal ideas"
            description="Private brainstorms convertible into tasks"
            icon={Lightbulb}
            actionHref="/ideas"
            isEmpty={!sec.personalIdeas || sec.personalIdeas.length === 0}
            emptyTitle="No saved ideas yet"
          >
            <div className="-mx-1 divide-y divide-border-subtle">
              {(sec.personalIdeas || []).slice(0, 5).map((idea: any) => (
                <Link
                  key={idea.id}
                  href="/ideas"
                  className="flex items-center justify-between px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 text-xs"
                >
                  <span className="font-medium text-foreground truncate">{idea.title}</span>
                  <Badge variant={idea.convertedTaskId ? 'success' : 'default'}>
                    {idea.convertedTaskId ? 'Converted' : 'Idea'}
                  </Badge>
                </Link>
              ))}
            </div>
          </DashboardSection>

          <DashboardSection
            title="Personal time & deadlines"
            description="Private time summary"
            icon={Timer}
          >
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground">Today logged</p>
                <p className="text-sm font-medium font-mono tabular-nums text-foreground">
                  {formatDurationSeconds(sec.personalTime?.todaySeconds || 0)}
                </p>
              </div>
              <div className="p-2.5 rounded-lg border border-border bg-background/50">
                <p className="text-[11px] text-muted-foreground">Upcoming due</p>
                <p className="text-sm font-medium font-mono tabular-nums text-foreground">{(sec.upcoming || []).length} tasks</p>
              </div>
            </div>
          </DashboardSection>
        </div>
      </div>
      {completionGate.renderGateModals()}
    </div>
  );
}

// ============================================================================
// 7. GUEST / VIEWER RESTRICTED WORKSPACE VIEW
// ============================================================================

export function GuestWorkspaceView({
  data,
  onOpenTask,
}: {
  data: DashboardOverviewResponse;
  onOpenTask: (taskId: string) => void;
}) {
  const s = data.summary || {};
  const sec = data.sections || {};

  return (
    <div className="space-y-5">
      <DashboardUnavailableBanner
        tone="info"
        title={s.readOnlyViewer ? 'Restricted viewer collaborator' : 'Scoped guest workspace'}
        message={
          s.expiresAt
            ? `You only see explicitly shared projects and tasks. Temporary access expires ${new Date(s.expiresAt).toLocaleDateString()}.`
            : 'You only see projects and tasks explicitly shared with your guest account.'
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <DashboardMetricCard
          label="Shared projects"
          value={s.sharedProjectsCount ?? 0}
          icon={FolderKanban}
          tone="indigo"
        />
        <DashboardMetricCard
          label="Shared tasks"
          value={s.sharedTasksCount ?? 0}
          sublabel={`${s.completedSharedTasks ?? 0} completed`}
          icon={CheckSquare}
          tone="sky"
        />
        <DashboardMetricCard
          label="Remaining open"
          value={s.pendingSharedTasks ?? 0}
          icon={Clock}
          tone="amber"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DashboardSection
          title="Shared projects"
          icon={FolderKanban}
          isEmpty={!sec.sharedProjects || sec.sharedProjects.length === 0}
          emptyTitle="No shared projects"
        >
          <div className="-mx-1 divide-y divide-border-subtle">
            {(sec.sharedProjects || []).map((p: any) => (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="flex items-center justify-between px-1 py-2.5 rounded-md hover:bg-surface-hover transition-colors duration-150 text-xs"
              >
                <span className="font-medium text-foreground truncate">{p.name}</span>
                <span className="font-mono tabular-nums font-medium text-foreground">{Math.round(p.progress || 0)}%</span>
              </Link>
            ))}
          </div>
        </DashboardSection>

        <DashboardSection
          title="Shared Tasks"
          icon={CheckSquare}
          isEmpty={!sec.sharedTasks || sec.sharedTasks.length === 0}
          emptyTitle="No shared tasks"
        >
          <div className="space-y-2">
            {(sec.sharedTasks || []).map((t: any) => (
              <TaskPreviewRow key={t.id} task={t} onOpenTask={onOpenTask} />
            ))}
          </div>
        </DashboardSection>
      </div>
    </div>
  );
}
