'use client';

import React, { useState, useEffect } from 'react';
import { Trash2, RotateCcw, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function TrashPage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchTrash = async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setTasks(await tasksApi.listTrash(activeWorkspaceId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This list could not be loaded.');
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTrash();
  }, [activeWorkspaceId, workspaceEpoch]);

  const handleRestoreFromTrash = async (taskId: string) => {
    try {
      await tasksApi.restoreFromTrash(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The task could not be restored.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-extrabold text-destructive tracking-tight flex items-center space-x-2.5">
          <Trash2 className="w-6 h-6" />
          <span>Trash Bin</span>
        </h1>
        <p className="text-xs text-muted-foreground mt-1">
          Deleted tasks can be restored to the project they came from.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {isLoading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Checking trash bin...</div>
      ) : tasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
          <Trash2 className="w-10 h-10 text-muted-foreground mx-auto mb-2 opacity-50" />
          <h3 className="text-sm font-semibold text-foreground">Trash is empty</h3>
          <p className="text-xs text-muted-foreground mt-1">
            No deleted tasks currently in the trash bin.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-destructive/20 bg-card divide-y divide-border overflow-hidden">
          {tasks.map((task) => (
            <div key={task.id} className="flex items-center justify-between p-3.5 hover:bg-destructive/5 transition-colors">
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs font-semibold text-muted-foreground">{task.taskKey}</span>
                <span className="text-sm font-medium text-foreground line-through opacity-75">{task.title}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleRestoreFromTrash(task.id)}
                  className="h-7 text-xs gap-1 text-primary border-primary/20 hover:bg-primary/10"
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
