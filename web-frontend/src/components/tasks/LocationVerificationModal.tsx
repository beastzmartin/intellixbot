'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { NativeModalDialog } from './NativeModalDialog';
import { TaskItem } from '@/lib/api/tasks.api';
import { TaskLocationPanel } from './TaskLocationPanel';

interface LocationVerificationModalProps {
  open: boolean;
  onClose: () => void;
  task: TaskItem | null;
  /** Kept for callers; the server says whether the viewer may review exceptions. */
  canApproveException?: boolean;
  onVerifiedOrUpdated?: (taskUpdate?: Record<string, any>) => void;
}

/**
 * Opened from the completion gate when a location step is missing. It shows the
 * same check-in / checkpoint / check-out panel as the task drawer, so every step
 * and exception can be handled here.
 */
export function LocationVerificationModal({ open, onClose, task, onVerifiedOrUpdated }: LocationVerificationModalProps) {
  if (!task) return null;
  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <MapPin className="h-4 w-4 text-primary" aria-hidden="true" />
          Task location
        </span>
      }
    >
      <TaskLocationPanel taskId={task.id} onChanged={() => onVerifiedOrUpdated?.()} />
    </NativeModalDialog>
  );
}
