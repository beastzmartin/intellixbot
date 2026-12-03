'use client';

import React, { useState, useEffect } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Info,
  LayoutTemplate,
  Tag,
  X,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { projectsApi, Project, ProjectTemplate } from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import {
  ProjectEmblem,
  PROJECT_EMOJI_PRESETS,
  PROJECT_SVG_ICON_PRESETS,
  isEmojiIcon,
} from '@/components/projects/ProjectEmblem';
import { cn } from '@/lib/utils';

interface ProjectFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  project?: Project | null;
  currentUserId?: string;
  initialTemplateId?: string;
  /** Prefill a new project, e.g. from an AI project proposal the person has reviewed */
  initialValues?: { name?: string; description?: string };
  onSaved?: (project?: Project) => void;
}

const COLOR_PRESETS = [
  '#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626',
  '#7c3aed', '#2563eb', '#0d9488', '#475569', '#be185d',
];

export function ProjectFormModal({
  isOpen,
  onClose,
  workspaceId,
  project,
  currentUserId,
  initialTemplateId,
  initialValues,
  onSaved,
}: ProjectFormModalProps) {
  const isEdit = Boolean(project);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [visibility, setVisibility] = useState('PUBLIC');
  const [icon, setIcon] = useState('folder-kanban');
  const [iconTab, setIconTab] = useState<'icons' | 'emoji'>('icons');
  const [color, setColor] = useState('#4f46e5');
  const [ownerId, setOwnerId] = useState(currentUserId || '');

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [identifierPrefix, setIdentifierPrefix] = useState('');
  const [status, setStatus] = useState('IN_PROGRESS');
  const [templateId, setTemplateId] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [inlineTags, setInlineTags] = useState<Array<{ name: string; color: string }>>([]);

  const [wsMembers, setWsMembers] = useState<WorkspaceMember[]>([]);
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !workspaceId) return;
    let cancelled = false;

    Promise.all([
      workspacesApi.getMembers(workspaceId).catch(() => []),
      !isEdit ? projectsApi.getTemplates(workspaceId).catch(() => []) : Promise.resolve([]),
    ]).then(([mems, tpls]) => {
      if (cancelled) return;
      setWsMembers(mems || []);
      setTemplates(tpls || []);
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, isEdit]);

  useEffect(() => {
    if (!isOpen) return;

    if (project) {
      const existingIcon = project.icon || 'folder-kanban';
      setName(project.name || '');
      setIdentifierPrefix(project.identifierPrefix || '');
      setDescription((project.description || '').replace(/<[^>]+>/g, ' ').trim());
      setStatus(project.status || 'IN_PROGRESS');
      setPriority(project.priority === 'NONE' ? 'MEDIUM' : project.priority || 'MEDIUM');
      setVisibility(project.visibility === 'WORKSPACE' ? 'PUBLIC' : project.visibility || 'PUBLIC');
      setIcon(existingIcon);
      setIconTab(isEmojiIcon(existingIcon) ? 'emoji' : 'icons');
      setColor(project.color || '#4f46e5');
      setOwnerId(project.ownerId || currentUserId || '');
      setStartDate(project.startDate ? project.startDate.slice(0, 10) : '');
      setDueDate(project.dueDate ? project.dueDate.slice(0, 10) : '');
      setShowAdvanced(true);
    } else {
      setName(initialValues?.name || '');
      setIdentifierPrefix('');
      setDescription(initialValues?.description || '');
      setStartDate('');
      setDueDate('');
      setPriority('MEDIUM');
      setVisibility('PUBLIC');
      setIcon('folder-kanban');
      setIconTab('icons');
      setColor('#4f46e5');
      setOwnerId(currentUserId || '');
      setStatus('IN_PROGRESS');
      setTemplateId(initialTemplateId || '');
      setInlineTags([]);
      setShowAdvanced(Boolean(initialTemplateId));
    }
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial values are read when the form opens
  }, [isOpen, workspaceId, project, currentUserId, isEdit, initialTemplateId]);

  const addInlineTag = () => {
    const clean = newTagInput.trim().replace(/^#/, '');
    if (!clean) return;
    if (!inlineTags.some((t) => t.name.toLowerCase() === clean.toLowerCase())) {
      setInlineTags([...inlineTags, { name: clean, color }]);
    }
    setNewTagInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Project name is required.');
      return;
    }

    if (startDate && dueDate && new Date(dueDate) < new Date(startDate)) {
      setError('Project due date cannot be before start date.');
      return;
    }

    try {
      setIsSaving(true);
      setError(null);

      const basePayload: Record<string, any> = {
        name: name.trim(),
        description: description.trim() || undefined,
        descriptionFormat: 'PLAIN_TEXT',
        startDate: startDate ? new Date(startDate).toISOString() : null,
        dueDate: dueDate ? new Date(dueDate).toISOString() : null,
        priority,
        visibility,
        icon,
        color,
        ownerId: ownerId || undefined,
      };

      let saved: Project;
      if (isEdit && project) {
        saved = await projectsApi.updateProject(project.id, {
          ...basePayload,
          status,
        });
      } else {
        saved = await projectsApi.createProject(workspaceId, {
          ...basePayload,
          name: name.trim(),
          status: 'IN_PROGRESS',
          identifierPrefix: identifierPrefix.trim() || undefined,
          templateId: templateId || undefined,
          inlineTags: inlineTags.length > 0 ? inlineTags : undefined,
        });
      }

      onSaved?.(saved);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save project.');
    } finally {
      setIsSaving(false);
    }
  };

  const selectClass =
    'w-full h-9 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20';

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()} className="max-w-xl">
      <DialogContent className="p-0 overflow-hidden bg-surface border border-border rounded-xl">
        <DialogHeader className="px-5 py-4 border-b border-border bg-muted/20">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <ProjectEmblem icon={icon} color={color} name={name || 'New Project'} size="lg" />
              <div className="min-w-0">
                <DialogTitle className="text-base font-semibold text-foreground">
                  {isEdit ? 'Edit project' : 'Create new project'}
                </DialogTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {isEdit
                    ? 'Update core metadata, delivery dates, priority, ownership, and visibility.'
                    : 'Set up the project workspace with dates, priority, visibility, and optional templates.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          {error && (
            <div className="flex items-center gap-2 rounded-lg bg-destructive/5 border border-destructive/20 p-3 text-xs text-destructive">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-foreground mb-1.5 block">
              Project name <span className="text-destructive">*</span>
            </label>
            <Input
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!isEdit && !identifierPrefix) {
                  const key = e.target.value.replace(/[^a-zA-Z0-9]/g, '').substring(0, 4).toUpperCase();
                  if (key) setIdentifierPrefix(key);
                }
              }}
              placeholder="e.g. Q4 Enterprise Portal Rollout"
              className="h-9 bg-surface"
              required
            />
          </div>

          <div>
            <label className="text-xs font-medium text-foreground mb-1.5 block">
              Summary <span className="text-muted-foreground font-normal">(optional)</span>
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Concise scope, key deliverables, or client objective..."
              className="w-full rounded-lg border border-border bg-surface p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-foreground mb-1.5 block">
                Start date <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={selectClass}
              />
            </div>
            <div>
              <label className="text-xs font-medium text-foreground mb-1.5 block">
                Due date <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={selectClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium text-foreground mb-1.5 block">Priority</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value)} className={selectClass}>
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-foreground mb-1.5 block">Visibility</label>
              <select value={visibility} onChange={(e) => setVisibility(e.target.value)} className={selectClass}>
                <option value="PUBLIC">Workspace public</option>
                <option value="PRIVATE">Private (Team only)</option>
                <option value="RESTRICTED">Restricted (Roles)</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-foreground mb-1.5 block">Project owner</label>
              <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={selectClass}>
                {currentUserId && !wsMembers.some((m) => m.userId === currentUserId) && (
                  <option value={currentUserId}>Me (Creator)</option>
                )}
                {wsMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.user.displayName || m.user.email || m.user.phoneNumber}
                    {m.userId === currentUserId ? ' (You)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Icon / Emoji & Accent Color */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 rounded-xl border border-border bg-background/60 p-3.5">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <label className="text-xs font-medium text-foreground">Project icon</label>
                <div className="inline-flex rounded-md border border-border bg-surface p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setIconTab('icons')}
                    className={cn(
                      'px-2 py-0.5 rounded transition-colors',
                      iconTab === 'icons'
                        ? 'bg-muted font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Icons
                  </button>
                  <button
                    type="button"
                    onClick={() => setIconTab('emoji')}
                    className={cn(
                      'px-2 py-0.5 rounded transition-colors',
                      iconTab === 'emoji'
                        ? 'bg-muted font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Emoji
                  </button>
                </div>
              </div>

              {iconTab === 'icons' ? (
                <div className="grid grid-cols-6 gap-1.5">
                  {PROJECT_SVG_ICON_PRESETS.map((preset) => {
                    const Icon = preset.component;
                    const selected = icon === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setIcon(preset.id)}
                        title={preset.label}
                        className={cn(
                          'h-8 rounded-md border flex items-center justify-center transition-colors',
                          selected
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-surface text-muted-foreground hover:text-foreground hover:bg-muted/50',
                        )}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-6 gap-1.5">
                  {PROJECT_EMOJI_PRESETS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setIcon(em)}
                      className={cn(
                        'h-8 rounded-md border text-sm flex items-center justify-center transition-colors',
                        icon === em
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-surface hover:bg-muted/50',
                      )}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-foreground mb-2 block">Accent color</label>
              <div className="flex items-center gap-2 flex-wrap pt-1">
                {COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    aria-label={`Select color ${c}`}
                    className={cn(
                      'w-6 h-6 rounded-full border-2 transition-transform',
                      color === c ? 'border-foreground scale-110' : 'border-transparent',
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-7 h-6 rounded border border-border cursor-pointer bg-transparent"
                  title="Custom accent color"
                />
              </div>
            </div>
          </div>

          {isEdit ? (
            <div>
              <label className="text-xs font-medium text-foreground mb-1.5 block">Workflow status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectClass}>
                {project?.status === 'ACTIVE' && <option value="ACTIVE">Active</option>}
                <option value="PLANNING">Planning</option>
                <option value="IN_PROGRESS">In progress</option>
                <option value="ON_HOLD">On hold</option>
                <option value="UNDER_REVIEW">Under review</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-background/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-foreground hover:bg-muted/40 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <LayoutTemplate className="w-3.5 h-3.5 text-primary" />
                  Template, prefix key &amp; tags
                </span>
                {showAdvanced ? <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
              </button>

              {showAdvanced && (
                <div className="p-3.5 pt-2.5 border-t border-border bg-surface space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                        Task key prefix
                      </label>
                      <Input
                        value={identifierPrefix}
                        onChange={(e) => setIdentifierPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                        placeholder="Auto (e.g. PORTAL)"
                        maxLength={8}
                        className="h-8 text-xs font-mono bg-surface"
                      />
                    </div>
                    {templates.length > 0 && (
                      <div>
                        <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                          Start from template
                        </label>
                        <select
                          value={templateId}
                          onChange={(e) => setTemplateId(e.target.value)}
                          className="w-full h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
                        >
                          <option value="">Blank project</option>
                          {templates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                      Tags
                    </label>
                    {inlineTags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mb-1.5">
                        {inlineTags.map((t) => (
                          <Badge key={t.name} variant="secondary" className="text-[10.5px] gap-1">
                            #{t.name}
                            <button
                              type="button"
                              aria-label={`Remove tag ${t.name}`}
                              onClick={() => setInlineTags(inlineTags.filter((x) => x.name !== t.name))}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <Input
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addInlineTag();
                          }
                        }}
                        placeholder="Add project tag..."
                        className="h-8 text-xs bg-surface"
                      />
                      <Button type="button" variant="outline" size="sm" onClick={addInlineTag} className="h-8 text-xs">
                        <Tag className="w-3 h-3 mr-1" /> Add
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {!isEdit && (
            <div className="flex items-start gap-2 rounded-lg bg-muted/40 border border-border-subtle px-3 py-2 text-[11px] text-muted-foreground">
              <Info className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
              <span>
                You can assign members, departments, client portal links, milestones, and task sections immediately after creation.
              </span>
            </div>
          )}

          <DialogFooter className="pt-2 border-t border-border-subtle">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={isSaving} className="gap-1.5">
              <Check className="w-3.5 h-3.5" />
              <span>{isEdit ? 'Save changes' : 'Create project'}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
