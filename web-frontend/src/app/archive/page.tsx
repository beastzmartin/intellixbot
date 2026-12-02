'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Archive, RotateCcw, Search, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { priorityLabel } from '@/lib/tasks/task-format';

export default function ArchivePage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchArchivedTasks = useCallback(async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setError(null);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setTasks(await tasksApi.listArchived(activeWorkspaceId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This list could not be loaded');
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    void fetchArchivedTasks();
  }, [fetchArchivedTasks]);

  const handleRestore = async (taskId: string) => {
    try {
      setRestoringId(taskId);
      await tasksApi.restoreTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The task could not be restored');
    } finally {
      setRestoringId(null);
    }
  };

  const filtered = tasks.filter((t) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return t.title.toLowerCase().includes(q) || t.taskKey.toLowerCase().includes(q);
  });

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="border-b border-border pb-4">
        <h1 className="flex items-center gap-2 text-xl font-medium tracking-tight text-foreground">
          <Archive className="h-5 w-5 text-primary" strokeWidth={1.5} aria-hidden />
          <span>Archive</span>
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Archived tasks stay searchable for reference without cluttering active project boards
        </p>
      </header>

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <input
          type="search"
          aria-label="Search archived tasks"
          placeholder="Search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="h-9 w-full rounded-lg border border-input-border bg-input pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void fetchArchivedTasks()}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Retry
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading archived tasks">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyStatePanel
          variant="archive"
          title={searchQuery.trim() ? 'No matching archived tasks' : 'No archived tasks'}
          description={
            searchQuery.trim()
              ? 'Adjust or clear your search filter to inspect other archived items'
              : 'Archived tasks appear here when moved out of active projects or task drawers'
          }
          action={
            searchQuery.trim() ? (
              <Button size="sm" variant="outline" onClick={() => setSearchQuery('')}>
                Clear search
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface divide-y divide-border">
          {filtered.map((task) => (
            <div
              key={task.id}
              className="flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-hover"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                  {task.taskKey}
                </span>
                <span className="truncate text-sm font-medium text-foreground">{task.title}</span>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {task.priority && (
                  <span className="hidden text-xs text-muted-foreground sm:inline">
                    {priorityLabel(task.priority)}
                  </span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  loading={restoringId === task.id}
                  onClick={() => void handleRestore(task.id)}
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Restore
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
