'use client';

import React, { useState, useEffect } from 'react';
import { CalendarRange, CheckCircle2, Circle, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';

export default function UpcomingPage() {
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
      const list = await tasksApi.getMyTasks('upcoming', activeWorkspaceId);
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

  // Group tasks by horizon
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(23, 59, 59, 999);

  const thisWeekEnd = new Date(now);
  thisWeekEnd.setDate(thisWeekEnd.getDate() + (7 - thisWeekEnd.getDay()));
  thisWeekEnd.setHours(23, 59, 59, 999);

  const tomorrowTasks = tasks.filter((t) => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate);
    return d <= tomorrow && d >= new Date(new Date().setHours(0, 0, 0, 0));
  });

  const thisWeekTasks = tasks.filter((t) => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate);
    return d > tomorrow && d <= thisWeekEnd;
  });

  const laterTasks = tasks.filter((t) => {
    if (!t.dueDate) return true; // tasks without due date also fall here
    const d = new Date(t.dueDate);
    return d > thisWeekEnd;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center space-x-2.5">
            <CalendarRange className="w-6 h-6 text-primary" />
            <span>Upcoming Tasks</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Review upcoming deadlines grouped by time horizons to plan ahead.
          </p>
        </div>

        <Button size="sm" onClick={() => setAddTaskOpen(true)} className="gap-1.5 text-xs font-semibold shrink-0">
          <Plus className="w-4 h-4" />
          <span>Schedule Task</span>
        </Button>
      </div>

      {isLoading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Loading upcoming schedule...</div>
      ) : tasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
          <CalendarRange className="w-10 h-10 text-muted-foreground mx-auto mb-2 opacity-50" />
          <h3 className="text-sm font-semibold text-foreground">No upcoming tasks scheduled</h3>
          <p className="text-xs text-muted-foreground mt-1">
            You don't have any future deadlines on your radar.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Tomorrow Group */}
          {tomorrowTasks.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Tomorrow ({tomorrowTasks.length})
              </h3>
              <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
                {tomorrowTasks.map((t) => renderTaskRow(t))}
              </div>
            </div>
          )}

          {/* This Week Group */}
          {thisWeekTasks.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Later This Week ({thisWeekTasks.length})
              </h3>
              <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
                {thisWeekTasks.map((t) => renderTaskRow(t))}
              </div>
            </div>
          )}

          {/* Later / Next Horizon */}
          {laterTasks.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Next Week & Later ({laterTasks.length})
              </h3>
              <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
                {laterTasks.map((t) => renderTaskRow(t))}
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
        workspaceId={workspace?.id || ''}
        onTaskUpdated={() => fetchTasks()}
      />

      <AdvancedAddTaskModal
        isOpen={addTaskOpen}
        onClose={() => setAddTaskOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        defaultDueDate={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
        sourceModule="UPCOMING"
        onTaskCreated={() => fetchTasks()}
      />
      {completionGate.renderGateModals()}
    </div>
  );

  function renderTaskRow(task: TaskItem) {
    const isDone = task.status.category === 'DONE';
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
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {task.dueDate && (
            <span className="text-xs text-muted-foreground font-mono">
              {new Date(task.dueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
            </span>
          )}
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
