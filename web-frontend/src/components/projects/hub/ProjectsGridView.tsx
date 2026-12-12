'use client';

import { ProjectCard } from '@/components/projects/ProjectCard';
import type { ProjectsHub } from './useProjectsHub';

/** Card grid (default view). */
export function ProjectsGridView({ h }: { h: ProjectsHub }) {
  const { setFormOpen, setEditingProject, setDuplicatingProject, setTemplateProject, setDeletingProject, setOwnerProject, setArchivingProject, setMembersProject, setDepartmentsProject, notify, canCreateProject, fetchAll, filteredProjects, handleToggleBookmark } = h;
  return (
    <>
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredProjects.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              canCreateProject={canCreateProject}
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
          ))}
        </div>
    </>
  );
}
