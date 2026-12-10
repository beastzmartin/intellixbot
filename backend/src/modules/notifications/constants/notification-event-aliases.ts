/**
 * Explicit canonical event-key alias table & normalization utilities.
 *
 * CRITICAL: Never perform global `_` -> `.` replacement! Valid canonical keys such as
 * `task.due_date.changed`, `task.due_soon`, `approval.level_activated`, `approval.changes_requested`,
 * `employee.joined_workspace`, `billing.*`, `idea.converted_to_task`, and `ai.*` intentionally
 * contain underscores and must remain intact.
 */
export const NOTIFICATION_EVENT_KEY_ALIASES: Readonly<Record<string, string>> = {
  // 13 explicit Audit 05 producer/registry mismatches (plus legacy equivalents)
  'task.status_changed': 'task.status.changed',
  'task.comment_added': 'task.comment.added',
  'task.user_mentioned': 'task.user.mentioned',
  'task.priority_changed': 'task.priority.changed',
  'task.due_date_changed': 'task.due_date.changed',
  'task.checklist_completed': 'task.checklist.completed',
  'department.member_added': 'department.member.added',
  'project.member_added': 'project.member.added',
  'project.status_changed': 'project.status.changed',
  'project.deadline_approaching': 'project.deadline.approaching',
  'project.milestone_completed': 'milestone.completed',
  'milestone.milestone_completed': 'milestone.completed',
  milestone_completed: 'milestone.completed',
  'project.milestone_overdue': 'milestone.overdue',
  'milestone.milestone_overdue': 'milestone.overdue',
  milestone_overdue: 'milestone.overdue',
  'workspace.ownership_transferred': 'workspace.ownership.transferred',

  // Additional legacy/emitter aliases
  'project.milestone_approaching': 'milestone.approaching',
  'milestone.milestone_approaching': 'milestone.approaching',
  milestone_approaching: 'milestone.approaching',
  'project.role_changed': 'project.assigned',
  'project.role.changed': 'project.assigned',
  'project.access.changed': 'project.assigned',
  'project.member_updated': 'project.assigned',
  'project.comment_added': 'project.comment.added',
  'project.comment.created': 'project.comment.added',
  'project.comment.mention': 'project.comment.added',
  'client.invitation_accepted': 'client.invitation.accepted',
  'task.client_request': 'task.client_request.created',
  'member.invitation.accepted': 'employee.invitation.accepted',
  'task.assignee.added': 'task.assigned',
  'task.dependency.unblocked': 'task.unblocked',
  'task.dependency.reblocked': 'task.updated',
  'task.dependency_reblocked': 'task.updated',
  'comment.created': 'task.comment.added',
  'comment.mention.created': 'task.user.mentioned',
  'comment.reaction.added': 'task.comment.reaction.added',
  // HRMS leave decisions are announced once, under the shared leave key (HrmsLeaveService dispatches it).
  'hrms.leave.decided': 'leave.decided',
  'hrms.leave.submitted': 'leave.requested',
};

/** Reverse index: canonical key -> all equivalent keys (canonical + legacy aliases) for backward-compatible DB queries. */
export const LEGACY_EVENT_KEYS_BY_CANONICAL: Readonly<Record<string, readonly string[]>> = (() => {
  const grouped: Record<string, string[]> = {};
  for (const [alias, canonical] of Object.entries(NOTIFICATION_EVENT_KEY_ALIASES)) {
    if (!grouped[canonical]) grouped[canonical] = [canonical];
    if (!grouped[canonical].includes(alias)) grouped[canonical].push(alias);
  }
  return grouped;
})();

/**
 * Maps legacy `approval.decided`, `client.approval.decided`, or `approval.decision` into canonical outcome keys.
 */
export function resolveApprovalOutcomeEventKey(ctx?: {
  decision?: unknown;
  status?: unknown;
  outcome?: unknown;
}): string {
  const token = String(ctx?.decision || ctx?.outcome || ctx?.status || '')
    .trim()
    .toUpperCase();
  if (token === 'APPROVE' || token === 'APPROVED') return 'approval.approved';
  if (token === 'REJECT' || token === 'REJECTED') return 'approval.rejected';
  if (token === 'REQUEST_CHANGES' || token === 'CHANGES_REQUESTED') return 'approval.changes_requested';
  return 'approval.workflow.completed';
}

/**
 * Normalizes any incoming or stored notification eventKey to its canonical registry key once at intake.
 */
export function normalizeNotificationEventKey(
  rawEventKey: string,
  outcomeCtx?: { decision?: unknown; status?: unknown; outcome?: unknown },
): string {
  const trimmed = String(rawEventKey || '').trim();
  if (!trimmed) return '';
  if (trimmed === 'approval.decided' || trimmed === 'client.approval.decided' || trimmed === 'approval.decision') {
    return resolveApprovalOutcomeEventKey(outcomeCtx);
  }
  return NOTIFICATION_EVENT_KEY_ALIASES[trimmed] || trimmed;
}

/**
 * Returns the canonical event key along with any legacy aliases so saved rules, workspace configs,
 * templates, and escalation policies referencing an old alias continue matching seamlessly.
 */
export function getEquivalentNotificationEventKeys(rawEventKey: string): string[] {
  const canonical = normalizeNotificationEventKey(rawEventKey);
  if (!canonical) return [];
  const list = LEGACY_EVENT_KEYS_BY_CANONICAL[canonical];
  if (!list) {
    return rawEventKey && rawEventKey !== canonical ? [canonical, rawEventKey] : [canonical];
  }
  return rawEventKey && !list.includes(rawEventKey) ? [...list, rawEventKey] : [...list];
}
