'use client';

import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { AlertTriangle, FolderInput } from 'lucide-react';
import { tasksApi } from '@/lib/api/tasks.api';
import { projectsApi, Project, ProjectMilestone, ProjectTaskGroup } from '@/lib/api/projects.api';

interface TaskMoveModalProps {
  isOpen: boolean;
  onClose: () => void;
  taskId: string;
  taskTitle: string;
  workspaceId: string;
  currentProjectId?: string | null;
  onMoved: () => void;
}

export function TaskMoveModal({
  isOpen,
  onClose,
  taskId,
  taskTitle,
  workspaceId,
  currentProjectId,
  onMoved,
}: TaskMoveModalProps) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [taskGroups, setTaskGroups] = useState<ProjectTaskGroup[]>([]);
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [selectedTaskGroupId, setSelectedTaskGroupId] = useState<string>('');
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>('');
  const [taskLists, setTaskLists] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedTaskListId, setSelectedTaskListId] = useState<string>('');
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [isLoadingLists, setIsLoadingLists] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictInfo, setConflictInfo] = useState<{
    message: string;
    policy?: string;
    ineligibleAssignees: Array<{ userId: string; displayName: string }>;
  } | null>(null);

  useEffect(() => {
    if (!isOpen || !workspaceId) return;
    setError(null);
    setConflictInfo(null);
    const fetchProjects = async () => {
      try {
        setIsLoadingProjects(true);
        const list = await projectsApi.getProjects(workspaceId, { forTaskCreation: true });
        setProjects(list);
        const initial =
          list.find((p) => p.id !== currentProjectId)?.id || list[0]?.id || '';
        setSelectedProjectId(initial);
      } catch {
        setError('Failed to load destination projects.');
      } finally {
        setIsLoadingProjects(false);
      }
    };
    fetchProjects();
  }, [isOpen, workspaceId, currentProjectId]);

  useEffect(() => {
    setConflictInfo(null);
    if (!selectedProjectId) {
      setTaskLists([]);
      setTaskGroups([]);
      setMilestones([]);
      setSelectedTaskListId('');
      setSelectedTaskGroupId('');
      setSelectedMilestoneId('');
      return;
    }
    const fetchMeta = async () => {
      try {
        setIsLoadingLists(true);
        const [lists, groups, ms] = await Promise.all([
          tasksApi.getProjectTaskLists(selectedProjectId).catch(() => []),
          projectsApi.getTaskGroups(selectedProjectId).catch(() => []),
          projectsApi.getMilestones(selectedProjectId).catch(() => []),
        ]);
        setTaskLists(lists);
        setTaskGroups(groups);
        setMilestones(ms);
        setSelectedTaskListId(lists[0]?.id || '');
        setSelectedTaskGroupId('');
        setSelectedMilestoneId('');
      } catch {
        setError('Failed to load destination project structure.');
      } finally {
        setIsLoadingLists(false);
      }
    };
    fetchMeta();
  }, [selectedProjectId]);

  const executeMove = async (
    resolution?: 'ABORT' | 'ADD_TO_PROJECT' | 'UNASSIGN_INELIGIBLE',
  ) => {
    try {
      setIsSubmitting(true);
      setError(null);
      setConflictInfo(null);
      if (!selectedProjectId) {
        await tasksApi.moveTask(taskId, { detachFromProject: true });
      } else {
        await tasksApi.moveTask(taskId, {
          targetProjectId: selectedProjectId,
          targetTaskListId: selectedTaskListId || undefined,
          targetTaskGroupId: selectedTaskGroupId || null,
          targetMilestoneId: selectedMilestoneId || null,
          assigneeConflictResolution: resolution || 'ABORT',
        });
      }
      onMoved();
      onClose();
    } catch (err: any) {
      if (err?.code === 'MOVE_ASSIGNEE_CONFLICT' || err?.ineligibleAssignees?.length) {
        setConflictInfo({
          message: err.message || 'Some assigned teammates are not eligible in the target project.',
          policy: err.policy,
          ineligibleAssignees: err.ineligibleAssignees || [],
        });
      } else {
        setError(err?.detail || err?.message || 'Failed to move task.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <FolderInput className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle>Move Task</DialogTitle>
              <p className="text-xs text-muted-foreground truncate max-w-[320px]">{taskTitle}</p>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {error && (
            <div className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
              {error}
            </div>
          )}

          {conflictInfo && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-2.5">
              <div className="flex items-start gap-2 font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p>{conflictInfo.message}</p>
                  {conflictInfo.ineligibleAssignees.length > 0 && (
                    <p className="text-[11px] font-normal mt-1">
                      Affected assignees:{' '}
                      {conflictInfo.ineligibleAssignees.map((a) => a.displayName).join(', ')}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={isSubmitting}
                  onClick={() => executeMove('ADD_TO_PROJECT')}
                >
                  Add to Project & Move
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={() => executeMove('UNASSIGN_INELIGIBLE')}
                >
                  Unassign Ineligible & Move
                </Button>
              </div>
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-foreground mb-1 block">Destination</label>
            <select
              disabled={isLoadingProjects || isSubmitting}
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">📥 Detach to Personal Inbox (Standalone)</option>
              {projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.identifierPrefix} - {proj.name}
                </option>
              ))}
            </select>
          </div>

          {selectedProjectId && (
            <>
              <div>
                <label className="text-xs font-medium text-foreground mb-1 block">Task Group / Section</label>
                <select
                  disabled={isLoadingLists || isSubmitting}
                  value={selectedTaskGroupId}
                  onChange={(e) => setSelectedTaskGroupId(e.target.value)}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground"
                >
                  <option value="">Ungrouped</option>
                  {taskGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Milestone</label>
                  <select
                    disabled={isLoadingLists || isSubmitting}
                    value={selectedMilestoneId}
                    onChange={(e) => setSelectedMilestoneId(e.target.value)}
                    className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs text-foreground"
                  >
                    <option value="">None</option>
                    {milestones.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Task List</label>
                  <select
                    disabled={isLoadingLists || isSubmitting}
                    value={selectedTaskListId}
                    onChange={(e) => setSelectedTaskListId(e.target.value)}
                    className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs text-foreground"
                  >
                    {taskLists.length === 0 ? (
                      <option value="">Auto Default List</option>
                    ) : (
                      taskLists.map((list) => (
                        <option key={list.id} value={list.id}>
                          {list.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => executeMove('ABORT')}
            isLoading={isSubmitting}
            disabled={isSubmitting}
          >
            Move Task
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
