'use client';

import Link from 'next/link';
import { Briefcase, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ProjectEmblem, computeDeadlineState, getClientClassification, getPriorityMeta, getStatusMeta, getVisibilityMeta } from '@/components/projects/ProjectEmblem';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import type { ProjectsHub } from './useProjectsHub';

/** Compact list view. */
export function ProjectsListView({ h }: { h: ProjectsHub }) {
  const { projects, summary, setFormOpen, setEditingProject, setDuplicatingProject, setTemplateProject, setDeletingProject, setOwnerProject, setArchivingProject, setMembersProject, setDepartmentsProject, router, notify, canCreateProject, fetchAll, filteredProjects, handleToggleBookmark } = h;
  return (
    <>
        <div className="rounded-xl border border-border bg-surface divide-y divide-border-subtle overflow-hidden">
          {filteredProjects.map((p) => {
            const statusMeta = getStatusMeta(p.status);
            const priorityMeta = getPriorityMeta(p.priority);
            const visMeta = getVisibilityMeta(p.visibility);
            const VisIcon = visMeta.Icon;
            const deadline = computeDeadlineState(p);
            const clientInfo = getClientClassification(p);
            const totalTasks = p.taskCount ?? 0;
            const completedTasks = p.completedTaskCount ?? 0;
            const progress = Math.max(0, Math.min(100, p.progress ?? 0));
            const hasTasks = totalTasks > 0 || (p.progressCalculationMode === 'MANUAL' && progress > 0);

            return (
              <div
                key={p.id}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('button, a, [role="menu"]')) return;
                  router.push(`/projects/${p.id}`);
                }}
                className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-4 py-3 hover:bg-muted/25 transition-colors cursor-pointer"
              >
                <div className="flex items-start lg:items-center gap-3 min-w-0 flex-1">
                  <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link
                        href={`/projects/${p.id}`}
                        className="text-sm font-semibold text-foreground hover:text-primary truncate"
                      >
                        {p.name}
                      </Link>
                      <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {p.identifierPrefix}
                      </span>
                      <span className={cn('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium', statusMeta.badgeClass)}>
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusMeta.dotColor }} />
                        {statusMeta.label}
                      </span>
                      <span className={cn('inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-medium', priorityMeta.badgeClass)}>
                        {priorityMeta.label}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" title={visMeta.description}>
                        <VisIcon className="h-3 w-3" />
                        <span className="hidden sm:inline">{visMeta.label}</span>
                      </span>
                      {clientInfo.isClient && (
                        <span className="inline-flex items-center gap-1 rounded border border-indigo-200/80 bg-indigo-50/70 px-1.5 py-0.5 text-[10.5px] text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                          <Briefcase className="h-2.5 w-2.5" />
                          {clientInfo.label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {p.description || 'No project summary'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 flex-wrap lg:flex-nowrap shrink-0">
                  <div className="w-36 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-muted-foreground">
                        {hasTasks ? `${completedTasks}/${totalTasks} tasks` : 'No tasks yet'}
                      </span>
                      {hasTasks && <span className="font-medium text-foreground">{progress}%</span>}
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${hasTasks ? progress : 0}%`,
                          backgroundColor: p.color || '#4f46e5',
                        }}
                      />
                    </div>
                  </div>

                  <div className="w-28 text-[11px] font-mono tabular-nums text-muted-foreground">
                    <span className={cn(deadline.tone === 'overdue' && 'text-rose-600 dark:text-rose-400 font-medium')}>
                      {deadline.label}
                    </span>
                  </div>

                  <div className="hidden md:block w-28 truncate text-xs text-foreground">
                    {p.owner?.displayName || 'Unassigned'}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => handleToggleBookmark(p, e)}
                      aria-label={p.isBookmarked ? 'Remove favorite' : 'Add favorite'}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-amber-500 hover:bg-muted/70"
                    >
                      <Star className={cn('h-3.5 w-3.5', p.isBookmarked && 'fill-amber-400 text-amber-500')} />
                    </button>
                    <ProjectActionMenu
                      project={p}
                      canCreateProject={canCreateProject}
                      onEdit={(proj) => {
                        setEditingProject(proj);
                        setFormOpen(true);
                      }}
                      onManageMembers={setMembersProject}
                      onManageDepartments={setDepartmentsProject}
                      onDuplicate={setDuplicatingProject}
                      onSaveTemplate={setTemplateProject}
                      onChangeOwner={setOwnerProject}
                      onArchive={setArchivingProject}
                      onDelete={setDeletingProject}
                      onRefresh={() => fetchAll(true)}
                      onNotify={notify}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
    </>
  );
}
