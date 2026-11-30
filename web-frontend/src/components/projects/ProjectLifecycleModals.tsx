'use client';

import React, { useState, useEffect } from 'react';
import { AlertTriangle, Copy, LayoutTemplate, Trash2, Archive } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { projectsApi, Project } from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';

export function DuplicateProjectModal({
  isOpen,
  onClose,
  project,
  onDuplicated,
}: {
  isOpen: boolean;
  onClose: () => void;
  project: Project | null;
  onDuplicated: (newProj: Project) => void;
}) {
  const [name, setName] = useState('');
  const [includeDetails, setIncludeDetails] = useState(true);
  const [includeTaskGroups, setIncludeTaskGroups] = useState(true);
  const [includeTasks, setIncludeTasks] = useState(true);
  const [includeMilestones, setIncludeMilestones] = useState(true);
  const [includeChecklists, setIncludeChecklists] = useState(true);
  const [includeTags, setIncludeTags] = useState(true);
  const [includeDepartments, setIncludeDepartments] = useState(true);
  const [includeMembers, setIncludeMembers] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (project && isOpen) {
      setName(`${project.name} (Copy)`);
      setError(null);
    }
  }, [project, isOpen]);

  const handleDuplicate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    try {
      setIsLoading(true);
      setError(null);
      const created = await projectsApi.duplicateProject(project.id, {
        name: name.trim() || `${project.name} (Copy)`,
        includeDetails,
        includeTaskGroups,
        includeTasks,
        includeMilestones,
        includeChecklists,
        includeTags,
        includeDepartments,
        includeMembers,
      });
      onDuplicated(created);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to duplicate project');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-md">
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Copy className="w-4 h-4 text-primary" />
            <span>Duplicate Project</span>
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleDuplicate} className="space-y-4 mt-3">
          {error && <div className="p-2.5 rounded-lg bg-destructive/10 text-destructive text-xs">{error}</div>}
          <div>
            <label className="text-xs font-semibold block mb-1">New Project Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-2 text-xs">
            <p className="font-semibold text-muted-foreground">Select structures to copy (historical activity & files are excluded):</p>
            {[
              ['Project details & budget', includeDetails, setIncludeDetails],
              ['Task groups / sections', includeTaskGroups, setIncludeTaskGroups],
              ['Tasks', includeTasks, setIncludeTasks],
              ['Milestones', includeMilestones, setIncludeMilestones],
              ['Task checklists', includeChecklists, setIncludeChecklists],
              ['Tags & labels', includeTags, setIncludeTags],
              ['Departments', includeDepartments, setIncludeDepartments],
              ['Direct members', includeMembers, setIncludeMembers],
            ].map(([label, val, setter]: any) => (
              <label key={label} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={val}
                  onChange={(e) => setter(e.target.checked)}
                  className="rounded border-border text-primary"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={isLoading}>
              Duplicate Project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SaveProjectTemplateModal({
  isOpen,
  onClose,
  project,
  onSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  project: Project | null;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('general');
  const [includeTasks, setIncludeTasks] = useState(true);
  const [includeMilestones, setIncludeMilestones] = useState(true);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (project && isOpen) {
      setName(`${project.name} Template`);
      setDescription(project.description || '');
    }
  }, [project, isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    try {
      setIsLoading(true);
      await projectsApi.saveAsTemplate(project.id, {
        name,
        description,
        category,
        includeTasks,
        includeMilestones,
      });
      onSaved();
      onClose();
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-md">
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <LayoutTemplate className="w-4 h-4 text-primary" />
            <span>Save Project as Template</span>
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3 mt-3">
          <div>
            <label className="text-xs font-semibold block mb-1">Template Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
            >
              <option value="general">General</option>
              <option value="engineering">Engineering</option>
              <option value="product">Product</option>
              <option value="marketing">Marketing</option>
              <option value="operations">Operations</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={includeTasks} onChange={(e) => setIncludeTasks(e.target.checked)} />
            <span>Include task groups & tasks</span>
          </label>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={includeMilestones}
              onChange={(e) => setIncludeMilestones(e.target.checked)}
            />
            <span>Include milestones</span>
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={isLoading}>
              Save Template
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteProjectModal({
  isOpen,
  onClose,
  project,
  onDeleted,
}: {
  isOpen: boolean;
  onClose: () => void;
  project: Project | null;
  onDeleted: () => void;
}) {
  const [impact, setImpact] = useState<{
    taskCount: number;
    memberCount: number;
    milestoneCount: number;
    fileCount: number;
  } | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (project && isOpen) {
      setConfirmName('');
      projectsApi.getDeleteImpact(project.id).then(setImpact).catch(() => setImpact(null));
    }
  }, [project, isOpen]);

  const handleDelete = async () => {
    if (!project) return;
    try {
      setIsDeleting(true);
      await projectsApi.deleteProject(project.id);
      onDeleted();
      onClose();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-md">
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base text-destructive">
            <Trash2 className="w-4 h-4" />
            <span>Delete Project</span>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 mt-3 text-xs">
          <div className="rounded-xl bg-destructive/10 border border-destructive/20 p-3 text-destructive flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">This will soft-delete "{project?.name}".</p>
              {impact && (
                <p className="mt-1">
                  Impact: <strong>{impact.taskCount}</strong> tasks,{' '}
                  <strong>{impact.milestoneCount}</strong> milestones,{' '}
                  <strong>{impact.memberCount}</strong> members, and{' '}
                  <strong>{impact.fileCount}</strong> files will no longer be active.
                </p>
              )}
            </div>
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">
              Type <strong>{project?.name}</strong> to confirm:
            </label>
            <Input
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={project?.name}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={confirmName.trim() !== project?.name}
            isLoading={isDeleting}
            onClick={handleDelete}
          >
            Delete Project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChangeOwnerModal({
  isOpen,
  onClose,
  project,
  workspaceId,
  onUpdated,
}: {
  isOpen: boolean;
  onClose: () => void;
  project: Project | null;
  workspaceId: string;
  onUpdated: () => void;
}) {
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [ownerId, setOwnerId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen && workspaceId) {
      workspacesApi.getMembers(workspaceId).then(setMembers).catch(() => []);
      setOwnerId(project?.ownerId || '');
    }
  }, [isOpen, workspaceId, project]);

  const handleSave = async () => {
    if (!project || !ownerId) return;
    try {
      setSaving(true);
      await projectsApi.updateProject(project.id, { ownerId });
      onUpdated();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-sm">
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-base">Change Project Owner</DialogTitle>
        </DialogHeader>
        <div className="mt-3">
          <select
            value={ownerId}
            onChange={(e) => setOwnerId(e.target.value)}
            className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
          >
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user.displayName || m.user.phoneNumber}
              </option>
            ))}
          </select>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" isLoading={saving} onClick={handleSave}>
            Transfer Owner
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
