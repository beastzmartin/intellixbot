'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { CalendarRange, CheckCircle2, Circle, Plus, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { formatDue, priorityLabel } from '@/lib/tasks/task-format';
import { cn } from '@/lib/utils';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

export default function UpcomingPage() {
  const { activeWorkspace: workspace, activeWorkspaceId, workspaceEpoch, hasResolvedContext, isModuleEnabled, hasPermission } = useWorkspace();
  const canCreateTask = hasResolvedContext && isModuleEnabled('tasks') && hasPermission('task.create');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [addTaskOpen, setAddTaskOpen] = useState(false);

  const fetchTasks = useCallback(async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setError(null);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setError(null);
      const list = await tasksApi.getMyTasks('upcoming', activeWorkspaceId);
      setTasks(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load upcoming tasks');
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    void fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => void fetchTasks();
    window.addEventListener('task:created', onChanged);
    window.addEventListener('task:updated', onChanged);
    return () => {
      window.removeEventListener('task:created', onChanged);
      window.removeEventListener('task:updated', onChanged);
    };
  }, [fetchTasks]);

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => void fetchTasks(),
    'task.updated': () => void fetchTasks(),
    'task.deleted': () => void fetchTasks(),
    'task.status.changed': () => void fetchTasks(),
    'checklist.updated': () => void fetchTasks(),
  });

  const completionGate = useTaskCompletionAction({
    onCompleted: () => void fetchTasks(),
    onTaskUpdated: () => void fetchTasks(),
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

  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(23, 59, 59, 999);

  const thisWeekEnd = new Date(now);
  thisWeekEnd.setDate(thisWeekEnd.getDate() + (7 - thisWeekEnd.getDay()));
  thisWeekEnd.setHours(23, 59, 59, 999);

  const tomorrowTasks = tasks.filter((t) => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate);
    return d <= tomorrow && d >= todayStart;
  });

  const thisWeekTasks = tasks.filter((t) => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate);
    return d > tomorrow && d <= thisWeekEnd;
  });

  const laterTasks = tasks.filter((t) => {
    if (!t.dueDate) return true;
    const d = new Date(t.dueDate);
    return d > thisWeekEnd;
  });

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-medium tracking-tight text-foreground">
            <CalendarRange className="h-5 w-5 text-primary" strokeWidth={1.5} aria-hidden />
            <span>Upcoming</span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Deadlines grouped by horizon so work ahead stays balanced
          </p>
        </div>

        {canCreateTask && (
          <Button size="sm" onClick={() => setAddTaskOpen(true)} className="self-start sm:self-auto">
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            <span>Schedule task</span>
          </Button>
        )}
      </header>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void fetchTasks()}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Retry
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading upcoming tasks">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : tasks.length === 0 ? (
        <EmptyStatePanel
          variant="upcoming"
          title="No upcoming tasks scheduled"
          description="Tasks scheduled for tomorrow, this week, or later will appear here"
          action={
            canCreateTask ? (
              <Button size="sm" variant="outline" onClick={() => setAddTaskOpen(true)}>
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                Schedule a task
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6">
          {tomorrowTasks.length > 0 && (
            <section className="space-y-2">
              <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>Tomorrow</span>
                <span className="font-mono tabular-nums">{tomorrowTasks.length}</span>
              </h2>
              <div className="overflow-hidden rounded-xl border border-border bg-surface divide-y divide-border">
                {tomorrowTasks.map((t) => renderTaskRow(t))}
              </div>
            </section>
          )}

          {thisWeekTasks.length > 0 && (
            <section className="space-y-2">
              <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>Later this week</span>
                <span className="font-mono tabular-nums">{thisWeekTasks.length}</span>
              </h2>
              <div className="overflow-hidden rounded-xl border border-border bg-surface divide-y divide-border">
                {thisWeekTasks.map((t) => renderTaskRow(t))}
              </div>
            </section>
          )}

          {laterTasks.length > 0 && (
            <section className="space-y-2">
              <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>Next week and later</span>
                <span className="font-mono tabular-nums">{laterTasks.length}</span>
              </h2>
              <div className="overflow-hidden rounded-xl border border-border bg-surface divide-y divide-border">
                {laterTasks.map((t) => renderTaskRow(t))}
              </div>
            </section>
          )}
        </div>
      )}

      <TaskDetailDrawer
        taskId={selectedTaskId}
        isOpen={Boolean(selectedTaskId)}
        onClose={() => setSelectedTaskId(null)}
        workspaceId={workspace?.id || ''}
        onTaskUpdated={() => void fetchTasks()}
      />

      <AdvancedAddTaskModal
        isOpen={addTaskOpen}
        onClose={() => setAddTaskOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        defaultDueDate={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}
        sourceModule="UPCOMING"
        onTaskCreated={() => void fetchTasks()}
      />
      {completionGate.renderGateModals()}
    </div>
  );

  function renderTaskRow(task: TaskItem) {
    const isDone = task.status.category === 'DONE';
    return (
      <div
        key={task.id}
        className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-hover"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            aria-label={isDone ? `Reopen ${task.title}` : `Complete ${task.title}`}
            aria-pressed={isDone}
            onClick={() => void handleToggle(task)}
            className="shrink-0 rounded text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {isDone ? (
              <CheckCircle2 className="h-4 w-4 text-success" strokeWidth={1.5} />
            ) : (
              <Circle className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            {task.taskKey}
          </span>
          <button
            type="button"
            onClick={() => setSelectedTaskId(task.id)}
            className={cn(
              'min-w-0 truncate text-left text-sm font-medium transition-colors hover:text-primary focus-visible:outline-none focus-visible:underline',
              isDone ? 'text-muted-foreground line-through' : 'text-foreground',
            )}
          >
            {task.title}
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {task.dueDate && (
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {formatDue(task.dueDate, workspace?.timezone)}
            </span>
          )}
          <span className="hidden text-xs text-muted-foreground sm:inline">
            {priorityLabel(task.priority)}
          </span>
          <Badge variant="secondary">{task.status.name}</Badge>
        </div>
      </div>
    );
  }
}
