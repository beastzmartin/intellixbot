'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  MoreVertical,
  Eye,
  Edit3,
  Users,
  Building2,
  UserCog,
  Activity,
  Lock,
  Copy,
  LayoutTemplate,
  Download,
  Archive,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Project, projectsApi } from '@/lib/api/projects.api';

interface ProjectActionMenuProps {
  project: Project;
  onEdit: (project: Project) => void;
  onDuplicate: (project: Project) => void;
  onSaveTemplate: (project: Project) => void;
  onChangeOwner: (project: Project) => void;
  onDelete: (project: Project) => void;
  onRefresh: () => void;
}

export function ProjectActionMenu({
  project,
  onEdit,
  onDuplicate,
  onSaveTemplate,
  onChangeOwner,
  onDelete,
  onRefresh,
}: ProjectActionMenuProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const handleStatusChange = async (status: string) => {
    setOpen(false);
    try {
      await projectsApi.updateProject(project.id, { status });
      onRefresh();
    } catch (err: any) {
      if (err?.code === 'PROJECT_HAS_INCOMPLETE_TASKS') {
        if (confirm(`${err.message}\n\nProceed with marking the project as Completed?`)) {
          await projectsApi.updateProject(project.id, { status, confirmIncompleteTasks: true });
          onRefresh();
        }
      } else {
        alert(err?.message || 'Failed to update status');
      }
    }
  };

  const handleVisibilityChange = async (visibility: 'PUBLIC' | 'PRIVATE' | 'RESTRICTED') => {
    setOpen(false);
    try {
      await projectsApi.updateAccess(project.id, { visibility });
      onRefresh();
    } catch (err: any) {
      alert(err?.message || 'Failed to update visibility');
    }
  };

  const handleArchiveToggle = async () => {
    setOpen(false);
    if (project.status === 'ARCHIVED') {
      await projectsApi.restoreProject(project.id);
    } else {
      await projectsApi.archiveProject(project.id);
    }
    onRefresh();
  };

  const handleExport = async () => {
    setOpen(false);
    try {
      await projectsApi.downloadReportCsv(project.id, `${project.slug || 'project'}-export.csv`);
    } catch (err: any) {
      alert(err?.message || 'Export failed');
    }
  };

  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
        aria-label="Project actions"
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-8 z-50 w-56 rounded-xl border border-border bg-surface shadow-xl py-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                router.push(`/projects/${project.id}`);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <Eye className="w-3.5 h-3.5 text-muted-foreground" />
              <span>View Project</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onEdit(project);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <Edit3 className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Edit Project</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                router.push(`/projects/${project.id}?view=members`);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <Users className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Manage Members</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                router.push(`/projects/${project.id}?view=members&section=departments`);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <Building2 className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Manage Departments</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onChangeOwner(project);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <UserCog className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Change Owner</span>
            </button>

            <div className="border-t border-border my-1" />
            <div className="px-3 py-1 text-[10px] font-bold uppercase text-muted-foreground">
              Change Status
            </div>
            <div className="px-2 pb-1 flex flex-wrap gap-1">
              {['PLANNING', 'IN_PROGRESS', 'ON_HOLD', 'UNDER_REVIEW', 'COMPLETED'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => handleStatusChange(st)}
                  className={`px-1.5 py-0.5 rounded text-[10px] border ${
                    project.status === st
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border hover:bg-muted'
                  }`}
                >
                  {st.replace(/_/g, ' ')}
                </button>
              ))}
            </div>

            <div className="px-3 py-1 text-[10px] font-bold uppercase text-muted-foreground">
              Change Visibility
            </div>
            <div className="px-2 pb-1 flex gap-1">
              {(['PUBLIC', 'PRIVATE', 'RESTRICTED'] as const).map((vis) => (
                <button
                  key={vis}
                  type="button"
                  onClick={() => handleVisibilityChange(vis)}
                  className={`px-1.5 py-0.5 rounded text-[10px] border ${
                    project.visibility === vis
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border hover:bg-muted'
                  }`}
                >
                  {vis}
                </button>
              ))}
            </div>

            <div className="border-t border-border my-1" />
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onDuplicate(project);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <Copy className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Duplicate Project</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onSaveTemplate(project);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <LayoutTemplate className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Save as Template</span>
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              <Download className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Export Project (CSV)</span>
            </button>

            <div className="border-t border-border my-1" />
            <button
              type="button"
              onClick={handleArchiveToggle}
              className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover text-left"
            >
              {project.status === 'ARCHIVED' ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Restore Project</span>
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Archive Project</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onDelete(project);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 text-destructive hover:bg-destructive/10 text-left"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Project</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
