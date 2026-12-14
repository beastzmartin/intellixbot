'use client';

import React, { useState, useEffect } from 'react';
import { Inbox, Plus, CheckCircle2, Circle, Calendar, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { fieldIssues } from '@/lib/api/custom-fields.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

export default function InboxPage() {
  const { activeWorkspace: workspace, activeWorkspaceId, workspaceEpoch, hasResolvedContext, isModuleEnabled, hasPermission } = useWorkspace();
  const canCreateTask = hasResolvedContext && isModuleEnabled('tasks') && hasPermission('task.create');
  const [inboxList, setInboxList] = useState<{ id: string; name: string } | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [addTaskOpen, setAddTaskOpen] = useState(false);
  const [inboxNotice, setInboxNotice] = useState<string | null>(null);

  const fetchInbox = async () => {
    if (!activeWorkspaceId) {
      setInboxList(null);
      setTasks([]);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      const inbox = await tasksApi.getOrCreateInbox(activeWorkspaceId);
      setInboxList(inbox);

      const res = await tasksApi.queryTasks({
        workspaceId: activeWorkspaceId,
        taskListId: inbox.id,
      });
      setTasks(res.data || []);
    } catch {
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchInbox();
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => fetchInbox();
    window.addEventListener('task:created', onChanged);
    window.addEventListener('task:updated', onChanged);
    return () => {
      window.removeEventListener('task:created', onChanged);
      window.removeEventListener('task:updated', onChanged);
    };
  }, [activeWorkspaceId]);

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => fetchInbox(),
    'task.updated': () => fetchInbox(),
    'task.deleted': () => fetchInbox(),
    'task.status.changed': () => fetchInbox(),
    'checklist.updated': () => fetchInbox(),
  });

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !inboxList) return;
    try {
      setIsCreating(true);
      const created = await tasksApi.createTask(inboxList.id, {
        title: newTaskTitle.trim(),
        priority: 'MEDIUM',
      });
      setTasks([created, ...tasks]);
      setNewTaskTitle('');
    } catch (err: any) {
      setInboxNotice(`${err?.message || 'The task was not created.'}${Object.keys(fieldIssues(err)).length > 0 ? ' Use Create Task to fill it in.' : ''}`);
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleTask = async (task: TaskItem) => {
    const isDone = task.status.category === 'DONE';
    if (isDone) {
      await tasksApi.reopenTask(task.id).catch((err) => setInboxNotice(err?.message || 'Could not reopen task.'));
      fetchInbox();
    } else {
      try {
        await tasksApi.completeTask(task.id);
        fetchInbox();
      } catch (err: any) {
        if (err?.errors?.blockers?.length || err?.errors?.actionRequired) {
          setSelectedTaskId(task.id);
          setInboxNotice(err?.message || 'Task requires proof, location, checklists, or approval before completion.');
        } else {
          setInboxNotice(err?.message || 'Could not complete task.');
        }
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center space-x-2.5">
            <Inbox className="w-6 h-6 text-primary" />
            <span>Personal Inbox</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Quick-capture ideas, raw tasks, and triage incoming items before organizing them into projects.
          </p>
          {inboxNotice ? (
            <p role="alert" className="mt-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
              {inboxNotice}
            </p>
          ) : null}
        </div>

        {canCreateTask && (
          <Button size="sm" onClick={() => setAddTaskOpen(true)} className="gap-1.5 text-xs font-semibold shrink-0">
            <Plus className="w-4 h-4" />
            <span>Add Structured Task</span>
          </Button>
        )}
      </div>

      {/* Fast Quick Capture Input */}
      {canCreateTask && (
        <form onSubmit={handleQuickAdd} className="relative">
          <input
            type="text"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="+ Quick capture task into inbox (press Enter to save)..."
            disabled={isCreating}
            className="w-full h-11 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground placeholder:text-muted-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
          />
          <div className="absolute right-2 top-2">
            <Button type="submit" size="sm" className="h-7 text-xs px-3" disabled={!newTaskTitle.trim() || isCreating}>
              Capture
            </Button>
          </div>
        </form>
      )}

      {/* Task Stream */}
      <div className="space-y-2">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-muted-foreground">Loading inbox stream...</div>
        ) : tasks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
            <Inbox className="w-10 h-10 text-muted-foreground mx-auto mb-2 opacity-50" />
            <h3 className="text-sm font-semibold text-foreground">Inbox is empty</h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
              Everything is organized. Use the capture bar above or press C anywhere to capture thoughts quickly.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
            {tasks.map((task) => {
              const isDone = task.status.category === 'DONE';
              return (
                <div
                  key={task.id}
                  onClick={() => setSelectedTaskId(task.id)}
                  className="group flex items-center justify-between p-3.5 hover:bg-muted/30 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleTask(task);
                      }}
                      className="text-muted-foreground hover:text-primary transition-colors shrink-0"
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 fill-emerald-500/20" />
                      ) : (
                        <Circle className="w-4 h-4" />
                      )}
                    </button>
                    <span className="font-mono text-xs font-semibold text-muted-foreground shrink-0">
                      {task.taskKey}
                    </span>
                    <span className={`text-sm font-medium text-foreground truncate ${isDone ? 'line-through text-muted-foreground' : ''}`}>
                      {task.title}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className="text-[10px] px-2 py-0.5 uppercase">
                      {task.priority}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px] px-2 py-0.5">
                      {task.status.name}
                    </Badge>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Task Detail Drawer */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        isOpen={Boolean(selectedTaskId)}
        onClose={() => setSelectedTaskId(null)}
        workspaceId={workspace?.id || ''}
        onTaskUpdated={() => fetchInbox()}
      />

      <AdvancedAddTaskModal
        isOpen={addTaskOpen}
        onClose={() => setAddTaskOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        defaultTaskListId={inboxList?.id || undefined}
        sourceModule="INBOX"
        onTaskCreated={() => fetchInbox()}
      />
    </div>
  );
}
