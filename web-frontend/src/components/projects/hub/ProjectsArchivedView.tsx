'use client';

import { ArchiveRestore } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ProjectEmblem, formatCompactDate } from '@/components/projects/ProjectEmblem';
import { ProjectActionMenu } from '@/components/projects/ProjectActionMenu';
import { resolveProjectActionPermissions } from '@/lib/workspace/project-permissions';
import type { ProjectsHub } from './useProjectsHub';

/** Archived projects with restore actions. */
export function ProjectsArchivedView({ h }: { h: ProjectsHub }) {
  const { projects, setFormOpen, setEditingProject, setDuplicatingProject, setTemplateProject, setDeletingProject, setOwnerProject, setArchivingProject, setMembersProject, setDepartmentsProject, router, notify, canCreateProject, fetchAll, filteredProjects } = h;
  return (
    <>
        <div className="space-y-3">
          {filteredProjects.map((p) => {
            const { canArchive: canRestore } = resolveProjectActionPermissions(p);
            return (
              <div
                key={p.id}
                onClick={() => router.push(`/projects/${p.id}`)}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 hover:border-border-strong transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-foreground truncate">{p.name}</span>
                      <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {p.identifierPrefix}
                      </span>
                      <span className="rounded border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        Archived
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {p.description || 'No description'} · Archived {p.archivedAt ? formatCompactDate(p.archivedAt) : 'recently'}
                    </p>
                  </div>
                </div>

                <div
                  className="flex items-center gap-2 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {canRestore && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setArchivingProject(p)}
                      className="h-8 text-xs gap-1.5"
                    >
                      <ArchiveRestore className="h-3.5 w-3.5 text-emerald-600" />
                      Restore
                    </Button>
                  )}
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
            );
          })}
        </div>
    </>
  );
}
