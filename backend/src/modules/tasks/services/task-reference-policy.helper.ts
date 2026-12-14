import { BadRequestException } from '@nestjs/common';

/**
 * PHX-006: relation IDs accepted on task writes must belong to the same workspace (and, where the
 * relation is project-bound, to the same project as the task). A valid workspace alone is not enough
 * for project-restricted relations. Each distinct ID is checked with one set-based lookup, and the
 * caller must run this before any write so a rejected batch changes nothing.
 */
export interface TaskReferenceInput {
  workspaceId: string;
  /** Project the task will belong to after the write; null for projectless tasks. */
  projectId?: string | null;
  taskGroupId?: string | null;
  milestoneId?: string | null;
  approvalWorkflowId?: string | null;
  labelIds?: string[];
  watcherIds?: string[];
  visibleClientIds?: string[];
  ownerId?: string | null;
  requestedByClientId?: string | null;
  checklistAssigneeIds?: string[];
  /** Files uploaded ahead of the task: only the uploader's own, and only while they belong to no other task. */
  attachments?: { ids: string[]; uploadedBy: string };
}

function distinctIds(ids?: string[] | null): string[] {
  return Array.from(
    new Set((ids ?? []).filter((id): id is string => typeof id === 'string' && id.length > 0)),
  );
}

function invalidReference(field: string): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_TASK_REFERENCE',
    message: `One or more ${field} values do not belong to this workspace or project.`,
    field,
  });
}

export async function assertTaskReferencesInWorkspace(
  prisma: any,
  input: TaskReferenceInput,
): Promise<void> {
  const projectId = input.projectId ?? null;

  if (input.taskGroupId) {
    const group = await prisma.projectTaskGroup.findFirst({
      where: { id: input.taskGroupId, workspaceId: input.workspaceId, deletedAt: null },
      select: { projectId: true },
    });
    if (!group || group.projectId !== projectId) throw invalidReference('taskGroupId');
  }

  if (input.milestoneId) {
    const milestone = await prisma.milestone.findFirst({
      where: { id: input.milestoneId, workspaceId: input.workspaceId },
      select: { projectId: true },
    });
    if (!milestone || milestone.projectId !== projectId) throw invalidReference('milestoneId');
  }

  if (input.approvalWorkflowId) {
    const workflow = await prisma.approvalWorkflow.findFirst({
      where: { id: input.approvalWorkflowId, workspaceId: input.workspaceId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!workflow) throw invalidReference('approvalWorkflowId');
  }

  const labelIds = distinctIds(input.labelIds);
  if (labelIds.length > 0) {
    const found = await prisma.label.count({
      where: { id: { in: labelIds }, workspaceId: input.workspaceId },
    });
    if (found !== labelIds.length) throw invalidReference('labelIds');
  }

  // Watchers must hold an ACTIVE workspace membership. A global user identity is not enough.
  const watcherIds = distinctIds(input.watcherIds);
  if (watcherIds.length > 0) {
    const found = await prisma.workspaceMembership.count({
      where: { workspaceId: input.workspaceId, userId: { in: watcherIds }, status: 'ACTIVE' },
    });
    if (found !== watcherIds.length) throw invalidReference('watcherIds');
  }

  for (const [field, ids] of [
    ['ownerId', distinctIds(input.ownerId ? [input.ownerId] : [])],
    ['checklists.items.assignedUserId', distinctIds(input.checklistAssigneeIds)],
  ] as const) {
    if (ids.length === 0) continue;
    const found = await prisma.workspaceMembership.count({
      where: { workspaceId: input.workspaceId, userId: { in: ids }, status: 'ACTIVE' },
    });
    if (found !== ids.length) throw invalidReference(field);
  }

  if (input.requestedByClientId) {
    const client = await prisma.client.count({
      where: { id: input.requestedByClientId, workspaceId: input.workspaceId },
    });
    if (client !== 1) throw invalidReference('requestedByClientId');
  }

  const attachmentIds = distinctIds(input.attachments?.ids);
  if (attachmentIds.length > 0) {
    const found = await prisma.taskAttachment.count({
      where: {
        id: { in: attachmentIds },
        workspaceId: input.workspaceId,
        uploadedBy: input.attachments!.uploadedBy,
        taskId: null,
        deletedAt: null,
      },
    });
    if (found !== attachmentIds.length) throw invalidReference('attachmentIds');
  }

  const clientIds = distinctIds(input.visibleClientIds);
  if (clientIds.length > 0) {
    const found = await prisma.client.count({
      where: { id: { in: clientIds }, workspaceId: input.workspaceId, status: 'ACTIVE' },
    });
    if (found !== clientIds.length) throw invalidReference('visibleClientIds');
  }
}
