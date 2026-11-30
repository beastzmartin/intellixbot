'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  AlertCircle,
  Check,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Tag,
  Info,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { projectsApi, Project, ProjectTemplate } from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';

interface ProjectFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  project?: Project | null;
  currentUserId?: string;
  onSaved?: (project?: Project) => void;
}

const COLOR_PRESETS = [
  '#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626',
  '#7c3aed', '#db2777', '#2563eb', '#0d9488', '#65a30d',
];

const ICON_PRESETS = ['🚀', '📁', '⚡', '🎯', '🛡️', '🎨', '📊', '⚙️', '📱', '🌐', '💼', '🔬'];

export function ProjectFormModal({
  isOpen,
  onClose,
  workspaceId,
  project,
  currentUserId,
  onSaved,
}: ProjectFormModalProps) {
  const isEdit = Boolean(project);

  // Core streamlined fields (Requirement 01)
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [visibility, setVisibility] = useState('PUBLIC');
  const [icon, setIcon] = useState('🚀');
  const [color, setColor] = useState('#4f46e5');
  const [ownerId, setOwnerId] = useState(currentUserId || '');

  // Optional collapsed advanced section / Edit-only fields
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [identifierPrefix, setIdentifierPrefix] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [templateId, setTemplateId] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [inlineTags, setInlineTags] = useState<Array<{ name: string; color: string }>>([]);

  // Workspace references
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
      setName(project.name || '');
      setIdentifierPrefix(project.identifierPrefix || '');
      setDescription((project.description || '').replace(/<[^>]+>/g, ' ').trim());
      setStatus(project.status || 'ACTIVE');
      setPriority(project.priority === 'NONE' ? 'MEDIUM' : project.priority || 'MEDIUM');
      setVisibility(project.visibility === 'WORKSPACE' ? 'PUBLIC' : project.visibility || 'PUBLIC');
      setIcon(project.icon || '📁');
      setColor(project.color || '#4f46e5');
      setOwnerId(project.ownerId || currentUserId || '');
      setStartDate(project.startDate ? project.startDate.slice(0, 10) : '');
      setDueDate(project.dueDate ? project.dueDate.slice(0, 10) : '');
      setShowAdvanced(true);
    } else {
      setName('');
      setIdentifierPrefix('');
      setDescription('');
      setStartDate('');
      setDueDate('');
      setPriority('MEDIUM');
      setVisibility('PUBLIC');
      setIcon('🚀');
      setColor('#4f46e5');
      setOwnerId(currentUserId || '');
      setStatus('ACTIVE');
      setTemplateId('');
      setInlineTags([]);
      setShowAdvanced(false);
    }
    setError(null);
  }, [isOpen, workspaceId, project, currentUserId, isEdit]);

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
          name: name.trim(),
          status,
        });
      } else {
        saved = await projectsApi.createProject(workspaceId, {
          ...basePayload,
          name: name.trim(),
          status: 'ACTIVE',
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

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()} className="max-w-xl">
      <DialogContent className="p-5 sm:p-6">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-xl text-white text-lg shadow-xs shrink-0"
                style={{ backgroundColor: color }}
              >
                {icon}
              </div>
              <div>
                <DialogTitle className="text-base sm:text-lg">
                  {isEdit ? 'Edit Project' : 'Create New Project'}
                </DialogTitle>
                <p className="text-xs text-muted-foreground">
                  {isEdit
                    ? 'Update project details, dates, priority, ownership, and visibility.'
                    : 'Start quickly with the essentials — add team members, departments, clients & tasks right inside the project.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-4">
          {error && (
            <div className="flex items-center gap-2 rounded-xl bg-destructive/10 border border-destructive/20 p-3 text-xs text-destructive">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Project Name */}
          <div>
            <label className="text-xs font-semibold text-foreground mb-1.5 block">
              Project Name <span className="text-destructive">*</span>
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
              placeholder="e.g., Q4 Brand Redesign & Portal"
              required
            />
          </div>

          {/* Description */}
          <div>
            <label className="text-xs font-semibold text-foreground mb-1.5 block">
              Description <span className="text-muted-foreground font-normal">(optional)</span>
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Goals, deliverables, or brief overview..."
              className="w-full rounded-xl border border-border bg-input p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground mb-1 block">
                Start Date <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-foreground mb-1 block">
                Due Date <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground"
              />
            </div>
          </div>

          {/* Priority, Visibility & Owner */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground mb-1 block">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-foreground mb-1 block">Visibility</label>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="PUBLIC">Public (Workspace)</option>
                <option value="PRIVATE">Private (Project Team)</option>
                <option value="RESTRICTED">Restricted (Authorized Roles)</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-foreground mb-1 block">Project Owner</label>
              <select
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground"
              >
                {currentUserId && !wsMembers.some((m) => m.userId === currentUserId) && (
                  <option value={currentUserId}>Me (Creator)</option>
                )}
                {wsMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.user.displayName || m.user.phoneNumber}
                    {m.userId === currentUserId ? ' (You)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Icon & Color */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="text-xs font-semibold text-foreground mb-1.5 block">
                Icon <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {ICON_PRESETS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setIcon(ic)}
                    className={`w-7 h-7 rounded-lg border text-sm flex items-center justify-center transition-all ${
                      icon === ic ? 'border-primary bg-primary/15 scale-105' : 'border-border bg-card hover:bg-muted'
                    }`}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-foreground mb-1.5 block">
                Accent Color <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={`w-6 h-6 rounded-full border-2 transition-transform ${
                      color === c ? 'border-foreground scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-7 h-6 rounded border border-border cursor-pointer bg-transparent"
                  title="Custom Color"
                />
              </div>
            </div>
          </div>

          {/* Edit status or optional advanced section */}
          {isEdit ? (
            <div>
              <label className="text-xs font-semibold text-foreground mb-1 block">Lifecycle Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="ACTIVE">Active</option>
                <option value="ON_HOLD">On Hold</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-muted/20 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-primary" />
                  Template, Key Prefix & Tags (Optional)
                </span>
                {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {showAdvanced && (
                <div className="p-3 pt-1 border-t border-border space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold block mb-1">Task Prefix Key</label>
                      <Input
                        value={identifierPrefix}
                        onChange={(e) => setIdentifierPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                        placeholder="Auto (e.g., PORTAL)"
                        maxLength={8}
                        className="h-8 text-xs"
                      />
                    </div>
                    {templates.length > 0 && (
                      <div>
                        <label className="text-[11px] font-semibold block mb-1">Start From Template</label>
                        <select
                          value={templateId}
                          onChange={(e) => setTemplateId(e.target.value)}
                          className="w-full h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
                        >
                          <option value="">Blank Project</option>
                          {templates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.icon || '📁'} {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold block mb-1">Quick Tags</label>
                    <div className="flex flex-wrap gap-1 mb-1.5">
                      {inlineTags.map((t) => (
                        <Badge key={t.name} variant="secondary" className="text-[10px] gap-1">
                          #{t.name}
                          <button
                            type="button"
                            onClick={() => setInlineTags(inlineTags.filter((x) => x.name !== t.name))}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </Badge>
                      ))}
                    </div>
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
                        placeholder="Add tag..."
                        className="h-8 text-xs"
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
            <div className="flex items-start gap-2 rounded-xl bg-primary/5 border border-primary/15 px-3 py-2 text-[11px] text-muted-foreground">
              <Info className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
              <span>
                After creating this project, you&apos;ll land directly in its workspace to add team members, departments, clients, milestones, and tasks.
              </span>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={isSaving} className="gap-1.5">
              <Check className="w-3.5 h-3.5" />
              <span>{isEdit ? 'Save Changes' : 'Create Project'}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
