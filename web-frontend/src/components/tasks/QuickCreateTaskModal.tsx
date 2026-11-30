'use client';

import React from 'react';
import { AdvancedAddTaskModal } from './AdvancedAddTaskModal';
import type { TaskItem } from '@/lib/api/tasks.api';
import type { IdeaDraftContext } from '@/lib/tasks/task-creation-adapters';

export interface QuickCreateTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: () => void;
  onTaskCreated?: (task?: TaskItem) => void;
  workspaceId?: string;
  defaultProjectId?: string | null;
  defaultTaskListId?: string | null;
  defaultTaskGroupId?: string | null;
  defaultMilestoneId?: string | null;
  defaultDepartmentId?: string | null;
  defaultEmployeeId?: string | null;
  defaultClientId?: string | null;
  defaultTemplateId?: string | null;
  defaultDueDate?: string | null;
  defaultStartDate?: string | null;
  sourceModule?: string;
  sourceRecordId?: string;
  ideaDraft?: IdeaDraftContext;
}

/**
 * Shared entrypoint wrapper delegating all Quick Add and contextual "+ Add Task" actions
 * to the single Unified AdvancedAddTaskModal so every trigger stays synchronized.
 */
export function QuickCreateTaskModal(props: QuickCreateTaskModalProps) {
  return <AdvancedAddTaskModal {...props} />;
}
