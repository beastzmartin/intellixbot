export interface DomainEvent<T = Record<string, any>> {
  eventId: string;
  eventType: string;
  eventVersion: number;
  occurredAt: string;
  organizationId?: string | null;
  workspaceId: string;
  actorId?: string | null;
  resourceType: string;
  resourceId: string;
  resourceVersion: number;
  correlationId?: string | null;
  data: T;
}

export type DomainEventType =
  | 'task.created'
  | 'task.updated'
  | 'task.status.changed'
  | 'task.priority.changed'
  | 'task.assignee.added'
  | 'task.assignee.removed'
  | 'task.department.assigned'
  | 'task.due_date.changed'
  | 'task.completed'
  | 'task.reopened'
  | 'task.archived'
  | 'task.restored'
  | 'task.deleted'
  | 'task.subtask.created'
  | 'task.checklist.updated'
  | 'task.dependency.created'
  | 'task.dependency.removed'
  | 'comment.created'
  | 'comment.mention.created'
  | 'comment.deleted'
  | 'comment.reaction.added'
  | 'attachment.created'
  | 'project.created'
  | 'project.updated'
  | 'project.status.changed'
  | 'project.completed'
  | 'project.access.changed'
  | 'project.member.added'
  | 'project.role.changed'
  | 'project.archived'
  | 'milestone.completed'
  | 'milestone.upcoming'
  | 'department.created'
  | 'department.updated'
  | 'department.member.added'
  | 'department.member.removed'
  | 'notification.created'
  | 'notification.read'
  | 'idea.changed'
  | 'time_tracking.started'
  | 'time_tracking.stopped';
