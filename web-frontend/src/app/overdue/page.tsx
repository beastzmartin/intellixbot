'use client';

import React, { useState, useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Circle, Calendar, Clock, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { formatDateInTimezone } from '@/lib/tasks/scheduling-helpers';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

export default function OverduePage() {
  const { activeWorkspace: workspace, activeWorkspaceId, workspaceEpoch, hasResolvedContext, isModuleEnabled, hasPermission } = useWorkspace();
  const canCreateTask = hasResolvedContext && isModuleEnabled('tasks') && hasPermission('task.create');
  const canUpdateTask = hasResolvedContext && isModuleEnabled('tasks') && hasPermission('task.update');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [addTaskOpen, setAddTaskOpen] = useState(false);

  const fetchTasks = async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      const list = await tasksApi.getMyTasks('overdue', activeWorkspaceId);
      setTasks(list);
    } catch {
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTasks();
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => fetchTasks();
    window.addEventListener('task:created', onChanged);
    window.addEventListener('task:updated', onChanged);
    return () => {
      window.removeEventListener('task:created', onChanged);
      window.removeEventListener('task:updated', onChanged);
    };
  }, [activeWorkspaceId]);

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => fetchTasks(),
    'task.updated': () => fetchTasks(),
    'task.deleted': () => fetchTasks(),
    'task.status.changed': () => fetchTasks(),
    'checklist.updated': () => fetchTasks(),
  });

  const completionGate = useTaskCompletionAction({
    onCompleted: () => fetchTasks(),
    onTaskUpdated: () => fetchTasks(),
    onOpenTaskDetail: (t) => setSelectedTaskId(t.id),
  });

  const handleToggle = async (task: TaskItem) => {
    const isDone = task.status.category === 'DONE';
    if (isDone) {
      await completionGate.attemptReopen(task);
    } else {
      await completionGate.attemptComplete(task);
    }
  };

  const handleRescheduleToday = async (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    if (!canUpdateTask) return;
    try {
      setActionError(null);
      // Today in the workspace; the task keeps its time of day
      const today = formatDateInTimezone(new Date(), workspace?.timezone || 'UTC');
      await tasksApi.updateTask(taskId, { dueDate: today });
      fetchTasks();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to reschedule task.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-destructive tracking-tight flex items-center space-x-2.5">
            <AlertTriangle className="w-6 h-6" />
            <span>Overdue Tasks</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Tasks past their scheduled deadline. Triage, reschedule, or complete them to get back on track.
          </p>
        </div>
        {canCreateTask && (
          <Button size="sm" onClick={() => setAddTaskOpen(true)} className="gap-1.5 text-xs font-semibold shrink-0">
            <Plus className="w-4 h-4" />
            <span>Add Task</span>
          </Button>
        )}
      </div>

      {actionError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {actionError}
        </p>
      )}

      {isLoading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Checking overdue items...</div>
      ) : tasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-emerald-500/30 bg-emerald-500/5 p-12 text-center">
          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2 opacity-80" />
          <h3 className="text-sm font-semibold text-foreground">Zero overdue tasks!</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Excellent! You are on top of all commitments.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="rounded-xl border border-destructive/20 bg-card divide-y divide-border overflow-hidden">
            {tasks.map((task) => {
              const isDone = task.status.category === 'DONE';
              const daysOverdue = task.dueDate
                ? Math.max(1, Math.floor((Date.now() - new Date(task.dueDate).getTime()) / (1000 * 60 * 60 * 24)))
                : 0;

              return (
                <div
                  key={task.id}
                  onClick={() => setSelectedTaskId(task.id)}
                  className="group flex items-center justify-between p-3.5 hover:bg-destructive/5 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggle(task);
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
                    {task.untilDone && (
                      <Badge variant="outline" className="text-[10px] py-0 px-1.5 border-amber-500/40 text-amber-600">
                        Until Done
                      </Badge>
                    )}
                    <span className="flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                      <Clock className="w-3 h-3" />
                      {daysOverdue}d overdue
                    </span>
                    {canUpdateTask && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={(e) => handleRescheduleToday(e, task.id)}
                        className="h-7 text-xs px-2 text-primary border-primary/20 hover:bg-primary/10"
                      >
                        Due Today
                      </Button>
                    )}
                    <Badge variant="outline" className="text-[10px] px-2 py-0.5 uppercase">
                      {task.priority}
                    </Badge>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Task Detail Drawer */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        isOpen={Boolean(selectedTaskId)}
        onClose={() => setSelectedTaskId(null)}
        workspaceId={workspace?.id || ''}
        onTaskUpdated={() => fetchTasks()}
      />

      <AdvancedAddTaskModal
        isOpen={addTaskOpen}
        onClose={() => setAddTaskOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        sourceModule="OVERDUE"
        onTaskCreated={() => fetchTasks()}
      />
      {completionGate.renderGateModals()}
    </div>
  );
}
