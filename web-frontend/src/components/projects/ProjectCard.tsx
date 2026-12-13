'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Briefcase, Flag, ShieldAlert, Star } from 'lucide-react';
import type { Project } from '@/lib/api/projects.api';
import {
  ProjectEmblem,
  computeDeadlineState,
  describeLatestActivity,
  formatCompactDate,
  getClientClassification,
  getVisibilityMeta,
} from '@/components/projects/ProjectEmblem';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import { cn } from '@/lib/utils';
import { TONE_CLASSES, priorityToken, projectHealthToken, projectStatusToken, type Tone } from '@/lib/ui/status-tokens';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { ProgressBar } from '@/components/workspace-ui/ProgressBar';
import { AvatarStack } from '@/components/workspace-ui/AvatarStack';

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

const DEADLINE_TONE: Record<string, Tone> = { overdue: 'danger', today: 'warning', soon: 'warning', completed: 'success', scheduled: 'neutral', none: 'neutral' };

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
  const status = projectStatusToken(project.status);
  const health = project.status === 'COMPLETED' ? null : projectHealthToken(project.progressStatus);
  const prio = priorityToken(project.priority);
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

  const members = project.members || [];
  const people = members.map((m) => ({ id: m.id || m.userId, name: m.user?.displayName || 'Member', avatarUrl: (m.user as { avatarUrl?: string | null } | undefined)?.avatarUrl }));
  const totalMembers = project.memberCount ?? members.length;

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
        'group relative flex cursor-pointer flex-col rounded-xl border border-border bg-surface transition-colors duration-150 hover:border-border-strong',
        isKanban ? 'gap-3 p-3.5' : 'gap-4 p-4',
        draggable && 'active:cursor-grabbing',
      )}
    >
      {/* Identity */}
      <div className="flex items-start gap-3">
        <ProjectEmblem icon={project.icon} color={project.color} name={project.name} size={isKanban ? 'sm' : 'md'} />
        <div className="min-w-0 flex-1">
          <Link
            href={`/projects/${project.id}`}
            className={cn('block truncate font-semibold leading-snug text-foreground hover:text-primary-ink', isKanban ? 'text-[13px]' : 'text-sm')}
          >
            {project.name}
          </Link>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="font-mono text-[11px]">{project.identifierPrefix}</span>
            <span aria-hidden>·</span>
            {clientInfo.isClient ? (
              <span className="inline-flex min-w-0 items-center gap-1" title={`Client project: ${clientInfo.label}`}>
                <Briefcase className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden />
                <span className="truncate">{clientInfo.label}</span>
              </span>
            ) : (
              <span className="truncate">
                {departments.length > 0
                  ? departments.slice(0, 2).map((d) => d.department?.name).filter(Boolean).join(', ')
                  : 'Internal'}
              </span>
            )}
            {!isKanban && (
              <span title={`${visibilityMeta.label}: ${visibilityMeta.description}`} className="inline-flex shrink-0" data-no-card-nav="true">
                <VisibilityIcon className="h-3 w-3" />
                <span className="sr-only">{visibilityMeta.label}</span>
              </span>
            )}
          </p>
        </div>
        <div data-no-card-nav="true" className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={(e) => onToggleBookmark(project, e)}
            aria-label={project.isBookmarked ? `Remove ${project.name} from favorites` : `Add ${project.name} to favorites`}
            aria-pressed={Boolean(project.isBookmarked)}
            className={cn(
              'inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-surface-hover',
              project.isBookmarked ? 'text-warning' : 'text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            )}
          >
            <Star className={cn('h-3.5 w-3.5', project.isBookmarked && 'fill-current')} strokeWidth={1.5} />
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

      {!isKanban && project.description?.trim() && (
        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{project.description}</p>
      )}

      {/* Where it stands */}
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusPill tone={status.tone} label={status.label} />
        {health && health.tone !== 'neutral' && health.tone !== 'info' && <StatusPill tone={health.tone} label={health.label} />}
        {(project.priority === 'URGENT' || project.priority === 'HIGH') && (
          <span className={cn('inline-flex items-center gap-1 text-[11px] font-medium', TONE_CLASSES[prio.tone].text)}>
            <Flag className="h-3 w-3" strokeWidth={1.75} aria-hidden />
            {prio.label}
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        {hasTasks ? (
          <>
            <ProgressBar value={progress} label={`${project.name} progress`} tone={progress === 100 ? 'success' : undefined} />
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
              <span>
                {completedTasks}/{totalTasks} tasks done
              </span>
              {overdueTasks > 0 && (
                <span className="inline-flex items-center gap-1 text-destructive-ink">
                  <AlertTriangle className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                  {overdueTasks} overdue
                </span>
              )}
              {pendingApprovals > 0 && (
                <span className="inline-flex items-center gap-1 text-warning-ink">
                  <ShieldAlert className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                  {pendingApprovals} to approve
                </span>
              )}
              {!isKanban && activeTasks > 0 && <span>{activeTasks} open</span>}
            </p>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">No tasks yet</p>
        )}
      </div>

      {/* Next milestone, deadline, people */}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-xs">
        <div className="min-w-0 space-y-0.5">
          {!isKanban && project.nextMilestone ? (
            <p className="flex min-w-0 items-center gap-1.5 text-foreground" title={`Next milestone: ${project.nextMilestone.title}`}>
              <Flag className={cn('h-3 w-3 shrink-0', project.nextMilestone.isOverdue ? 'text-destructive' : 'text-primary')} strokeWidth={1.75} aria-hidden />
              <span className="truncate">{project.nextMilestone.title}</span>
              <span className={cn('shrink-0 tabular-nums', project.nextMilestone.isOverdue ? 'text-destructive-ink' : 'text-muted-foreground')}>
                {formatCompactDate(project.nextMilestone.targetDate)}
              </span>
            </p>
          ) : totalMilestones > 0 && !isKanban ? (
            <p className="text-muted-foreground tabular-nums">{completedMilestones}/{totalMilestones} milestones done</p>
          ) : null}
          <p className={cn('tabular-nums', TONE_CLASSES[DEADLINE_TONE[deadline.tone] || 'neutral'].text)}>
            {project.dueDate ? `Due ${formatCompactDate(project.dueDate)}` : 'No end date'}
            {deadline.tone !== 'none' && deadline.tone !== 'scheduled' && deadline.tone !== 'completed' ? ` · ${deadline.label}` : ''}
          </p>
          {!isKanban && (
            <p className="truncate text-[11px] text-muted-foreground" title={activityInfo.summary}>
              {project.owner?.displayName ? `${project.owner.displayName} · ` : ''}
              {activityInfo.timeLabel ? `active ${activityInfo.timeLabel}` : activityInfo.summary}
            </p>
          )}
        </div>
        <span data-no-card-nav="true" title={`${totalMembers} member${totalMembers === 1 ? '' : 's'}`}>
          <AvatarStack people={people} max={isKanban ? 2 : 3} />
        </span>
      </div>
    </article>
  );
}
