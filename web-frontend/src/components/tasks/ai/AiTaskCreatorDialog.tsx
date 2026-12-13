'use client';

import React from 'react';
import type { CreateResult } from '@/lib/api/ai-tasks.api';
import { AdvancedAddTaskModal } from '../AdvancedAddTaskModal';

export interface AiTaskCreatorDialogProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId?: string | null;
  defaultProjectId?: string | null;
  defaultDepartmentId?: string | null;
  initialInstruction?: string;
  onCreated?: (result: CreateResult) => void;
}

/**
 * @deprecated AI task creation lives inside the task composer (`AdvancedAddTaskModal`): "Fill with AI" fills the
 * form, and several tasks are reviewed in the same panel. This wrapper only keeps old imports working; it opens
 * that composer. Remove after one release (premium UI phase 2, DEC-355).
 */
export function AiTaskCreatorDialog({ isOpen, onClose, workspaceId, defaultProjectId, defaultDepartmentId, initialInstruction, onCreated }: AiTaskCreatorDialogProps) {
  return (
    <AdvancedAddTaskModal
      isOpen={isOpen}
      onClose={onClose}
      workspaceId={workspaceId || undefined}
      defaultProjectId={defaultProjectId}
      defaultDepartmentId={defaultDepartmentId}
      aiStart={initialInstruction ? { instruction: initialInstruction, autoRun: true } : undefined}
      onAiCreated={onCreated}
      onTaskCreated={(task) => {
        if (task?.id) onCreated?.({ created: [{ ref: 'T1', taskId: task.id, title: task.title, approvalStatus: null, deduplicated: false }], failed: [], createdCount: 1 });
      }}
    />
  );
}
