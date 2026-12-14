'use client';

import React, { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Copy } from 'lucide-react';
import { tasksApi } from '@/lib/api/tasks.api';

interface TaskDuplicateModalProps {
  isOpen: boolean;
  onClose: () => void;
  taskId: string;
  originalTitle: string;
  onDuplicated: (newTask: any) => void;
}

export function TaskDuplicateModal({
  isOpen,
  onClose,
  taskId,
  originalTitle,
  onDuplicated,
}: TaskDuplicateModalProps) {
  const [newTitle, setNewTitle] = useState(`${originalTitle} (Copy)`);
  const [includeSubtasks, setIncludeSubtasks] = useState(true);
  const [includeChecklists, setIncludeChecklists] = useState(true);
  const [includeAssignees, setIncludeAssignees] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Trying again after a lost answer asks for the same copy; a changed form asks for another one
  const attempt = useRef({ form: '', key: '' });

  const handleDuplicate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setError('Please provide a title for the duplicate task.');
      return;
    }
    try {
      setIsSubmitting(true);
      setError(null);
      const payload = { title: newTitle.trim(), includeSubtasks, includeChecklists, includeAssignees };
      const form = JSON.stringify([taskId, payload]);
      if (attempt.current.form !== form) attempt.current = { form, key: crypto.randomUUID() };
      const duplicated = await tasksApi.duplicateTask(taskId, { ...payload, idempotencyKey: attempt.current.key });
      attempt.current = { form: '', key: '' };
      onDuplicated(duplicated);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to duplicate task');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Copy className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle>Duplicate Task</DialogTitle>
              <p className="text-xs text-muted-foreground truncate max-w-[320px]">{originalTitle}</p>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleDuplicate} className="space-y-4 py-2">
          {error && (
            <div className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
              {error}
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-foreground mb-1 block">New Task Title</label>
            <Input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Task title"
              required
            />
          </div>

          <div className="space-y-2 pt-1 border-t border-border">
            <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">
              Include Elements
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeSubtasks}
                onChange={(e) => setIncludeSubtasks(e.target.checked)}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              Include nested subtasks
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeChecklists}
                onChange={(e) => setIncludeChecklists(e.target.checked)}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              Include checklist items
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeAssignees}
                onChange={(e) => setIncludeAssignees(e.target.checked)}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              Preserve assigned members
            </label>
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={isSubmitting}>
              Duplicate
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
