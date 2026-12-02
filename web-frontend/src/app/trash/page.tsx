'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Trash2, RotateCcw, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function TrashPage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const fetchTrash = useCallback(async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setError(null);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setTasks(await tasksApi.listTrash(activeWorkspaceId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This list could not be loaded');
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    void fetchTrash();
  }, [fetchTrash]);

  const handleRestoreFromTrash = async (taskId: string) => {
    try {
      setRestoringId(taskId);
      await tasksApi.restoreFromTrash(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The task could not be restored');
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="border-b border-border pb-4">
        <h1 className="flex items-center gap-2 text-xl font-medium tracking-tight text-foreground">
          <Trash2 className="h-5 w-5 text-destructive" strokeWidth={1.5} aria-hidden />
          <span>Trash</span>
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Deleted tasks stay recoverable and can be restored back to their original project
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void fetchTrash()}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Retry
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading deleted tasks">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : tasks.length === 0 ? (
        <EmptyStatePanel
          variant="trash"
          title="Trash is empty"
          description="No deleted tasks are waiting in Trash"
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface divide-y divide-border">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-hover"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                  {task.taskKey}
                </span>
                <span className="truncate text-sm font-medium text-muted-foreground line-through">
                  {task.title}
                </span>
              </div>
              <Button
                variant="outline"
                size="sm"
                loading={restoringId === task.id}
                onClick={() => void handleRestoreFromTrash(task.id)}
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                Restore
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
