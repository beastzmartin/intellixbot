'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  CreditCard,
  Eye,
  FileCheck2,
  FileText,
  FolderKanban,
  FolderPlus,
  Image as ImageIcon,
  Mail,
  MessageSquare,
  Plus,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Tooltip } from '@/components/ui/Tooltip';
import { AvatarStack, type StackPerson } from '@/components/workspace-ui/AvatarStack';
import { ProgressBar } from '@/components/workspace-ui/ProgressBar';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { approvalsApi } from '@/lib/api/approvals.api';
import { integrationsApi, type Connection } from '@/lib/api/integrations.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { queryCache } from '@/lib/data/query-cache';
import { useAuth } from '@/lib/auth/AuthContext';
import { completionTone, type StatusToken, type Tone } from '@/lib/ui/status-tokens';
import { cn } from '@/lib/utils';
import { canOpenRoute } from '@/lib/workspace/route-access';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { DashboardSection, DashboardUnavailableBanner } from './DashboardWidgetShell';

const ProjectFormModal = dynamic(
  () => import('@/components/projects/ProjectFormModal').then((m) => m.ProjectFormModal),
  { ssr: false },
);

const PRIMARY_GRADIENT_BTN =
  'bg-brand-gradient text-white shadow-[0_4px_14px_-4px_rgba(99,102,241,0.5)] hover:brightness-110 border-0';

