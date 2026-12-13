'use client';

import { Archive } from 'lucide-react';
import { Project } from '@/lib/api/projects.api';
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import { ArchiveProjectModal, ChangeOwnerModal, DeleteProjectModal, DuplicateProjectModal, IncompleteTasksCompletionModal, SaveProjectTemplateModal } from '@/components/projects/ProjectLifecycleModals';
import { ManageProjectDepartmentsModal, ManageProjectMembersModal } from '@/components/projects/ProjectTeamModals';
import type { ProjectsHub } from './useProjectsHub';

/** Create/edit, duplicate, template, owner, archive, delete, members and departments modals. */
export function ProjectsPageModals({ h }: { h: ProjectsHub }) {
  const { projects, members, departments, pendingStatusPrompt, setPendingStatusPrompt, formOpen, setFormOpen, initialTemplateId, setInitialTemplateId, editingProject, setEditingProject, duplicatingProject, setDuplicatingProject, templateProject, setTemplateProject, deletingProject, setDeletingProject, ownerProject, setOwnerProject, archivingProject, setArchivingProject, membersProject, setMembersProject, departmentsProject, setDepartmentsProject, router, notify, fetchAll, handleMoveProjectStatus, user, workspace } = h;
  return (
    <>
      {/* Core Workspace Modals */}
      {workspace && (
        <>
          <ProjectFormModal
            isOpen={formOpen}
            onClose={() => {
              setFormOpen(false);
              setEditingProject(null);
              setInitialTemplateId(undefined);
            }}
            workspaceId={workspace.id}
            project={editingProject}
            currentUserId={user?.id}
            initialTemplateId={initialTemplateId}
            onSaved={(savedProj) => {
              if (!editingProject && savedProj?.id) {
                router.push(`/projects/${savedProj.id}`);
              } else {
                fetchAll(true);
              }
            }}
          />
          <DuplicateProjectModal
            isOpen={Boolean(duplicatingProject)}
            onClose={() => setDuplicatingProject(null)}
            project={duplicatingProject}
            onDuplicated={(newProj) => router.push(`/projects/${newProj.id}`)}
          />
          <SaveProjectTemplateModal
            isOpen={Boolean(templateProject)}
            onClose={() => setTemplateProject(null)}
            project={templateProject}
            onSaved={() => notify('success', 'Project saved as a reusable template.')}
          />
          <ArchiveProjectModal
            isOpen={Boolean(archivingProject)}
            onClose={() => setArchivingProject(null)}
            project={archivingProject}
            onCompleted={(updated) => {
              notify(
                'success',
                updated?.status === 'ARCHIVED'
                  ? 'Project moved to Archive.'
                  : 'Project restored to active portfolio.',
              );
              fetchAll(true);
            }}
          />
          <DeleteProjectModal
            isOpen={Boolean(deletingProject)}
            onClose={() => setDeletingProject(null)}
            project={deletingProject}
            onDeleted={() => {
              notify('success', 'Project deleted.');
              fetchAll(true);
            }}
          />
          <ChangeOwnerModal
            isOpen={Boolean(ownerProject)}
            onClose={() => setOwnerProject(null)}
            project={ownerProject}
            workspaceId={workspace.id}
            onUpdated={() => {
              notify('success', 'Project owner updated.');
              fetchAll(true);
            }}
          />
          <ManageProjectMembersModal
            isOpen={Boolean(membersProject)}
            onClose={() => setMembersProject(null)}
            project={membersProject}
            workspaceId={workspace.id}
            workspaceMembers={members}
            onUpdated={() => fetchAll(true)}
          />
          <ManageProjectDepartmentsModal
            isOpen={Boolean(departmentsProject)}
            onClose={() => setDepartmentsProject(null)}
            project={departmentsProject}
            workspaceId={workspace.id}
            workspaceDepartments={departments}
            onUpdated={() => fetchAll(true)}
          />
        </>
      )}

      <IncompleteTasksCompletionModal
        isOpen={Boolean(pendingStatusPrompt)}
        onClose={() => setPendingStatusPrompt(null)}
        projectName={pendingStatusPrompt?.project.name || ''}
        incompleteCount={pendingStatusPrompt?.incompleteCount || 0}
        onConfirmComplete={() =>
          pendingStatusPrompt
            ? handleMoveProjectStatus(
                pendingStatusPrompt.project,
                pendingStatusPrompt.status,
                true,
              )
            : Promise.resolve()
        }
      />

    </>
  );
}
