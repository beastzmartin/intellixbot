'use client';

import Link from 'next/link';
import { ArrowDown, ArrowUp, ShieldAlert, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Project } from '@/lib/api/projects.api';
import { ProjectEmblem, computeDeadlineState, formatCompactDate, getClientClassification, getPriorityMeta, getStatusMeta, getVisibilityMeta } from '@/components/projects/ProjectEmblem';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import type { ProjectsHub } from './useProjectsHub';

/** Sortable table view. */
export function ProjectsTableView({ h }: { h: ProjectsHub }) {
  const { projects, sortBy, sortDir, setFormOpen, setEditingProject, setDuplicatingProject, setTemplateProject, setDeletingProject, setOwnerProject, setArchivingProject, setMembersProject, setDepartmentsProject, router, notify, canCreateProject, fetchAll, filteredProjects, handleToggleBookmark, toggleTableSort } = h;
  return (
    <>
        <div className="rounded-xl border border-border bg-surface overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse min-w-[820px]">
            <thead className="bg-muted/35 text-muted-foreground border-b border-border">
              <tr>
                <th className="py-2.5 px-2.5 font-medium">
                  <button type="button" onClick={() => toggleTableSort('name')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Project
                    {sortBy === 'name' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-medium">Owner</th>
                <th className="py-2.5 px-2 font-medium">Status</th>
                <th className="py-2.5 px-2 font-medium">
                  <button type="button" onClick={() => toggleTableSort('priority')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Priority
                    {sortBy === 'priority' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-medium">Type</th>
                <th className="py-2.5 px-2 font-medium">Visibility</th>
                <th className="py-2.5 px-2 font-medium">
                  <button type="button" onClick={() => toggleTableSort('progress')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Progress
                    {sortBy === 'progress' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-medium">Milestones</th>
                <th className="py-2.5 px-2 font-medium">
                  <button type="button" onClick={() => toggleTableSort('dueDate')} className="inline-flex items-center gap-1 hover:text-foreground">
                    Due date
                    {sortBy === 'dueDate' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
                <th className="py-2.5 px-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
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
                  <tr
                    key={p.id}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button, a, [role="menu"]')) return;
                      router.push(`/projects/${p.id}`);
                    }}
                    className="hover:bg-muted/30 transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-2.5">
                      <div className="flex items-center gap-2 min-w-[165px]">
                        <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="xs" />
                        <div className="min-w-0">
                          <Link href={`/projects/${p.id}`} className="font-medium text-foreground hover:text-primary block truncate max-w-[180px]">
                            {p.name}
                          </Link>
                          <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground font-mono">
                            <span>{p.identifierPrefix}</span>
                            {(p.overdueTaskCount ?? 0) > 0 && (
                              <span className="text-rose-600 dark:text-rose-400">· {p.overdueTaskCount} overdue</span>
                            )}
                            {(p.pendingApprovalCount ?? 0) > 0 && (
                              <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-0.5">
                                <ShieldAlert className="h-2.5 w-2.5" />
                                {p.pendingApprovalCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-foreground whitespace-nowrap max-w-[130px] truncate">
                      {p.owner?.displayName || '—'}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span className={cn('inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium', statusMeta.badgeClass)}>
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusMeta.dotColor }} />
                        {statusMeta.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span className={cn('inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium', priorityMeta.badgeClass)}>
                        {priorityMeta.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-muted-foreground max-w-[110px] truncate">
                      {clientInfo.isClient ? clientInfo.label : 'Internal'}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-muted-foreground">
                      <span className="inline-flex items-center gap-1" title={visMeta.description}>
                        <VisIcon className="h-3 w-3" />
                        <span className="hidden 2xl:inline">{visMeta.label}</span>
                        <span className="2xl:hidden">{visMeta.key === 'PUBLIC' ? 'Public' : visMeta.label}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">
                      {hasTasks ? (
                        <div className="flex items-center gap-1.5">
                          <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${progress}%`, backgroundColor: p.color || '#4f46e5' }}
                            />
                          </div>
                          <span>{progress}%</span>
                          <span className="text-muted-foreground text-[10.5px]">({completedTasks}/{totalTasks})</span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-[11px]">No tasks</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                      {(p.milestoneCount ?? 0) > 0
                        ? `${p.completedMilestoneCount ?? 0}/${p.milestoneCount}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">
                      <span className={cn(deadline.tone === 'overdue' ? 'text-rose-600 dark:text-rose-400 font-medium' : 'text-muted-foreground')}>
                        {p.dueDate ? formatCompactDate(p.dueDate) : '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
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
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
    </>
  );
}