export function formatTimeInZone(iso: string | null | undefined, timeZone = 'UTC'): string {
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

export function formatRelativeDate(
  iso: string | null | undefined,
  opts: { prefixFuture?: string; prefixPast?: string } = {},
): string {
  if (!iso) return 'No deadline';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = d.getTime() - Date.now();
  const absSec = Math.round(Math.abs(diffMs) / 1000);
  if (absSec < 60) return diffMs >= 0 ? 'Now' : 'Just now';
  const absMin = Math.round(absSec / 60);
  if (absMin < 60) {
    return diffMs >= 0 ? `${opts.prefixFuture || 'In '}${absMin}m` : `${absMin}m ago`;
  }
  const absHrs = Math.round(absMin / 60);
  if (absHrs < 24) {
    return diffMs >= 0 ? `${opts.prefixFuture || 'In '}${absHrs}h` : `${absHrs}h ago`;
  }
  const absDays = Math.round(absHrs / 24);
  if (absDays <= 30) {
    if (diffMs >= 0) return `${opts.prefixFuture || 'Due in '}${absDays}d`;
    return `${opts.prefixPast ? `${opts.prefixPast} ` : ''}${absDays}d ago`;
  }
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(d);
}

/* ============================================================================
 * 3. DEPARTMENT OVERVIEW & COMPARISON (4-COL BENTO GRID)
 * ========================================================================== */

const DEPT_ACCENTS = [
  {
    tint: 'border-indigo-200/75 from-indigo-50/75 dark:border-indigo-400/20 dark:from-indigo-500/[0.10]',
    topBar: 'from-indigo-500/80 to-violet-500/80',
    badge: 'bg-indigo-100/90 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-200',
  },
  {
    tint: 'border-emerald-200/75 from-emerald-50/75 dark:border-emerald-400/20 dark:from-emerald-500/[0.10]',
    topBar: 'from-emerald-500/80 to-teal-500/80',
    badge: 'bg-emerald-100/90 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-200',
  },
  {
    tint: 'border-amber-200/75 from-amber-50/75 dark:border-amber-400/20 dark:from-amber-500/[0.10]',
    topBar: 'from-amber-500/80 to-orange-500/80',
    badge: 'bg-amber-100/90 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200',
  },
  {
    tint: 'border-sky-200/75 from-sky-50/75 dark:border-sky-400/20 dark:from-sky-500/[0.10]',
    topBar: 'from-sky-500/80 to-indigo-500/80',
    badge: 'bg-sky-100/90 text-sky-700 dark:bg-sky-400/15 dark:text-sky-200',
  },
] as const;

export function DepartmentOverviewWidget({
  departments,
  workloadRows,
  customTitle,
  maxItems = 8,
}: {
  departments: any[];
  workloadRows: any[];
  customTitle?: string;
  maxItems?: number;
}) {
  const { hasPermission } = useWorkspace();
  const canOpenDepartments = canOpenRoute('/departments', hasPermission);
  const list = (departments || []).slice(0, maxItems);

  return (
    <DashboardSection
      widgetId="department_performance"
      title={customTitle || 'Department Overview & Comparison'}
      description="Team distribution, completion progress, and active workload"
      icon={Building2}
      badgeText={departments?.length || 0}
      actionHref="/departments"
      isEmpty={list.length === 0}
      emptyTitle="No departments configured"
      emptyDescription="Create departments to organize teams, ownership, and throughput."
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {list.map((dept: any, idx: number) => {
          const accent = DEPT_ACCENTS[idx % DEPT_ACCENTS.length];
          const assigned = Number(dept.assignedTasks || 0);
          const completed = Number(dept.completedTasks || 0);
          const pending = Number(dept.pendingTasks || 0);
          const overdue = Number(dept.overdueTasks || 0);
          const activeMembers = Number(dept.activeMembers || 0);
          const activeProjects = Number(dept.activeProjects || 0);
          const pct =
            dept.completionRate !== null && dept.completionRate !== undefined
              ? Math.max(0, Math.min(100, Math.round(Number(dept.completionRate))))
              : 0;

          // Cross-reference real workspace members belonging to this department
          const deptPeople: StackPerson[] = (workloadRows || [])
            .filter(
              (m: any) =>
                m.departmentName &&
                dept.name &&
                String(m.departmentName).trim().toLowerCase() === String(dept.name).trim().toLowerCase(),
            )
            .map((m: any) => ({
              id: String(m.userId || m.name),
              name: String(m.name || 'Member'),
              avatarUrl: m.avatarUrl || null,
            }));

          const remainingExtra = Math.max(0, activeMembers - deptPeople.length);

          const statusToken: StatusToken =
            overdue > 0
              ? { label: `${overdue} overdue`, tone: 'danger' }
              : assigned === 0
                ? { label: '0 active tasks', tone: 'neutral' }
                : pct === 100
                  ? { label: 'All complete', tone: 'success' }
                  : pending > 0
                    ? { label: `${pending} active`, tone: 'info' }
                    : { label: 'Steady', tone: 'neutral' };

          // Real proportional distribution bar for mini sparkline row
          const baseTotal = Math.max(1, completed + pending + overdue);
          const doneShare = assigned > 0 ? Math.round((completed / baseTotal) * 100) : 0;
          const activeShare = assigned > 0 ? Math.round((Math.max(0, pending - overdue) / baseTotal) * 100) : 0;
          const overdueShare = assigned > 0 ? Math.round((overdue / baseTotal) * 100) : 0;

          const cardInner = (
            <div
              className={cn(
                'group relative flex h-full flex-col justify-between overflow-hidden rounded-xl border bg-surface/95 bg-gradient-to-b to-surface p-3.5 transition-all duration-150',
                accent.tint,
                canOpenDepartments && 'hover:-translate-y-0.5 hover:shadow-md',
              )}
            >
              {/* Soft top gradient accent strip */}
              <div
                aria-hidden="true"
                className={cn('pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r', accent.topBar)}
              />

              {/* Header: icon badge + completion rate pill */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold',
                      accent.badge,
                    )}
                  >
                    {dept.code ? String(dept.code).slice(0, 3).toUpperCase() : <Building2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  </span>
                  <span
                    className={cn(
                      'rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                      assigned > 0 ? 'bg-surface/80 text-foreground border border-border/70' : 'text-muted-foreground',
                    )}
                  >
                    {pct}%
                  </span>
                </div>

                <p className="mt-2.5 truncate text-[13px] font-semibold text-foreground">
                  {dept.name}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {dept.headName ? `Lead: ${dept.headName}` : activeMembers > 0 ? `${activeProjects} project${activeProjects === 1 ? '' : 's'}` : 'No lead assigned'}
                </p>
              </div>

              {/* Members + AvatarStack (fixed structure even when 0 members) */}
              <div className="mt-3 flex min-h-[24px] items-center justify-between gap-2">
                {deptPeople.length > 0 ? (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AvatarStack people={deptPeople} max={2} />
                    {remainingExtra > 0 && (
                      <span className="font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
                        +{remainingExtra}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-border px-2 text-[10px] font-medium tabular-nums text-muted-foreground">
                    <Users className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                    {activeMembers === 0 ? '0 members' : `${activeMembers} member${activeMembers === 1 ? '' : 's'}`}
                  </span>
                )}
                {deptPeople.length > 0 && (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {activeMembers}
                  </span>
                )}
              </div>

              {/* Progress bar + Mini metric sparkline row */}
              <div className="mt-2.5 space-y-1.5">
                <ProgressBar
                  value={pct}
                  tone={assigned > 0 ? completionTone(dept.completionRate) : 'neutral'}
                  showValue={false}
                  label={`${dept.name} completion`}
                />

                <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums text-muted-foreground">
                  <span className="font-mono truncate">
                    {assigned} {assigned === 1 ? 'task' : 'tasks'}
                  </span>
                  <span
                    aria-hidden="true"
                    className="flex h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-muted"
                    title={`${completed} completed · ${pending} pending · ${overdue} overdue`}
                  >
                    {doneShare > 0 && <span className="h-full bg-success" style={{ width: `${doneShare}%` }} />}
                    {activeShare > 0 && <span className="h-full bg-primary" style={{ width: `${activeShare}%` }} />}
                    {overdueShare > 0 && <span className="h-full bg-destructive" style={{ width: `${overdueShare}%` }} />}
                  </span>
                </div>
              </div>

              {/* Bottom workload status pill */}
              <div className="mt-3 pt-2 border-t border-border-subtle/80">
                <StatusPill tone={statusToken.tone} label={statusToken.label} />
              </div>
            </div>
          );

          return canOpenDepartments ? (
            <Link
              key={dept.id}
              href={`/departments/${dept.id}`}
              className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {cardInner}
            </Link>
          ) : (
            <div key={dept.id}>{cardInner}</div>
          );
        })}
      </div>
    </DashboardSection>
  );
}

/* ============================================================================
 * 4. PROJECT HEALTH & PROGRESS (CIRCULAR RINGS + CREATE PROJECT CTA)
 * ========================================================================== */

function mapProjectHealthStatus(health?: string | null): StatusToken {
  switch ((health || 'ON_TRACK').toUpperCase()) {
    case 'COMPLETED':
      return { label: 'Completed', tone: 'success' };
    case 'ON_TRACK':
      return { label: 'On-Track', tone: 'success' };
    case 'AT_RISK':
      return { label: 'Warning', tone: 'warning' };
    case 'DELAYED':
      return { label: 'Delayed', tone: 'danger' };
    case 'ON_HOLD':
    case 'NOT_STARTED':
    case 'IN_PROGRESS':
    default:
      return { label: 'Steady', tone: 'info' };
  }
}

function CircularProgressRing({ pct, tone }: { pct: number; tone: Tone }) {
  const size = 44;
  const r = 17;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const offset = circ - (clamped / 100) * circ;
  const strokeVar =
    tone === 'success'
      ? 'rgb(var(--success-rgb))'
      : tone === 'warning'
        ? 'rgb(var(--warning-rgb))'
        : tone === 'danger'
          ? 'rgb(var(--destructive-rgb))'
          : 'rgb(var(--primary-rgb))';

  return (
    <div className="relative h-11 w-11 shrink-0">
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="transparent"
          stroke="rgb(var(--border-rgb))"
          strokeWidth="3.5"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="transparent"
          stroke={strokeVar}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-mono text-[10px] font-bold tabular-nums text-foreground">
        {clamped}%
      </span>
    </div>
  );
}

export function ProjectHealthWidget({
  projects,
  workspaceId,
  customTitle,
  maxItems = 5,
  onMutated,
}: {
  projects: any[];
  workspaceId: string;
  customTitle?: string;
  maxItems?: number;
  onMutated?: () => Promise<void> | void;
}) {
  const { user } = useAuth();
  const { hasPermission, isModuleEnabled } = useWorkspace();
  const [createOpen, setCreateOpen] = useState(false);

  const canCreateProject = isModuleEnabled('projects') && hasPermission('project.create');
  const canOpenProject = canOpenRoute('/projects', hasPermission);
  const list = (projects || []).slice(0, maxItems);

  const createButton = canCreateProject ? (
    <Button
      size="sm"
      variant="primary"
      onClick={() => setCreateOpen(true)}
      className={cn('w-full h-9 rounded-xl gap-1.5 text-xs font-semibold', PRIMARY_GRADIENT_BTN)}
    >
      <Plus className="h-3.5 w-3.5" strokeWidth={2} />
      <span>Create Project</span>
    </Button>
  ) : null;

  return (
    <>
      <DashboardSection
        widgetId="project_health_list"
        title={customTitle || 'Project Health & Progress'}
        description="Progress, member allocation, and deadline posture"
        icon={FolderKanban}
        badgeText={projects?.length || 0}
        actionHref="/projects"
        footer={list.length > 0 ? createButton : undefined}
      >
        {list.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center">
            <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-border/80 bg-surface text-primary-ink shadow-xs">
              <FolderPlus className="h-4 w-4" strokeWidth={1.6} />
            </span>
            <p className="text-xs font-semibold text-foreground">No active projects yet</p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Launch your first project to track milestones, team capacity, and completion health here.
            </p>
            {createButton && <div className="mt-4 w-full max-w-xs">{createButton}</div>}
          </div>
        ) : (
          <div className="space-y-2.5">
            {list.map((proj: any) => {
              const pct = Math.max(0, Math.min(100, Math.round(proj.progress || 0)));
              const healthToken = mapProjectHealthStatus(proj.health);
              const memberCount = Number(proj.memberCount || 0);
              const dateLabel = proj.updatedAt
                ? `Updated ${formatRelativeDate(proj.updatedAt)}`
                : proj.dueDate
                  ? formatRelativeDate(proj.dueDate, { prefixFuture: 'Due in ', prefixPast: 'Overdue' })
                  : proj.upcomingMilestone?.targetDate
                    ? `Milestone ${formatRelativeDate(proj.upcomingMilestone.targetDate)}`
                    : 'No deadline';

              const card = (
                <div
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-xl border border-slate-200/75 bg-muted/20 p-3 transition-all duration-150 dark:border-border',
                    canOpenProject && 'hover:border-border-strong hover:bg-surface-hover/50',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <CircularProgressRing pct={pct} tone={healthToken.tone} />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-foreground">
                        {proj.name}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                          {memberCount} member{memberCount === 1 ? '' : 's'}
                        </span>
                        <span>·</span>
                        <span>
                          {proj.completedTasks || 0}/{proj.totalTasks || 0} tasks
                        </span>
                        {(proj.overdueTasks || 0) > 0 && (
                          <>
                            <span>·</span>
                            <span className="font-medium text-destructive-ink">
                              {proj.overdueTasks} overdue
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <StatusPill tone={healthToken.tone} label={healthToken.label} />
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {dateLabel}
                    </span>
                  </div>
                </div>
              );

              return canOpenProject ? (
                <Link
                  key={proj.id}
                  href={`/projects/${proj.id}`}
                  className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {card}
                </Link>
              ) : (
                <div key={proj.id}>{card}</div>
              );
            })}
          </div>
        )}
      </DashboardSection>

      {createOpen && (
        <ProjectFormModal
          isOpen
          onClose={() => setCreateOpen(false)}
          workspaceId={workspaceId}
          currentUserId={user?.id}
          onSaved={() => {
            setCreateOpen(false);
            void onMutated?.();
          }}
        />
      )}
    </>
  );
}

/* ============================================================================
 * 5. TEAM MEMBER WORKLOAD (SEGMENTED BAR + SOFT STATUS PILLS)
 * ========================================================================== */

const WORKLOAD_PILL_MAP: Record<string, StatusToken> = {
  FREE: { label: 'Optimal', tone: 'info' },
  BALANCED: { label: 'Balanced', tone: 'success' },
  BUSY: { label: 'Busy', tone: 'warning' },
  HIGH: { label: 'Heavy Load', tone: 'danger' },
  OVERLOADED: { label: 'Heavy Load', tone: 'danger' },
};

export function TeamWorkloadWidget({
  rows,
  customTitle,
  maxItems = 8,
}: {
  rows: any[];
  customTitle?: string;
  maxItems?: number;
}) {
  const displayRows = (rows || []).slice(0, maxItems);
  const maxActive = Math.max(8, ...displayRows.map((r: any) => Number(r.activeTasks || 0)));

  return (
    <DashboardSection
      widgetId="team_workload_table"
      title={customTitle || 'Team Member Workload'}
      description="Active assigned capacity, overdue count, and load status"
      icon={Users}
      badgeText={rows?.length || 0}
      actionHref="/workload"
      isEmpty={displayRows.length === 0}
      emptyTitle="No workload records in scope"
      emptyDescription="Assigned tasks across active team members will appear here."
    >
      <div className="-mx-5 -mb-5 overflow-x-auto rounded-b-2xl">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <th className="py-2.5 pl-5 pr-3">Member</th>
              <th className="px-3 py-2.5">Capacity</th>
              <th className="px-3 py-2.5 text-right">Active</th>
              <th className="px-3 py-2.5 text-right">Overdue</th>
              <th className="py-2.5 pl-3 pr-5 text-right">Load</th>
            </tr>
          </thead>
          <tbody>
            {displayRows.map((m: any) => {
              const bandKey = String(m.loadBand || 'BALANCED').toUpperCase();
              const band = WORKLOAD_PILL_MAP[bandKey] || {
                label: bandKey.charAt(0) + bandKey.slice(1).toLowerCase(),
                tone: 'neutral' as Tone,
              };
              const active = Number(m.activeTasks || 0);
              const overdue = Number(m.overdueTasks || 0);
              const onTrackActive = Math.max(0, active - overdue);
              const onTrackPct = Math.round((onTrackActive / maxActive) * 100);
              const overduePct = Math.round((overdue / maxActive) * 100);

              return (
                <tr
                  key={m.userId}
                  className="border-b border-border-subtle transition-colors duration-150 last:border-b-0 hover:bg-surface-hover/65"
                >
                  <td className="py-2.5 pl-5 pr-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Tooltip
                        label={m.designation ? `${m.name} · ${m.designation}` : m.name}
                        side="top"
                      >
                        <span className="inline-flex shrink-0 rounded-full">
                          <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                        </span>
                      </Tooltip>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{m.name}</p>
                        {(m.designation || m.departmentName) && (
                          <p className="truncate text-[11px] text-muted-foreground">
                            {m.designation || m.departmentName}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div
                      className="flex h-2 w-24 sm:w-28 overflow-hidden rounded-full bg-muted"
                      title={`${onTrackActive} on-track · ${overdue} overdue`}
                    >
                      {onTrackPct > 0 && (
                        <div className="h-full bg-primary" style={{ width: `${onTrackPct}%` }} />
                      )}
                      {overduePct > 0 && (
                        <div className="h-full bg-destructive" style={{ width: `${overduePct}%` }} />
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-foreground">
                    {active}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    {overdue > 0 ? (
                      <span className="font-semibold text-destructive-ink">{overdue}</span>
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

/* ============================================================================
 * 6. PENDING APPROVALS & PROOF QUEUE (INLINE APPROVE/REJECT + PREVIEW)
 * ========================================================================== */

interface NormalizedQueueItem {
  id: string;
  kind: 'APPROVAL' | 'PROOF';
  title: string;
  subtitle: string;
  status: string;
  categoryLabel: string;
  taskId?: string | null;
  submissionVersion?: number;
  checklistItemId?: string;
  href: string;
  previewImageUrl?: string | null;
  previewAttachments: Array<{ id?: string; name: string; url?: string }>;
  notes?: string | null;
}

function parseAttachments(raw: unknown): Array<{ id?: string; name: string; url?: string }> {
  if (!raw) return [];
  let arr: any[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      return [];
    }
  }
  return arr
    .filter(Boolean)
    .map((item: any, idx: number) => ({
      id: typeof item.id === 'string' ? item.id : undefined,
      name: String(item.originalFileName || item.fileName || item.name || `Attachment ${idx + 1}`),
      url: typeof item.url === 'string' ? item.url : typeof item.thumbnailUrl === 'string' ? item.thumbnailUrl : undefined,
    }));
}

export function ApprovalReviewQueueWidget({
  approvals,
  proofs,
  customTitle,
  maxItems = 6,
  onOpenTask,
  onMutated,
}: {
  approvals: any[];
  proofs: any[];
  customTitle?: string;
  maxItems?: number;
  onOpenTask: (taskId: string) => void;
  onMutated?: () => Promise<void> | void;
}) {
  const { hasPermission } = useWorkspace();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rejectKey, setRejectKey] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [previewItem, setPreviewItem] = useState<NormalizedQueueItem | null>(null);

  const canDecideApprovals =
    hasPermission('approval.decide') ||
    hasPermission('approval.approve') ||
    hasPermission('approval.manage');
  const canReviewProofs =
    hasPermission('checklist.review') ||
    hasPermission('checklist.manage') ||
    hasPermission('checklist.configure') ||
    hasPermission('task.approve');

  const items: NormalizedQueueItem[] = [
    ...(approvals || []).slice(0, maxItems).map((a: any): NormalizedQueueItem => {
      const atts = parseAttachments(a.attachments);
      const imageAtt = atts.find((f) => f.url && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(f.url));
      const deptOrUser = a.department?.name || a.requestedBy?.displayName || a.module || 'Workflow';
      return {
        id: a.id,
        kind: 'APPROVAL',
        title: a.title || `${a.entityType || a.module || 'Task'} Approval`,
        subtitle: `${deptOrUser} · Stage ${a.currentStage || 1}/${a.totalStages || 1} · ${formatRelativeDate(a.requestedAt)}`,
        status: a.status || 'PENDING',
        categoryLabel: a.entityType || a.module || 'APPROVAL',
        taskId: a.taskId || null,
        submissionVersion: a.submissionVersion,
        href: '/approvals',
        previewImageUrl: imageAtt?.url || null,
        previewAttachments: atts,
        notes: a.evidenceDescription || a.revisionNotes || null,
      };
    }),
    ...(proofs || []).slice(0, 4).map((sub: any): NormalizedQueueItem => {
      const atts = parseAttachments(sub.attachments);
      const imageAtt = atts.find((f) => f.url && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(f.url));
      const taskLabel = sub.task?.taskKey ? `${sub.task.taskKey} · ` : '';
      return {
        id: sub.id,
        kind: 'PROOF',
        title: sub.checklistItem?.title || sub.task?.title || 'Checklist proof',
        subtitle: `${taskLabel}${sub.proofType || 'Proof'} · ${formatRelativeDate(sub.submittedAt || sub.createdAt)}`,
        status: sub.status || 'SUBMITTED_FOR_REVIEW',
        categoryLabel: 'PROOF',
        taskId: sub.task?.id || sub.taskId || null,
        checklistItemId: sub.checklistItem?.id || sub.checklistItemId,
        href: '/checklists',
        previewImageUrl: imageAtt?.url || null,
        previewAttachments: atts,
        notes: sub.comment || sub.proofData || null,
      };
    }),
  ];

  const handleApprove = async (item: NormalizedQueueItem) => {
    const key = `${item.kind}:${item.id}`;
    setBusyKey(key);
    setFeedback(null);
    try {
      if (item.kind === 'APPROVAL') {
        await approvalsApi.decide(item.id, {
          decision: 'APPROVE',
          submissionVersion: item.submissionVersion,
          idempotencyKey: `dash-approve-${item.id}-${Date.now()}`,
        });
      } else if (item.checklistItemId) {
        await tasksApi.reviewChecklistItem(item.checklistItemId, { decision: 'APPROVE' });
      }
      setFeedback({ type: 'ok', text: `Approved "${item.title}".` });
      await onMutated?.();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Unable to approve item.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmReject = async (item: NormalizedQueueItem) => {
    const reason = rejectReason.trim();
    if (!reason) {
      setFeedback({ type: 'err', text: 'Please enter a short reason before rejecting.' });
      return;
    }
    const key = `${item.kind}:${item.id}`;
    setBusyKey(key);
    setFeedback(null);
    try {
      if (item.kind === 'APPROVAL') {
        await approvalsApi.decide(item.id, {
          decision: 'REJECT',
          comment: reason,
          submissionVersion: item.submissionVersion,
          idempotencyKey: `dash-reject-${item.id}-${Date.now()}`,
        });
      } else if (item.checklistItemId) {
        await tasksApi.reviewChecklistItem(item.checklistItemId, {
          decision: 'REQUEST_CHANGES',
          rejectionReason: reason,
          comment: reason,
        });
      }
      setRejectKey(null);
      setRejectReason('');
      setFeedback({ type: 'ok', text: `Returned "${item.title}".` });
      await onMutated?.();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Unable to submit rejection.' });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <>
      <DashboardSection
        widgetId="approval_review_queue"
        title={customTitle || 'Pending Approvals & Proof Queue'}
        description="Requests and proof submissions waiting for review"
        icon={FileCheck2}
        badgeText={items.length}
        actionHref="/approvals"
      >
        {feedback && (
          <div
            role="status"
            className={cn(
              'mb-3 rounded-lg border px-3 py-1.5 text-xs font-medium',
              feedback.type === 'ok'
                ? 'border-success/25 bg-success/10 text-success-ink'
                : 'border-destructive/25 bg-destructive/10 text-destructive-ink',
            )}
          >
            {feedback.text}
          </div>
        )}

        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center">
            <span className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-border/80 bg-surface text-success-ink shadow-xs">
              <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
            </span>
            <p className="text-xs font-semibold text-foreground">All caught up</p>
            <p className="mt-0.5 max-w-xs text-xs text-muted-foreground">
              No pending approvals or checklist proof submissions require your decision right now.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((item) => {
              const rowKey = `${item.kind}:${item.id}`;
              const isBusy = busyKey === rowKey;
              const isRejecting = rejectKey === rowKey;
              const canAct = item.kind === 'APPROVAL' ? canDecideApprovals : canReviewProofs;

              return (
                <div
                  key={rowKey}
                  className="rounded-xl border border-slate-200/75 bg-muted/20 p-3 transition-colors duration-150 hover:border-border-strong hover:bg-surface-hover/50 dark:border-border"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        className={cn(
                          'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                          item.kind === 'PROOF'
                            ? 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-400/25 dark:bg-sky-400/10 dark:text-sky-200'
                            : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200',
                        )}
                        aria-hidden="true"
                      >
                        {item.kind === 'PROOF' ? (
                          <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                        ) : (
                          <FileCheck2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-foreground">
                          {item.title}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                          {item.subtitle}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {/* Clickable preview thumbnail or detail inspector */}
                      <button
                        type="button"
                        onClick={() => setPreviewItem(item)}
                        title="Inspect submission details"
                        aria-label={`Preview ${item.title}`}
                        className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-lg border border-border bg-surface text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground cursor-pointer"
                      >
                        {item.previewImageUrl ? (
                          <img
                            src={item.previewImageUrl}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : item.previewAttachments.length > 0 ? (
                          <ImageIcon className="h-3.5 w-3.5 text-primary-ink" strokeWidth={1.5} />
                        ) : (
                          <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
                        )}
                      </button>

                      {canAct && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => void handleApprove(item)}
                            className="h-7 rounded-lg border-success/35 bg-success/10 px-2.5 text-[11px] font-semibold text-success-ink hover:bg-success/20"
                          >
                            <Check className="mr-1 h-3 w-3" strokeWidth={2} />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectKey(isRejecting ? null : rowKey);
                              setRejectReason('');
                            }}
                            className="h-7 rounded-lg border-destructive/30 bg-destructive/10 px-2.5 text-[11px] font-semibold text-destructive-ink hover:bg-destructive/20"
                          >
                            <X className="mr-1 h-3 w-3" strokeWidth={2} />
                            Reject
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {isRejecting && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleConfirmReject(item);
                      }}
                      className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-2.5"
                    >
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Add reason for rejection..."
                        autoFocus
                        className="h-7 min-w-[160px] flex-1 rounded-lg border border-input-border bg-surface px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="destructive"
                        disabled={isBusy}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        Confirm
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setRejectKey(null);
                          setRejectReason('');
                        }}
                        className="h-7 px-2 text-[11px]"
                      >
                        Cancel
                      </Button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </DashboardSection>

      {previewItem && (
        <Dialog
          isOpen
          onClose={() => setPreviewItem(null)}
          title={previewItem.title}
          description={previewItem.subtitle}
        >
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/35 p-3">
              <span className="font-medium text-muted-foreground">Type · Status</span>
              <StatusPill
                tone="warning"
                label={`${previewItem.categoryLabel} · ${previewItem.status.replace(/_/g, ' ')}`}
              />
            </div>

            {previewItem.notes && (
              <div className="rounded-xl border border-border bg-surface p-3">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Notes / Evidence
                </p>
                <p className="whitespace-pre-wrap text-foreground">{previewItem.notes}</p>
              </div>
            )}

            {previewItem.previewImageUrl && (
              <div className="overflow-hidden rounded-xl border border-border bg-muted/20">
                <img
                  src={previewItem.previewImageUrl}
                  alt={previewItem.title}
                  className="max-h-64 w-full object-contain"
                />
              </div>
            )}

            {previewItem.previewAttachments.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Attachments ({previewItem.previewAttachments.length})
                </p>
                <ul className="space-y-1">
                  {previewItem.previewAttachments.map((att, idx) => (
                    <li
                      key={`${att.name}-${idx}`}
                      className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-2.5 py-1.5"
                    >
                      <span className="truncate font-medium text-foreground">{att.name}</span>
                      {att.url ? (
                        <a
                          href={att.url}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-2 shrink-0 font-semibold text-primary-ink hover:underline"
                        >
                          Open
                        </a>
                      ) : att.id ? (
                        <button
                          type="button"
                          onClick={() => void approvalsApi.attachment(att.id!, att.name)}
                          className="ml-2 shrink-0 font-semibold text-primary-ink hover:underline cursor-pointer"
                        >
                          Download
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border-subtle">
              {previewItem.taskId && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const tid = previewItem.taskId!;
                    setPreviewItem(null);
                    onOpenTask(tid);
                  }}
                >
                  Open Task
                </Button>
              )}
              <Link
                href={previewItem.href}
                onClick={() => setPreviewItem(null)}
                className="inline-flex h-8 items-center rounded-lg bg-brand-gradient px-3 text-xs font-semibold text-white hover:brightness-110"
              >
                Open Review Center
              </Link>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

/* ============================================================================
 * 7. OPERATIONS & INTEGRATIONS HEALTH (INTEGRATION ROWS + PLAN/WALLET BAR)
 * ========================================================================== */

const MODULE_LABELS: Record<string, string> = {
  tasks: 'Task Management',
  projects: 'Projects',
  hrms: 'HRMS',
  attendance: 'Attendance Management',
  approvals: 'Approvals',
  departments: 'Departments',
  clients: 'Clients',
  reports: 'Reports',
  integrations: 'Integrations',
  automation: 'Automations',
};

export function OperationsHealthWidget({
  workspaceId,
  integrations,
  billingSummary,
  restrictions,
  enabledModules,
  filterHint,
  customTitle,
  onMutated,
}: {
  workspaceId: string;
  integrations?: Record<string, any>;
  billingSummary?: any;
  restrictions?: any;
  enabledModules: string[];
  filterHint?: string;
  customTitle?: string;
  onMutated?: () => Promise<void> | void;
}) {
  const { hasPermission, isModuleEnabled } = useWorkspace();
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [toggleErr, setToggleErr] = useState<string | null>(null);

  const canReadIntegrations =
    isModuleEnabled('integrations') && hasPermission('integrations.read');
  const canManageIntegrations =
    isModuleEnabled('integrations') && hasPermission('integrations.manage');
  const canOpenIntegrations = canOpenRoute('/integrations', hasPermission);
  const billingHref = canOpenRoute('/billing', hasPermission)
    ? '/billing'
    : '/settings?tab=billing';

  useEffect(() => {
    if (!workspaceId || !canReadIntegrations) {
      setConnections(null);
      return;
    }
    let alive = true;
    queryCache
      .fetch(
        [workspaceId, 'integrations', 'connections'],
        () => integrationsApi.connections(workspaceId),
        { staleMs: 60_000 },
      )
      .then((rows) => {
        if (alive && Array.isArray(rows)) setConnections(rows);
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [workspaceId, canReadIntegrations]);

  const handleToggleConnection = async (conn: Connection) => {
    if (!canManageIntegrations || togglingId) return;
    setTogglingId(conn.id);
    setToggleErr(null);
    try {
      const updated = await integrationsApi.setEnabled(workspaceId, conn.id, !conn.isEnabled);
      setConnections((prev) =>
        (prev || []).map((c) => (c.id === conn.id ? updated : c)),
      );
      queryCache.invalidate([workspaceId, 'integrations']);
      await onMutated?.();
    } catch (err: any) {
      setToggleErr(err?.message || 'Unable to update integration.');
    } finally {
      setTogglingId(null);
    }
  };

  const waConn = connections?.find((c) => c.providerKey === 'WHATSAPP_CLOUD');
  const smtpConn = connections?.find((c) => c.providerKey === 'SMTP');

  const waRawStatus = String(integrations?.whatsappOtp?.status || 'UNKNOWN').toUpperCase();
  const waLive = waConn ? waConn.isEnabled && waConn.status === 'CONNECTED' : waRawStatus === 'ACTIVE';
  const waSubtitle = waConn
    ? `${waConn.externalAccount || waConn.name} · ${waConn.isEnabled ? 'Enabled' : 'Paused'}`
    : waRawStatus === 'ACTIVE'
      ? 'IntellixAPI gateway active'
      : waRawStatus === 'DEV_FALLBACK_ONLY'
        ? 'Development fallback mode'
        : 'Platform gateway status';

  const emailRawStatus = String(integrations?.email?.status || 'NOT_CONFIGURED').toUpperCase();
  const emailLive = smtpConn
    ? smtpConn.isEnabled && smtpConn.status === 'CONNECTED'
    : emailRawStatus === 'ACTIVE';
  const emailSubtitle = smtpConn
    ? `${smtpConn.externalAccount || smtpConn.name} · ${smtpConn.isEnabled ? 'Enabled' : 'Paused'}`
    : emailRawStatus === 'ACTIVE'
      ? 'Workspace email active'
      : 'Not configured';

  const integrationRows = [
    {
      id: 'whatsapp',
      label: 'WhatsApp Messaging',
      subtitle: waSubtitle,
      isLive: waLive,
      statusLabel: waConn
        ? waConn.isEnabled
          ? 'Active'
          : 'Paused'
        : waRawStatus === 'ACTIVE'
          ? 'Active'
          : waRawStatus === 'DEV_FALLBACK_ONLY'
            ? 'Fallback'
            : 'Inactive',
      connection: waConn,
      icon: MessageSquare,
      iconClass:
        'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200',
    },
    {
      id: 'email',
      label: 'Email / SMTP Delivery',
      subtitle: emailSubtitle,
      isLive: emailLive,
      statusLabel: smtpConn
        ? smtpConn.isEnabled
          ? 'Active'
          : 'Paused'
        : emailRawStatus === 'ACTIVE'
          ? 'Active'
          : 'Not set',
      connection: smtpConn,
      icon: Mail,
      iconClass:
        'border-sky-200/80 bg-sky-50 text-sky-700 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200',
    },
  ];

  // Format suite module labels strictly from real enabledModules
  const suiteSummary = (enabledModules || [])
    .filter((m) => ['tasks', 'hrms', 'attendance', 'projects', 'approvals'].includes(m.toLowerCase()))
    .slice(0, 3)
    .map((m) => MODULE_LABELS[m.toLowerCase()] || m)
    .join(' + ');

  return (
    <DashboardSection
      widgetId="operations_health"
      title={customTitle || 'Operations & Integrations Health'}
      description={filterHint || 'Messaging channels, delivery health, and plan allocation'}
      icon={Sparkles}
      actionHref={canOpenIntegrations ? '/integrations' : undefined}
      actionLabel="Integrations"
    >
      <div className="space-y-3">
        {toggleErr && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive-ink">
            {toggleErr}
          </div>
        )}

        <div className="space-y-2">
          {integrationRows.map((row) => {
            const Icon = row.icon;
            const conn = row.connection;
            const showSwitch = Boolean(conn && canManageIntegrations);
            return (
              <div
                key={row.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/75 bg-muted/20 px-3.5 py-2.5 transition-colors hover:border-border-strong dark:border-border"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
                      row.iconClass,
                    )}
                    aria-hidden="true"
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-xs font-semibold text-foreground">{row.label}</p>
                      <span className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-surface px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            row.isLive ? 'bg-success' : 'bg-warning',
                          )}
                          aria-hidden="true"
                        />
                        {row.statusLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {row.subtitle}
                    </p>
                  </div>
                </div>

                {showSwitch && conn ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={conn.isEnabled}
                    aria-label={`Toggle ${row.label}`}
                    disabled={togglingId === conn.id}
                    onClick={() => void handleToggleConnection(conn)}
                    className={cn(
                      'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                      conn.isEnabled
                        ? 'border-primary bg-primary'
                        : 'border-border-strong bg-muted',
                    )}
                  >
                    <span
                      className={cn(
                        'inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform duration-150',
                        conn.isEnabled ? 'translate-x-4' : 'translate-x-0.5',
                      )}
                    />
                  </button>
                ) : canOpenIntegrations && !row.isLive ? (
                  <Link
                    href="/integrations"
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:text-primary-ink"
                  >
                    Configure
                    <ArrowUpRight className="h-3 w-3" strokeWidth={1.6} />
                  </Link>
                ) : null}
              </div>
            );
          })}
        </div>

        {billingSummary?.available && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200/75 bg-gradient-to-r from-indigo-50/80 via-surface to-violet-50/60 p-3.5 dark:border-indigo-400/20 dark:from-indigo-500/[0.12] dark:via-surface dark:to-violet-500/[0.08]">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-indigo-200/80 bg-surface text-primary-ink shadow-xs dark:border-indigo-400/25">
                <CreditCard className="h-4 w-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-xs font-semibold text-foreground">
                    {billingSummary.planName}
                  </p>
                  <StatusPill
                    tone={String(billingSummary.status).toUpperCase() === 'ACTIVE' ? 'success' : 'warning'}
                    label={String(billingSummary.status || 'Active')}
                  />
                </div>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground tabular-nums">
                  {suiteSummary || 'Workspace Suite'} · {billingSummary.activeMembers}/
                  {billingSummary.memberLimit} seats ·{' '}
                  <span className="font-mono font-medium text-foreground">
                    {(Number(billingSummary.walletBalanceCents || 0) / 100).toFixed(2)}{' '}
                    {billingSummary.walletCurrency}
                  </span>
                </p>
              </div>
            </div>
            <Link
              href={billingHref}
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-3 text-xs font-semibold transition-all',
                PRIMARY_GRADIENT_BTN,
              )}
            >
              Manage
            </Link>
          </div>
        )}

        {restrictions && !restrictions.canManageBilling && (
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            Owner-only billing and ownership transfer controls are restricted.
          </p>
        )}
      </div>
    </DashboardSection>
  );
}

/* ============================================================================
 * 8. RECENT WORKSPACE ACTIVITY (COLOR ICON + ACTION + AVATAR PILL + TIME)
 * ========================================================================== */

function describeActivity(act: any): {
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: string | number }>;
  toneClass: string;
} {
  const rawType = String(act.activityType || act.actionType || 'task.updated').toLowerCase();
  const newVal = act.newValue ? String(act.newValue) : '';
  const field = act.changedField ? String(act.changedField).replace(/_/g, ' ') : '';

  if (rawType.includes('complet') || (rawType.includes('status') && /done|complet/i.test(newVal))) {
    return {
      label: newVal ? `Marked task ${newVal}` : 'Completed task',
      icon: CheckCircle2,
      toneClass: 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200',
    };
  }
  if (rawType.includes('creat')) {
    return {
      label: 'Created a task',
      icon: Plus,
      toneClass: 'border-indigo-200/80 bg-indigo-50 text-indigo-700 dark:border-indigo-400/20 dark:bg-indigo-400/10 dark:text-indigo-200',
    };
  }
  if (rawType.includes('assign')) {
    return {
      label: newVal ? `Assigned task to ${newVal}` : 'Updated task assignment',
      icon: Users,
      toneClass: 'border-sky-200/80 bg-sky-50 text-sky-700 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200',
    };
  }
  if (rawType.includes('comment')) {
    return {
      label: 'Commented on task',
      icon: MessageSquare,
      toneClass: 'border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-400/20 dark:bg-violet-400/10 dark:text-violet-200',
    };
  }
  if (rawType.includes('approv') || rawType.includes('proof')) {
    return {
      label: newVal ? `Approval update: ${newVal}` : 'Updated approval status',
      icon: FileCheck2,
      toneClass: 'border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200',
    };
  }
  if (rawType.includes('due') || rawType.includes('schedule')) {
    return {
      label: 'Adjusted task schedule',
      icon: Calendar,
      toneClass: 'border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200',
    };
  }
  if (rawType.includes('delet') || rawType.includes('archiv') || rawType.includes('reject')) {
    return {
      label: rawType.replace(/[._]/g, ' '),
      icon: AlertTriangle,
      toneClass: 'border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200',
    };
  }
  const readable = field
    ? `Updated ${field}${newVal ? ` to ${newVal}` : ''}`
    : rawType
        .replace(/^task\./, '')
        .replace(/[._]/g, ' ')
        .replace(/^\w/, (c) => c.toUpperCase());

  return {
    label: readable,
    icon: Activity,
    toneClass: 'border-slate-200/80 bg-slate-50 text-slate-700 dark:border-slate-400/20 dark:bg-slate-400/10 dark:text-slate-200',
  };
}

export function RecentActivityFeedWidget({
  activities,
  timezone,
  customTitle,
  maxItems = 8,
  onOpenTask,
}: {
  activities: any[];
  timezone: string;
  customTitle?: string;
  maxItems?: number;
  onOpenTask: (taskId: string) => void;
}) {
  const list = (activities || []).slice(0, maxItems);

  return (
    <DashboardSection
      widgetId="recent_activity"
      title={customTitle || 'Recent Workspace Activity'}
      description="Live task events across authorized projects and teams"
      icon={Activity}
      actionHref="/activity"
      isEmpty={list.length === 0}
      emptyTitle="No recent activity recorded"
      emptyDescription="Task updates, completions, and comments will stream here in real time."
    >
      <div className="space-y-1">
        {list.map((act: any) => {
          const meta = describeActivity(act);
          const Icon = meta.icon;
          const actorName = act.actor?.displayName || 'Workspace User';
          const timeStr = formatTimeInZone(act.createdAt, timezone);
          const relStr = formatRelativeDate(act.createdAt);
          const canOpen = Boolean(act.taskId);

          const row = (
            <div
              className={cn(
                'flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-xs transition-colors duration-150',
                canOpen ? 'cursor-pointer hover:bg-surface-hover/70' : 'hover:bg-surface-hover/35',
              )}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
                    meta.toneClass,
                  )}
                  aria-hidden="true"
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>

                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate font-medium text-foreground">{meta.label}</span>
                  <span className="inline-flex max-w-[140px] shrink-0 items-center gap-1 rounded-full border border-border/80 bg-muted/60 py-0.5 pl-0.5 pr-2 text-[11px] font-medium text-foreground">
                    <Avatar
                      name={actorName}
                      src={act.actor?.avatarUrl}
                      size="sm"
                      className="h-4 w-4 text-[9px]"
                    />
                    <span className="truncate">{actorName}</span>
                  </span>
                </div>
              </div>

              <Tooltip label={timeStr} side="top">
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {relStr === 'Now' || relStr.endsWith('ago') ? relStr : timeStr}
                </span>
              </Tooltip>
            </div>
          );

          return canOpen ? (
            <button
              key={act.id}
              type="button"
              onClick={() => onOpenTask(act.taskId)}
              className="block w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {row}
            </button>
          ) : (
            <div key={act.id}>{row}</div>
          );
        })}
      </div>
    </DashboardSection>
  );
}
