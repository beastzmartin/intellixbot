'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Sun, CheckCircle2, Circle, AlertTriangle, Calendar, Plus, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { priorityLabel } from '@/lib/tasks/task-format';
import { cn } from '@/lib/utils';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

export default function TodayPage() {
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
      const list = await tasksApi.getMyTasks('today', activeWorkspaceId);
      setTasks(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load today’s tasks');
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    void fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    const handleChanged = () => void fetchTasks();
    if (typeof window !== 'undefined') {
      window.addEventListener('task:created', handleChanged);
      window.addEventListener('task:updated', handleChanged);
      return () => {
        window.removeEventListener('task:created', handleChanged);
        window.removeEventListener('task:updated', handleChanged);
      };
    }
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

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const overdueTasks = tasks.filter(
    (t) => t.status.category !== 'DONE' && t.dueDate && new Date(t.dueDate) < todayStart,
  );
  const dueTodayTasks = tasks.filter(
    (t) => t.status.category !== 'DONE' && (!t.dueDate || new Date(t.dueDate) >= todayStart),
  );
  const completedTasks = tasks.filter((t) => t.status.category === 'DONE');

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-medium tracking-tight text-foreground">
            <Sun className="h-5 w-5 text-warning" strokeWidth={1.5} aria-hidden />
            <span>Today</span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {new Date().toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
            {' · '}
            Immediate work due today
          </p>
        </div>

        {canCreateTask && (
          <Button size="sm" onClick={() => setAddTaskOpen(true)} className="self-start sm:self-auto">
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            <span>New task</span>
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
        <div className="space-y-2" aria-busy="true" aria-label="Loading tasks">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : tasks.length === 0 ? (
        <EmptyStatePanel
          variant="today"
          title="Nothing scheduled for today"
          description="Pending tasks due today appear here. Create a task or check Upcoming to plan ahead"
          action={
            canCreateTask ? (
              <Button size="sm" variant="outline" onClick={() => setAddTaskOpen(true)}>
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                Add task for today
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6">
          {overdueTasks.length > 0 && (
            <section className="space-y-2">
              <h2 className="flex items-center gap-2 text-xs font-medium text-destructive">
                <AlertTriangle className="h-4 w-4" strokeWidth={1.5} aria-hidden />
                <span>Overdue</span>
                <span className="font-mono tabular-nums text-destructive/80">{overdueTasks.length}</span>
              </h2>
              <div className="overflow-hidden rounded-xl border border-destructive/25 bg-destructive/5 divide-y divide-destructive/15">
                {overdueTasks.map((t) => renderTaskRow(t))}
              </div>
            </section>
          )}

          <section className="space-y-2">
            <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Calendar className="h-4 w-4 text-primary" strokeWidth={1.5} aria-hidden />
              <span>Due today</span>
              <span className="font-mono tabular-nums">{dueTodayTasks.length}</span>
            </h2>
            {dueTodayTasks.length === 0 ? (
              <p className="rounded-xl border border-border bg-surface px-4 py-3 text-xs text-muted-foreground">
                No remaining tasks due today
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border bg-surface divide-y divide-border">
                {dueTodayTasks.map((t) => renderTaskRow(t))}
              </div>
            )}
          </section>

          {completedTasks.length > 0 && (
            <section className="space-y-2">
              <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-success" strokeWidth={1.5} aria-hidden />
                <span>Completed today</span>
                <span className="font-mono tabular-nums">{completedTasks.length}</span>
              </h2>
              <div className="overflow-hidden rounded-xl border border-border bg-surface/70 divide-y divide-border">
                {completedTasks.map((t) => renderTaskRow(t))}
              </div>
            </section>
          )}
        </div>
      )}

      <TaskDetailDrawer
        taskId={selectedTaskId}
        isOpen={Boolean(selectedTaskId)}
        onClose={() => setSelectedTaskId(null)}
        workspaceId={activeWorkspaceId || workspace?.id || ''}
        onTaskUpdated={() => void fetchTasks()}
      />

      <AdvancedAddTaskModal
        isOpen={addTaskOpen}
        onClose={() => setAddTaskOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        defaultDueDate={new Date().toISOString().slice(0, 10)}
        sourceModule="TODAY"
        onTaskCreated={() => void fetchTasks()}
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
          {task.untilDone && (
            <Badge variant="warning" className="shrink-0">
              Until done
            </Badge>
          )}
          {carriedCount > 0 && (
            <Badge variant="warning" className="shrink-0 font-mono tabular-nums">
              Carried +{carriedCount}d
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <span className="hidden text-xs text-muted-foreground sm:inline">
            {priorityLabel(task.priority)}
          </span>
          <Badge variant="secondary">{task.status.name}</Badge>
        </div>
      </div>
    );
  }
}
