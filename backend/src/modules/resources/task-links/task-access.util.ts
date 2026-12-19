import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { resolveTaskActionCapabilities } from '../../tasks/services/task-action-capabilities.helper';
import { assertTaskReadable, TaskReadPolicyDeps } from '../../tasks/services/task-read-policy.helper';

/**
 * Task access for connected-operations documents (Master Prompt 03). Reuses the canonical task read
 * policy and action capabilities, so a resource endpoint never grants more task access than the
 * task screens do (project boundary, read scope, subtask inheritance, archived/deleted state).
 */
const PARTICIPANTS = {
  createdBy: true,
  ownerId: true,
  departmentId: true,
  approvalHold: true,
  assignments: { select: { userId: true } },
  watchers: { select: { userId: true } },
  departments: { select: { departmentId: true } },
} as const;

export const TASK_POLICY_SELECT = {
  id: true,
  workspaceId: true,
  projectId: true,
  parentTaskId: true,
  title: true,
  taskKey: true,
  dueDate: true,
  completedAt: true,
  isArchived: true,
  deletedAt: true,
  ...PARTICIPANTS,
  status: { select: { name: true, category: true } },
  parentTask: { select: { id: true, projectId: true, ...PARTICIPANTS } },
} as const;

export async function loadTaskForPolicy(deps: TaskReadPolicyDeps, workspaceId: string, taskId: string): Promise<any> {
  const task = await deps.prisma.task.findFirst({ where: { id: taskId, workspaceId }, select: TASK_POLICY_SELECT });
  if (!task || task.deletedAt) throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
  return task;
}

/** Throws 404 when the reader may not open the task (no existence leak across scopes). */
export async function assertTaskVisible(deps: TaskReadPolicyDeps, userId: string, task: any): Promise<void> {
  try {
    await assertTaskReadable(deps, userId, task);
  } catch {
    throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
  }
}

export async function canViewTask(deps: TaskReadPolicyDeps, userId: string, task: any): Promise<boolean> {
  try {
    await assertTaskReadable(deps, userId, task);
    return true;
  } catch {
    return false;
  }
}

/** Planning data follows the task's own edit right (task.update within scope, project create/edit, task active). */
export async function assertTaskEditable(deps: TaskReadPolicyDeps, userId: string, task: any): Promise<void> {
  await assertTaskVisible(deps, userId, task);
  const caps = await resolveTaskActionCapabilities(deps, userId, task);
  if (!caps.canUpdate) {
    throw new ForbiddenException({
      code: task.isArchived ? 'TASK_ARCHIVED' : 'TASK_EDIT_DENIED',
      message: task.isArchived ? 'Archived tasks cannot be changed.' : 'You cannot edit this task.',
    });
  }
}

/**
 * Material planning on a task: the task edit right, or being the task's creator, owner or assignee
 * (the people doing the work plan what they need, as with material requests). Archived and
 * deleted tasks are never plannable.
 */
export async function assertTaskPlannable(deps: TaskReadPolicyDeps, userId: string, task: any): Promise<void> {
  await assertTaskVisible(deps, userId, task);
  if (task.isArchived) throw new ForbiddenException({ code: 'TASK_ARCHIVED', message: 'Archived tasks cannot be changed.' });
  const participant = task.createdBy === userId || task.ownerId === userId || (task.assignments || []).some((a: any) => a?.userId === userId);
  if (participant) return;
  const caps = await resolveTaskActionCapabilities(deps, userId, task);
  if (!caps.canUpdate) throw new ForbiddenException({ code: 'TASK_EDIT_DENIED', message: 'Only people who can edit this task or work on it can plan its materials.' });
}
