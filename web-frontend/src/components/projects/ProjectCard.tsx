'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  Flag,
  Layers,
  ShieldAlert,
  Star,
} from 'lucide-react';
import type { Project } from '@/lib/api/projects.api';
import {
  ProjectEmblem,
  computeDeadlineState,
  describeLatestActivity,
  formatCompactDate,
  getClientClassification,
  getPriorityMeta,
  getProjectAccentColor,
  getStatusMeta,
  getVisibilityMeta,
} from '@/components/projects/ProjectEmblem';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import { cn } from '@/lib/utils';

interface ProjectCardProps {
  project: Project;
  variant?: 'grid' | 'kanban';
  canCreateProject?: boolean;
  onToggleBookmark: (project: Project, e?: React.MouseEvent) => void;
  onEdit: (project: Project) => void;
  onManageMembers: (project: Project) => void;
  onManageDepartments: (project: Project) => void;
  onDuplicate: (project: Project) => void;
  onSaveTemplate: (project: Project) => void;
  onChangeOwner: (project: Project) => void;
  onArchive: (project: Project) => void;
  onDelete: (project: Project) => void;
  onRefresh: () => void;
  onNotify?: (tone: 'success' | 'error', message: string) => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent, project: Project) => void;
}

function getInitials(name?: string | null): string {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function ProjectCard({
  project,
  variant = 'grid',
  canCreateProject = true,
  onToggleBookmark,
  onEdit,
  onManageMembers,
  onManageDepartments,
  onDuplicate,
  onSaveTemplate,
  onChangeOwner,
  onArchive,
  onDelete,
  onRefresh,
  onNotify,
  draggable,
  onDragStart,
}: ProjectCardProps) {
  const router = useRouter();
  const [membersOpen, setMembersOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);

  const accent = getProjectAccentColor(project.color);
  const statusMeta = getStatusMeta(project.status);
  const priorityMeta = getPriorityMeta(project.priority);
  const visibilityMeta = getVisibilityMeta(project.visibility);
  const VisibilityIcon = visibilityMeta.Icon;
  const deadline = computeDeadlineState(project);
  const clientInfo = getClientClassification(project);
  const activityInfo = describeLatestActivity(project.latestActivity, project.updatedAt);

  const totalTasks = project.taskCount ?? 0;
  const completedTasks = project.completedTaskCount ?? 0;
  const activeTasks = project.activeTaskCount ?? Math.max(0, totalTasks - completedTasks);
  const overdueTasks = project.overdueTaskCount ?? 0;
  const pendingApprovals = project.pendingApprovalCount ?? 0;
  const totalMilestones = project.milestoneCount ?? project.milestones?.length ?? 0;
  const completedMilestones = project.completedMilestoneCount ?? 0;
  const progress = Math.max(0, Math.min(100, project.progress ?? 0));
  const hasTasks = totalTasks > 0 || (project.progressCalculationMode === 'MANUAL' && progress > 0);

  const labels = project.labels || [];
  const visibleLabels = labels.slice(0, 2);
  const hiddenLabels = labels.slice(2);

  const members = project.members || [];
  const totalMembers = project.memberCount ?? members.length;
  const visibleMembers = members.slice(0, 3);
  const extraMemberCount = Math.max(0, totalMembers - visibleMembers.length);

  const departments = project.departments || [];
  const isKanban = variant === 'kanban';

  const handleCardClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, select, [role="menu"], [data-no-card-nav="true"]')) {
      return;
    }
    router.push(`/projects/${project.id}`);
  };

  return (
    <article
      draggable={draggable}
      onDragStart={onDragStart ? (e) => onDragStart(e, project) : undefined}
      onClick={handleCardClick}
      className={cn(
        'group relative flex flex-col justify-between rounded-xl border border-border bg-surface transition-all duration-150 cursor-pointer',
        'hover:border-border/90 hover:shadow-[0_4px_16px_-6px_rgba(15,23,42,0.08)] dark:hover:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.45)]',
        isKanban ? 'p-3.5' : 'p-4',
        draggable && 'active:cursor-grabbing',
      )}
    >
      {/* Subtle left accent bar matching custom project color */}
      <span
        aria-hidden="true"
        className="absolute left-0 top-3.5 bottom-3.5 w-[3px] rounded-r-full transition-opacity opacity-75 group-hover:opacity-100"
        style={{ backgroundColor: accent }}
      />

      <div className="space-y-3 pl-1.5">
        {/* Row 1: Identity, Key, Favorite, Visibility, Actions */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <ProjectEmblem
              icon={project.icon}
              color={project.color}
              name={project.name}
              size={isKanban ? 'sm' : 'md'}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Link
                  href={`/projects/${project.id}`}
                  className={cn(
                    'font-semibold text-foreground hover:text-primary transition-colors truncate max-w-full leading-snug',
                    isKanban ? 'text-[13.5px]' : 'text-[14.5px]',
                  )}
                >
                  {project.name}
                </Link>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                <span className="inline-flex items-center rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground leading-none">
                  {project.identifierPrefix}
                </span>
                <span
                  data-no-card-nav="true"
                  title={`${visibilityMeta.label}: ${visibilityMeta.description}`}
                  className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted-foreground"
                >
                  <VisibilityIcon className="h-3 w-3 shrink-0" />
                  {!isKanban && <span>{visibilityMeta.label}</span>}
                </span>
              </div>
            </div>
          </div>

          <div
            data-no-card-nav="true"
            className="flex items-center gap-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={(e) => onToggleBookmark(project, e)}
              aria-label={project.isBookmarked ? `Remove ${project.name} from favorites` : `Add ${project.name} to favorites`}
              aria-pressed={Boolean(project.isBookmarked)}
              title={project.isBookmarked ? 'Favorited project' : 'Add to favorites'}
              className={cn(
                'inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent transition-colors',
                project.isBookmarked
                  ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/10'
                  : 'text-muted-foreground/70 hover:text-amber-500 hover:bg-muted/70',
              )}
            >
              <Star className={cn('h-3.5 w-3.5', project.isBookmarked && 'fill-amber-400')} />
            </button>
            <ProjectActionMenu
              project={project}
              canCreateProject={canCreateProject}
              onEdit={onEdit}
              onManageMembers={onManageMembers}
              onManageDepartments={onManageDepartments}
              onDuplicate={onDuplicate}
              onSaveTemplate={onSaveTemplate}
              onChangeOwner={onChangeOwner}
              onArchive={onArchive}
              onDelete={onDelete}
              onRefresh={onRefresh}
              onNotify={onNotify}
            />
          </div>
        </div>

        {/* Row 2: Description */}
        {!isKanban && (
          <p className="text-xs leading-relaxed text-muted-foreground line-clamp-2 min-h-[2.4rem]">
            {project.description?.trim()
              ? project.description
              : 'No project summary added yet.'}
          </p>
        )}

        {/* Row 3: Status, Priority, Client/Internal & Tags */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-tight',
              statusMeta.badgeClass,
            )}
          >
            <span
              className="h-1.5 w-1.5 rounded-full shrink-0"
              style={{ backgroundColor: statusMeta.dotColor }}
            />
            {statusMeta.label}
          </span>

          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-tight',
              priorityMeta.badgeClass,
            )}
            title={`Priority: ${priorityMeta.label}`}
          >
            <Flag className="h-2.5 w-2.5 shrink-0" />
            {priorityMeta.label}
          </span>

          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-tight max-w-[140px]',
              clientInfo.isClient
                ? 'border-indigo-200/80 bg-indigo-50/70 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300'
                : 'border-border bg-background text-muted-foreground',
            )}
            title={clientInfo.isClient ? `Client project: ${clientInfo.label}` : 'Internal workspace project'}
          >
            {clientInfo.isClient ? (
              <Briefcase className="h-2.5 w-2.5 shrink-0" />
            ) : (
              <Layers className="h-2.5 w-2.5 shrink-0" />
            )}
            <span className="truncate">{clientInfo.label}</span>
          </span>

          {!isKanban &&
            visibleLabels.map((l) => (
              <span
                key={l.labelId}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5 text-[10.5px] text-muted-foreground leading-tight max-w-[96px]"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: l.label.color || '#64748b' }}
                />
                <span className="truncate">{l.label.name}</span>
              </span>
            ))}

          {!isKanban && hiddenLabels.length > 0 && (
            <div className="relative" data-no-card-nav="true">
              <button
                type="button"
                onClick={() => setTagsOpen((v) => !v)}
                onBlur={() => setTimeout(() => setTagsOpen(false), 150)}
                className="inline-flex items-center rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10.5px] font-mono tabular-nums text-muted-foreground hover:text-foreground"
                title={hiddenLabels.map((h) => h.label.name).join(', ')}
              >
                +{hiddenLabels.length}
              </button>
              {tagsOpen && (
                <div className="absolute left-0 top-full mt-1 z-30 min-w-[150px] rounded-lg border border-border bg-surface p-2 shadow-md space-y-1">
                  {hiddenLabels.map((l) => (
                    <div key={l.labelId} className="flex items-center gap-1.5 text-[11px] text-foreground">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: l.label.color || '#64748b' }}
                      />
                      <span className="truncate">{l.label.name}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Row 4: Progress & Execution Metrics */}
        <div className="rounded-lg border border-border-subtle bg-background/60 px-3 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">
              {hasTasks ? 'Progress' : 'Task progress'}
            </span>
            {hasTasks ? (
              <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground">
                {progress}%
                <span className="font-normal text-muted-foreground ml-1">
                  ({completedTasks}/{totalTasks})
                </span>
              </span>
            ) : (
              <span className="text-[11px] text-muted-foreground">No tasks yet</span>
            )}
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${hasTasks ? Math.max(progress, completedTasks > 0 ? 4 : 0) : 0}%`,
                backgroundColor: progress === 100 ? '#059669' : accent,
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground flex-wrap">
            <div className="flex items-center gap-2.5 flex-wrap font-mono tabular-nums">
              <span title="Active open tasks">
                <strong className="font-medium text-foreground">{activeTasks}</strong> open
              </span>
              {overdueTasks > 0 && (
                <span
                  className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400"
                  title={`${overdueTasks} overdue task${overdueTasks === 1 ? '' : 's'}`}
                >
                  <AlertTriangle className="h-3 w-3" />
                  {overdueTasks} overdue
                </span>
              )}
              {pendingApprovals > 0 && (
                <span
                  className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400"
                  title={`${pendingApprovals} pending approval${pendingApprovals === 1 ? '' : 's'}`}
                >
                  <ShieldAlert className="h-3 w-3" />
                  {pendingApprovals} approval{pendingApprovals === 1 ? '' : 's'}
                </span>
              )}
            </div>

            {totalMilestones > 0 ? (
              <span
                className="inline-flex items-center gap-1 font-mono tabular-nums text-[11px] text-muted-foreground"
                title="Completed milestones"
              >
                <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                {completedMilestones}/{totalMilestones} milestones
              </span>
            ) : (
              !isKanban && <span className="text-[11px] text-muted-foreground/80">No milestones</span>
            )}
          </div>
        </div>

        {/* Row 5: Schedule & Next Milestone */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground font-mono tabular-nums">
              <Calendar className="h-3 w-3 shrink-0" />
              {project.startDate || project.dueDate ? (
                <>
                  <span>{project.startDate ? formatCompactDate(project.startDate) : 'TBD'}</span>
                  <span className="text-muted-foreground/60">→</span>
                  <span>{project.dueDate ? formatCompactDate(project.dueDate) : 'No end'}</span>
                </>
              ) : (
                <span>Unscheduled</span>
              )}
            </span>

            {deadline.tone !== 'none' && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium leading-none',
                  deadline.tone === 'overdue' &&
                    'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300',
                  deadline.tone === 'today' &&
                    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
                  deadline.tone === 'soon' &&
                    'border-amber-200/80 bg-amber-50/60 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300',
                  deadline.tone === 'scheduled' &&
                    'border-border bg-muted/40 text-muted-foreground',
                  deadline.tone === 'completed' &&
                    'border-emerald-200/80 bg-emerald-50/70 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300',
                )}
              >
                <Clock className="h-2.5 w-2.5" />
                {deadline.label}
              </span>
            )}
          </div>

          {!isKanban && project.nextMilestone && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-muted/25 px-2.5 py-1.5 text-[11px]">
              <span className="flex items-center gap-1.5 min-w-0 text-foreground">
                <Flag
                  className={cn(
                    'h-3 w-3 shrink-0',
                    project.nextMilestone.isOverdue ? 'text-rose-600' : 'text-primary',
                  )}
                />
                <span className="truncate font-medium">Next: {project.nextMilestone.title}</span>
              </span>
              <span
                className={cn(
                  'font-mono tabular-nums shrink-0 text-[10.5px]',
                  project.nextMilestone.isOverdue
                    ? 'text-rose-600 dark:text-rose-400 font-medium'
                    : 'text-muted-foreground',
                )}
              >
                {formatCompactDate(project.nextMilestone.targetDate)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Footer: Owner, Departments, Member Stack + Recent Activity + Open Link */}
      <div className="mt-3.5 pt-3 pl-1.5 border-t border-border-subtle space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          {/* Owner & Departments */}
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="inline-flex h-6 w-6 rounded-full border border-border bg-muted text-[10px] font-semibold text-foreground items-center justify-center shrink-0"
              title={`Owner: ${project.owner?.displayName || 'Unassigned'}`}
            >
              {getInitials(project.owner?.displayName)}
            </span>
            <div className="min-w-0">
              <p className="text-[11.5px] font-medium text-foreground truncate">
                {project.owner?.displayName || 'Unassigned owner'}
              </p>
              {!isKanban && departments.length > 0 && (
                <p className="text-[10.5px] text-muted-foreground truncate">
                  {departments.slice(0, 2).map((d) => d.department?.name).filter(Boolean).join(', ')}
                  {departments.length > 2 ? ` +${departments.length - 2}` : ''}
                </p>
              )}
            </div>
          </div>

          {/* Member Avatar Stack */}
          <div className="relative flex items-center shrink-0" data-no-card-nav="true">
            <button
              type="button"
              onClick={() => setMembersOpen((v) => !v)}
              onBlur={() => setTimeout(() => setMembersOpen(false), 180)}
              aria-label={`${totalMembers} assigned team member${totalMembers === 1 ? '' : 's'}`}
              className="flex items-center -space-x-1.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              {visibleMembers.map((m) => (
                <span
                  key={m.id || m.userId}
                  title={`${m.user?.displayName || 'Member'} (${m.role.replace(/_/g, ' ').toLowerCase()})`}
                  className="inline-flex h-6 w-6 rounded-full border-2 border-surface bg-muted text-[9.5px] font-semibold text-foreground items-center justify-center ring-1 ring-border/70"
                >
                  {getInitials(m.user?.displayName)}
                </span>
              ))}
              {extraMemberCount > 0 && (
                <span className="inline-flex h-6 px-1.5 min-w-[24px] rounded-full border-2 border-surface bg-background text-[10px] font-mono font-medium text-muted-foreground items-center justify-center ring-1 ring-border">
                  +{extraMemberCount}
                </span>
              )}
            </button>

            {membersOpen && (
              <div className="absolute right-0 bottom-full mb-1.5 z-40 w-56 rounded-xl border border-border bg-surface p-2.5 shadow-lg space-y-1.5 text-xs">
                <div className="flex items-center justify-between border-b border-border-subtle pb-1.5">
                  <span className="font-semibold text-foreground">Assigned team</span>
                  <span className="font-mono tabular-nums text-[10.5px] text-muted-foreground">
                    {totalMembers} total
                  </span>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1">
                  {members.map((m) => (
                    <div key={m.id || m.userId} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate text-foreground">{m.user?.displayName || 'Member'}</span>
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        {m.role.replace(/_/g, ' ').toLowerCase()}
                      </span>
                    </div>
                  ))}
                  {extraMemberCount > 0 && (
                    <p className="text-[10.5px] text-muted-foreground pt-0.5">
                      +{extraMemberCount} more in full roster
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Recent Activity + Quick Open */}
        {!isKanban && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate" title={activityInfo.summary}>
              {activityInfo.summary}
              {activityInfo.timeLabel ? ` · ${activityInfo.timeLabel}` : ''}
            </span>
            <Link
              href={`/projects/${project.id}`}
              className="inline-flex items-center gap-0.5 font-medium text-primary hover:text-primary/80 shrink-0 transition-colors"
            >
              <span>Open</span>
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        )}
      </div>
    </article>
  );
}
