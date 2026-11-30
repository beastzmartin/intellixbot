'use client';

import React, { useState, useEffect } from 'react';
import { Sun, CheckCircle2, Circle, AlertTriangle, Calendar, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';

export default function TodayPage() {
  const { activeWorkspace: workspace, activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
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
      const list = await tasksApi.getMyTasks('today', activeWorkspaceId);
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
    const handleChanged = () => fetchTasks();
    if (typeof window !== 'undefined') {
      window.addEventListener('task:created', handleChanged);
      window.addEventListener('task:updated', handleChanged);
      return () => {
        window.removeEventListener('task:created', handleChanged);
        window.removeEventListener('task:updated', handleChanged);
      };
    }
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

  const overdueTasks = tasks.filter((t) => t.status.category !== 'DONE' && t.dueDate && new Date(t.dueDate) < new Date(new Date().setHours(0, 0, 0, 0)));
  const dueTodayTasks = tasks.filter((t) => t.status.category !== 'DONE' && (!t.dueDate || new Date(t.dueDate) >= new Date(new Date().setHours(0, 0, 0, 0))));
  const completedTasks = tasks.filter((t) => t.status.category === 'DONE');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center space-x-2.5">
            <Sun className="w-6 h-6 text-amber-500" />
            <span>Today</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} — Stay focused on immediate priorities.
          </p>
        </div>

        <Button size="sm" onClick={() => setAddTaskOpen(true)} className="gap-1.5 text-xs font-semibold shrink-0">
          <Plus className="w-4 h-4" />
          <span>Add Task for Today</span>
        </Button>
      </div>

      {isLoading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Loading today's schedule...</div>
      ) : tasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
          <Sun className="w-10 h-10 text-amber-500 mx-auto mb-2 opacity-60" />
          <h3 className="text-sm font-semibold text-foreground">You are all caught up for today!</h3>
          <p className="text-xs text-muted-foreground mt-1">
            No pending tasks due today. Enjoy your day or check Upcoming tasks.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Overdue Section */}
          {overdueTasks.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-destructive font-semibold text-xs uppercase tracking-wider">
                <AlertTriangle className="w-4 h-4" />
                <span>Overdue ({overdueTasks.length})</span>
              </div>
              <div className="rounded-xl border border-destructive/20 bg-destructive/5 divide-y divide-destructive/10 overflow-hidden">
                {overdueTasks.map((t) => renderTaskRow(t))}
              </div>
            </div>
          )}

          {/* Due Today Section */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-foreground font-semibold text-xs uppercase tracking-wider">
              <Calendar className="w-4 h-4 text-primary" />
              <span>Due Today ({dueTodayTasks.length})</span>
            </div>
            {dueTodayTasks.length === 0 ? (
              <p className="text-xs text-muted-foreground italic pl-2">No remaining tasks due today.</p>
            ) : (
              <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
                {dueTodayTasks.map((t) => renderTaskRow(t))}
              </div>
            )}
          </div>

          {/* Completed Today Section */}
          {completedTasks.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-muted-foreground font-semibold text-xs uppercase tracking-wider">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span>Completed Today ({completedTasks.length})</span>
              </div>
              <div className="rounded-xl border border-border bg-card/50 divide-y divide-border overflow-hidden opacity-75">
                {completedTasks.map((t) => renderTaskRow(t))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Task Detail Drawer */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        isOpen={Boolean(selectedTaskId)}
        onClose={() => setSelectedTaskId(null)}
        workspaceId={activeWorkspaceId || workspace?.id || ''}
        onTaskUpdated={() => fetchTasks()}
      />

      <AdvancedAddTaskModal
        isOpen={addTaskOpen}
        onClose={() => setAddTaskOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        defaultDueDate={new Date().toISOString().slice(0, 10)}
        sourceModule="TODAY"
        onTaskCreated={() => fetchTasks()}
      />
      {completionGate.renderGateModals()}
    </div>
  );

  function renderTaskRow(task: TaskItem) {
    const isDone = task.status.category === 'DONE';
    const carriedCount = Number((task as any).carriedForwardCount || 0);
    return (
      <div
        key={task.id}
        onClick={() => setSelectedTaskId(task.id)}
        className="group flex items-center justify-between p-3.5 hover:bg-muted/40 transition-colors cursor-pointer"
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
          {task.untilDone && (
            <Badge variant="outline" className="text-[10px] py-0 px-1.5 border-amber-500/40 text-amber-600 shrink-0">
              Until Done
            </Badge>
          )}
          {carriedCount > 0 && (
            <Badge variant="warning" className="text-[10px] py-0 px-1.5 shrink-0">
              Carried +{carriedCount}d
            </Badge>
          )}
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
  }
}
