'use client';

import React, { useState, useEffect } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Copy,
  LayoutTemplate,
  Trash2,
  UserCheck,
} from 'lucide-react';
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
      <DialogContent className="bg-surface border border-border rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Copy className="w-4 h-4 text-primary" />
            <span>Duplicate project</span>
          </DialogTitle>
          {project && <p className="text-xs text-muted-foreground mt-0.5 truncate">Source: {project.name}</p>}
        </DialogHeader>
        <form onSubmit={handleDuplicate} className="space-y-4 mt-3">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-destructive text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-foreground block mb-1.5">New project name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required className="h-9 bg-surface" />
          </div>
          <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3 text-xs">
            <p className="font-medium text-muted-foreground mb-1">
              Structures to include (historical logs and files stay separate):
            </p>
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
              <label key={label} className="flex items-center gap-2 cursor-pointer text-foreground">
                <input
                  type="checkbox"
                  checked={val}
                  onChange={(e) => setter(e.target.checked)}
                  className="rounded border-border text-primary focus:ring-primary/20"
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
              Duplicate project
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (project && isOpen) {
      setName(`${project.name} Template`);
      setDescription(project.description || '');
      setError(null);
    }
  }, [project, isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    try {
      setIsLoading(true);
      setError(null);
      await projectsApi.saveAsTemplate(project.id, {
        name: name.trim(),
        description: description.trim() || undefined,
        category,
        includeTasks,
        includeMilestones,
      });
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to save project template.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-md">
      <DialogContent className="bg-surface border border-border rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <LayoutTemplate className="w-4 h-4 text-primary" />
            <span>Save project as template</span>
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3.5 mt-3">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-destructive text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-foreground block mb-1.5">Template name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required className="h-9 bg-surface" />
          </div>
          <div>
            <label className="text-xs font-medium text-foreground block mb-1.5">Description</label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional summary of this template"
              className="h-9 bg-surface"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-foreground block mb-1.5">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-surface px-3 text-xs text-foreground"
            >
              <option value="general">General</option>
              <option value="engineering">Engineering</option>
              <option value="product">Product</option>
              <option value="marketing">Marketing</option>
              <option value="operations">Operations</option>
              <option value="client">Client Delivery</option>
            </select>
          </div>
          <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3 text-xs">
            <label className="flex items-center gap-2 cursor-pointer text-foreground">
              <input
                type="checkbox"
                checked={includeTasks}
                onChange={(e) => setIncludeTasks(e.target.checked)}
                className="rounded border-border text-primary"
              />
              <span>Include task groups & starter tasks</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-foreground">
              <input
                type="checkbox"
                checked={includeMilestones}
                onChange={(e) => setIncludeMilestones(e.target.checked)}
                className="rounded border-border text-primary"
              />
              <span>Include milestones</span>
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={isLoading}>
              Save template
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ArchiveProjectModal({
  isOpen,
  onClose,
  project,
  onCompleted,
}: {
  isOpen: boolean;
  onClose: () => void;
  project: Project | null;
  onCompleted: (updated?: Project) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isArchived = project?.status === 'ARCHIVED';

  useEffect(() => {
    if (isOpen) setError(null);
  }, [isOpen, project?.id]);

  const handleConfirm = async () => {
    if (!project) return;
    try {
      setSaving(true);
      setError(null);
      const updated = isArchived
        ? await projectsApi.restoreProject(project.id)
        : await projectsApi.archiveProject(project.id);
      onCompleted(updated);
      onClose();
    } catch (err: any) {
      setError(err?.message || `Unable to ${isArchived ? 'restore' : 'archive'} project.`);
    } finally {
      setSaving(false);
    }
  };

  if (!project) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-md">
      <DialogContent className="bg-surface border border-border rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            {isArchived ? (
              <ArchiveRestore className="w-4 h-4 text-primary" />
            ) : (
              <Archive className="w-4 h-4 text-amber-600" />
            )}
            <span>{isArchived ? 'Restore project' : 'Archive project'}</span>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 mt-2 text-xs text-muted-foreground">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-destructive">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <p className="leading-relaxed text-foreground">
            {isArchived
              ? `Restore "${project.name}" back to active workspace views? Its tasks, milestones, and team memberships remain intact.`
              : `Archive "${project.name}"? Archived projects move out of active portfolio views into the Archived section and can be restored anytime.`}
          </p>
        </div>
        <DialogFooter className="mt-4">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" isLoading={saving} onClick={handleConfirm}>
            {isArchived ? 'Restore project' : 'Archive project'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function IncompleteTasksCompletionModal({
  isOpen,
  onClose,
  projectName,
  incompleteCount,
  onConfirmComplete,
}: {
  isOpen: boolean;
  onClose: () => void;
  projectName: string;
  incompleteCount: number;
  onConfirmComplete: () => Promise<void> | void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) setError(null);
  }, [isOpen, projectName]);

  const handleConfirm = async () => {
    try {
      setSaving(true);
      setError(null);
      await onConfirmComplete();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to complete project.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-md">
      <DialogContent className="bg-surface border border-border rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Complete project with open tasks?</span>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 mt-2 text-xs">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-destructive">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 p-3 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <p className="leading-relaxed">
              <strong>{projectName}</strong> still has{' '}
              <strong className="font-mono tabular-nums">{incompleteCount}</strong> incomplete task
              {incompleteCount === 1 ? '' : 's'}. Confirming will mark the project status as{' '}
              <strong>Completed</strong> without modifying open task statuses.
            </p>
          </div>
        </div>
        <DialogFooter className="mt-4">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" isLoading={saving} onClick={handleConfirm}>
            Mark project completed
          </Button>
        </DialogFooter>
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (project && isOpen) {
      setConfirmName('');
      setError(null);
      projectsApi.getDeleteImpact(project.id).then(setImpact).catch(() => setImpact(null));
    }
  }, [project, isOpen]);

  const handleDelete = async () => {
    if (!project) return;
    try {
      setIsDeleting(true);
      setError(null);
      await projectsApi.deleteProject(project.id);
      onDeleted();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to delete project.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-md">
      <DialogContent className="bg-surface border border-border rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-destructive">
            <Trash2 className="w-4 h-4" />
            <span>Delete project</span>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 mt-2 text-xs">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-destructive">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <div className="rounded-lg bg-destructive/5 border border-destructive/20 p-3 text-destructive flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">This removes &ldquo;{project?.name}&rdquo; from active views.</p>
              {impact && (
                <p className="mt-1 leading-relaxed">
                  Affected records: <strong className="font-mono tabular-nums">{impact.taskCount}</strong> tasks,{' '}
                  <strong className="font-mono tabular-nums">{impact.milestoneCount}</strong> milestones,{' '}
                  <strong className="font-mono tabular-nums">{impact.memberCount}</strong> members, and{' '}
                  <strong className="font-mono tabular-nums">{impact.fileCount}</strong> files.
                </p>
              )}
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-foreground block mb-1.5">
              Type <strong>{project?.name}</strong> to confirm deletion:
            </label>
            <Input
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={project?.name}
              className="h-9 bg-surface"
            />
          </div>
        </div>
        <DialogFooter className="mt-4">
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
            Delete project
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && workspaceId) {
      setError(null);
      workspacesApi.getMembers(workspaceId).then(setMembers).catch(() => []);
      setOwnerId(project?.ownerId || '');
    }
  }, [isOpen, workspaceId, project]);

  const handleSave = async () => {
    if (!project || !ownerId) return;
    try {
      setSaving(true);
      setError(null);
      await projectsApi.updateProject(project.id, { ownerId });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to transfer project ownership.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-sm">
      <DialogContent className="bg-surface border border-border rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <UserCheck className="w-4 h-4 text-primary" />
            <span>Change project owner</span>
          </DialogTitle>
          {project && <p className="text-xs text-muted-foreground mt-0.5 truncate">{project.name}</p>}
        </DialogHeader>
        <div className="space-y-3 mt-3">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-destructive text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <div>
            <label htmlFor="project-owner-select" className="text-xs font-medium text-foreground block mb-1.5">
              Select new owner
            </label>
            <select
              id="project-owner-select"
              value={ownerId}
              onChange={(e) => setOwnerId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-surface px-3 text-xs text-foreground"
            >
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.email || m.user.phoneNumber}
                </option>
              ))}
            </select>
          </div>
        </div>
        <DialogFooter className="mt-4">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" isLoading={saving} disabled={!ownerId} onClick={handleSave}>
            Transfer ownership
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
