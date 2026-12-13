'use client';

import { cn } from '@/lib/utils';
import { KANBAN_STATUS_COLUMNS } from '@/components/projects/ProjectEmblem';
import { ProjectCard } from '@/components/projects/ProjectCard';
import type { ProjectsHub } from './useProjectsHub';

/** Status board with drag and drop. */
export function ProjectsKanbanView({ h }: { h: ProjectsHub }) {
  const { projects, draggingProjectId, setDraggingProjectId, dragOverColumn, setDragOverColumn, setFormOpen, setEditingProject, setDuplicatingProject, setTemplateProject, setDeletingProject, setOwnerProject, setArchivingProject, setMembersProject, setDepartmentsProject, notify, canCreateProject, fetchAll, filteredProjects, handleToggleBookmark, handleMoveProjectStatus } = h;
  return (
    <>
        <div className="flex gap-3.5 overflow-x-auto pb-2">
          {KANBAN_STATUS_COLUMNS.map((col) => {
            const colProjects = filteredProjects.filter(
              (p) =>
                p.status === col.key ||
                (col.key === 'IN_PROGRESS' && (p.status === 'ACTIVE' || p.status === 'NOT_STARTED')),
            );
            const isDropTarget = dragOverColumn === col.key;

            return (
              <div
                key={col.key}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverColumn(col.key);
                }}
                onDragLeave={() => setDragOverColumn((cur) => (cur === col.key ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverColumn(null);
                  const id = e.dataTransfer.getData('text/plain') || draggingProjectId;
                  setDraggingProjectId(null);
                  const moved = projects.find((proj) => proj.id === id);
                  if (moved) handleMoveProjectStatus(moved, col.key);
                }}
                className={cn(
                  'w-[270px] shrink-0 xl:flex-1 xl:min-w-[252px] rounded-xl border bg-background/60 p-3 min-h-[440px] flex flex-col transition-colors',
                  isDropTarget ? 'border-primary bg-primary/[0.03]' : 'border-border',
                )}
              >
                <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-border-subtle">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: col.dotColor }} />
                    <span className="text-xs font-semibold text-foreground">{col.label}</span>
                  </div>
                  <span className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {colProjects.length}
                  </span>
                </div>

                <div className="space-y-2.5 flex-1">
                  {colProjects.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border py-8 px-3 text-center text-[11px] text-muted-foreground">
                      No projects in {col.label.toLowerCase()}
                    </div>
                  ) : (
                    colProjects.map((p) => (
                      <ProjectCard
                        key={p.id}
                        project={p}
                        variant="kanban"
                        canCreateProject={canCreateProject}
                        draggable
                        onDragStart={(e, proj) => {
                          setDraggingProjectId(proj.id);
                          e.dataTransfer.setData('text/plain', proj.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onToggleBookmark={handleToggleBookmark}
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
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
    </>
  );
}
