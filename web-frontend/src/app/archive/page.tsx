'use client';

import React, { useState, useEffect } from 'react';
import { Archive, RotateCcw, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function ArchivePage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchArchivedTasks = async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setTasks(await tasksApi.listArchived(activeWorkspaceId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This list could not be loaded.');
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchArchivedTasks();
  }, [activeWorkspaceId, workspaceEpoch]);

  const handleRestore = async (taskId: string) => {
    try {
      await tasksApi.restoreTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The task could not be restored.');
    }
  };

  const filtered = tasks.filter((t) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return t.title.toLowerCase().includes(q) || t.taskKey.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center space-x-2.5">
          <Archive className="w-6 h-6 text-primary" />
          <span>Archived Items</span>
        </h1>
        <p className="text-xs text-muted-foreground mt-1">
          Archived tasks are preserved for compliance and reference without cluttering active project boards.
        </p>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search archived tasks..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full h-10 rounded-xl border border-border bg-card pl-9 pr-4 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {isLoading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Loading archive records...</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
          <Archive className="w-10 h-10 text-muted-foreground mx-auto mb-2 opacity-50" />
          <h3 className="text-sm font-semibold text-foreground">No archived tasks</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Archived tasks will appear here when archived from projects or task detail drawers.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
          {filtered.map((task) => (
            <div key={task.id} className="flex items-center justify-between p-3.5 hover:bg-muted/30 transition-colors">
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs font-semibold text-muted-foreground">{task.taskKey}</span>
                <span className="text-sm font-medium text-foreground">{task.title}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleRestore(task.id)}
                  className="h-7 text-xs gap-1"
                >
                  <RotateCcw className="h-3 w-3" />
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
