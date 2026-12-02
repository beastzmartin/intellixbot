'use client';

import React, { useState, useEffect } from 'react';
import {
  Flag,
  Plus,
  CheckCircle2,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Trash2,
  Edit2,
  Link2,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { projectsApi, ProjectMilestone, ProjectMember } from '@/lib/api/projects.api';
import { TaskItem, tasksApi } from '@/lib/api/tasks.api';

interface ProjectMilestonesTabProps {
  projectId: string;
  tasks: TaskItem[];
  members: ProjectMember[];
  canManage: boolean;
  onSelectTask: (taskId: string) => void;
  onRefresh: () => void;
}

export function ProjectMilestonesTab({
  projectId,
  tasks,
  members,
  canManage,
  onSelectTask,
  onRefresh,
}: ProjectMilestonesTabProps) {
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectMilestone | null>(null);
  const [assigningMs, setAssigningMs] = useState<ProjectMilestone | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);

  // Form fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [responsibleUserId, setResponsibleUserId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [completePrompt, setCompletePrompt] = useState<{
    ms: ProjectMilestone;
    message: string;
  } | null>(null);
  const [deletingMs, setDeletingMs] = useState<ProjectMilestone | null>(null);

  const loadMilestones = async () => {
    try {
      setLoading(true);
      const list = await projectsApi.getMilestones(projectId);
      setMilestones(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMilestones();
  }, [projectId]);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setDescription('');
    setStartDate('');
    setTargetDate(new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0]);
    setPriority('MEDIUM');
    setResponsibleUserId('');
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (ms: ProjectMilestone) => {
    setEditing(ms);
    setTitle(ms.title);
    setDescription(ms.description || '');
    setStartDate(ms.startDate ? ms.startDate.split('T')[0] : '');
    setTargetDate(ms.targetDate.split('T')[0]);
    setPriority(ms.priority || 'MEDIUM');
    setResponsibleUserId(ms.responsibleUserId || '');
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !targetDate) return;
    if (startDate && new Date(startDate) > new Date(targetDate)) {
      setError('Start date cannot be after target date.');
      return;
    }

    try {
      setSaving(true);
      setError(null);
      if (editing) {
        await projectsApi.updateMilestone(projectId, editing.id, {
          title: title.trim(),
          description: description || null,
          startDate: startDate ? new Date(startDate).toISOString() : null,
          targetDate: new Date(targetDate).toISOString(),
          priority,
          responsibleUserId: responsibleUserId || null,
        });
      } else {
        await projectsApi.createMilestone(projectId, {
          title: title.trim(),
          description: description || undefined,
          startDate: startDate ? new Date(startDate).toISOString() : null,
          targetDate: new Date(targetDate).toISOString(),
          priority,
          responsibleUserId: responsibleUserId || null,
        });
      }
      setModalOpen(false);
      await loadMilestones();
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Failed to save milestone');
    } finally {
      setSaving(false);
    }
  };

  const handleCompleteMilestone = async (ms: ProjectMilestone, forceCompleteWithPendingTasks = false) => {
    setActionError(null);
    try {
      await projectsApi.updateMilestone(projectId, ms.id, {
        status: 'COMPLETED',
        ...(forceCompleteWithPendingTasks ? { forceCompleteWithPendingTasks: true } : {}),
      });
      await loadMilestones();
      onRefresh();
    } catch (err: any) {
      if (err?.code === 'MILESTONE_HAS_INCOMPLETE_TASKS' && !forceCompleteWithPendingTasks) {
        setCompletePrompt({
          ms,
          message: err?.message || 'This milestone still has unfinished tasks.',
        });
      } else {
        setActionError(err?.message || 'Unable to complete milestone');
      }
    }
  };

  const handleMove = async (index: number, dir: -1 | 1) => {
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= milestones.length) return;
    const ids = milestones.map((m) => m.id);
    const [item] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, item);
    await projectsApi.reorderMilestones(projectId, ids);
    loadMilestones();
  };

  const handleAssignTasks = async () => {
    if (!assigningMs) return;
    await projectsApi.assignTasksToMilestone(projectId, assigningMs.id, selectedTaskIds);
    setAssigningMs(null);
    await loadMilestones();
    onRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-foreground">Project Milestones</h3>
          <p className="text-xs text-muted-foreground">
            Track key deliverables, target dates, and task-backed milestone progress.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={openCreate} className="gap-1.5 text-xs">
            <Plus className="w-3.5 h-3.5" />
            <span>New Milestone</span>
          </Button>
        )}
      </div>

      {actionError && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {actionError}
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Loading milestones...</div>
      ) : milestones.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center bg-surface">
          <Flag className="w-8 h-8 text-muted-foreground mx-auto mb-2 opacity-50" />
          <p className="text-xs text-muted-foreground">No milestones defined for this project yet.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {milestones.map((ms, idx) => {
            const isCompleted = ['COMPLETED', 'ACHIEVED'].includes(ms.status);
            return (
              <Card key={ms.id} className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className={`p-2 rounded-xl ${isCompleted ? 'bg-emerald-500/10 text-emerald-500' : ms.isOverdue ? 'bg-destructive/10 text-destructive' : 'bg-purple-500/10 text-purple-500'}`}>
                      <Flag className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-bold text-foreground">{ms.title}</h4>
                        <Badge variant="secondary" className="text-[10px]">{ms.status}</Badge>
                        <Badge variant="outline" className="text-[10px]">{ms.priority}</Badge>
                        {ms.visibility === 'CLIENT_VISIBLE' && (
                          <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600">
                            Client Shared
                          </Badge>
                        )}
                        {ms.requiresClientApproval && (
                          <Badge variant="outline" className="text-[10px] border-purple-500/40 text-purple-600">
                            Approval: {ms.clientApprovalStatus || 'PENDING'}
                          </Badge>
                        )}
                        {ms.isOverdue && (
                          <Badge variant="destructive" className="text-[10px] gap-1">
                            <AlertTriangle className="w-3 h-3" /> Overdue
                          </Badge>
                        )}
                      </div>
                      {ms.description && <p className="text-xs text-muted-foreground mt-1">{ms.description}</p>}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground mt-1.5">
                        <span>Target: {new Date(ms.targetDate).toLocaleDateString()}</span>
                        {ms.responsibleUser && (
                          <span className="flex items-center gap-1">
                            <Avatar name={ms.responsibleUser.displayName || 'U'} size="sm" className="h-4 w-4" />
                            {ms.responsibleUser.displayName}
                          </span>
                        )}
                        <span>
                          Tasks: {ms.taskStats?.completedTasks || 0}/{ms.taskStats?.totalTasks || 0}
                        </span>
                      </div>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-1 shrink-0">
                      {!isCompleted && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleCompleteMilestone(ms)}
                          className="h-7 text-[11px] gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          <span>Complete</span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setAssigningMs(ms);
                          setSelectedTaskIds((ms.tasks || []).map((t: any) => t.id));
                        }}
                        className="h-7 px-2 text-[11px] gap-1"
                        title="Link tasks"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Tasks</span>
                      </Button>
                      <button
                        type="button"
                        onClick={() => handleMove(idx, -1)}
                        disabled={idx === 0}
                        className="p-1 rounded hover:bg-muted disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMove(idx, 1)}
                        disabled={idx === milestones.length - 1}
                        className="p-1 rounded hover:bg-muted disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => openEdit(ms)} className="p-1 rounded hover:bg-muted">
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingMs(ms)}
                        className="p-1 rounded hover:bg-destructive/10 text-destructive"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Progress Bar */}
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-muted-foreground">Milestone Progress</span>
                    <span className="font-bold">{Math.round(ms.progress)}%</span>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isCompleted ? 'bg-emerald-500' : 'bg-purple-500'}`}
                      style={{ width: `${Math.round(ms.progress)}%` }}
                    />
                  </div>
                </div>

                {/* Linked Tasks */}
                {ms.tasks && ms.tasks.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ms.tasks.map((t: any) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onSelectTask(t.id)}
                        className="px-2 py-1 rounded-lg border border-border bg-muted/30 hover:border-primary/50 text-[11px] flex items-center gap-1.5"
                      >
                        <span className="font-mono text-muted-foreground">{t.taskKey}</span>
                        <span className={t.status?.category === 'DONE' ? 'line-through text-muted-foreground' : ''}>
                          {t.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Create/Edit Milestone Modal */}
      <Dialog open={modalOpen} onOpenChange={(o) => !o && setModalOpen(false)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">{editing ? 'Edit Milestone' : 'Create Milestone'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-3 mt-3">
            {error && <div className="p-2.5 rounded-lg bg-destructive/10 text-destructive text-xs">{error}</div>}
            <div>
              <label className="text-xs font-semibold block mb-1">Milestone Name *</label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div>
              <label className="text-xs font-semibold block mb-1">Description</label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">Target Date *</label>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  required
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">Responsible Person</label>
                <select
                  value={responsibleUserId}
                  onChange={(e) => setResponsibleUserId(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.user.displayName || m.user.phoneNumber}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-xs font-semibold block mb-1">Client Portal Visibility</label>
                <select
                  value={(editing as any)?.visibility || 'INTERNAL_ONLY'}
                  onChange={async (e) => {
                    if (editing) {
                      await projectsApi.updateMilestone(projectId, editing.id, { visibility: e.target.value });
                      loadMilestones();
                    }
                  }}
                  className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
                  disabled={!editing}
                >
                  <option value="INTERNAL_ONLY">🔒 Internal Only</option>
                  <option value="CLIENT_VISIBLE">🌐 Shared with Clients</option>
                </select>
              </div>
              {editing && (
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean((editing as any)?.requiresClientApproval)}
                      onChange={async (e) => {
                        await projectsApi.updateMilestone(projectId, editing.id, {
                          requiresClientApproval: e.target.checked,
                          visibility: e.target.checked ? 'CLIENT_VISIBLE' : (editing as any).visibility,
                        });
                        loadMilestones();
                      }}
                    />
                    <span>Require Client Approval</span>
                  </label>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" isLoading={saving}>
                {editing ? 'Save Milestone' : 'Create Milestone'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Assign Tasks to Milestone Modal */}
      <Dialog open={Boolean(assigningMs)} onOpenChange={(o) => !o && setAssigningMs(null)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Assign Tasks to "{assigningMs?.title}"</DialogTitle>
          </DialogHeader>
          <div className="max-h-64 overflow-y-auto space-y-1.5 mt-3">
            {tasks.map((t) => (
              <label key={t.id} className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-muted text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedTaskIds.includes(t.id)}
                  onChange={(e) => {
                    if (e.target.checked) setSelectedTaskIds([...selectedTaskIds, t.id]);
                    else setSelectedTaskIds(selectedTaskIds.filter((id) => id !== t.id));
                  }}
                />
                <span className="font-mono text-muted-foreground">{t.taskKey}</span>
                <span className="truncate">{t.title}</span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setAssigningMs(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleAssignTasks}>
              Save Task Links
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(completePrompt)} onOpenChange={(o) => !o && setCompletePrompt(null)} className="max-w-md">
        <DialogContent className="bg-surface border border-border rounded-xl">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">Complete milestone with open tasks?</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground leading-relaxed mt-2">
            {completePrompt?.message} Confirming marks &ldquo;{completePrompt?.ms.title}&rdquo; as completed while leaving unfinished linked tasks open.
          </p>
          <DialogFooter className="mt-4">
            <Button type="button" variant="outline" size="sm" onClick={() => setCompletePrompt(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={async () => {
                const target = completePrompt?.ms;
                setCompletePrompt(null);
                if (target) await handleCompleteMilestone(target, true);
              }}
            >
              Mark milestone completed
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deletingMs)} onOpenChange={(o) => !o && setDeletingMs(null)} className="max-w-sm">
        <DialogContent className="bg-surface border border-border rounded-xl">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-destructive">Delete milestone</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground leading-relaxed mt-2">
            Delete &ldquo;{deletingMs?.title}&rdquo;? Linked tasks stay in the project and remain intact.
          </p>
          <DialogFooter className="mt-4">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeletingMs(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={async () => {
                if (!deletingMs) return;
                try {
                  await projectsApi.deleteMilestone(projectId, deletingMs.id);
                  setDeletingMs(null);
                  await loadMilestones();
                  onRefresh();
                } catch (err: any) {
                  setDeletingMs(null);
                  setActionError(err?.message || 'Unable to delete milestone');
                }
              }}
            >
              Delete milestone
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
