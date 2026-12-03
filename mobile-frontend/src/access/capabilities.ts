/**
 * Permission-to-capability map — the ONE place the app decides what to offer.
 *
 * Every tab, route registration, row action and request-eligibility check
 * reads a capability from here, so they cannot disagree. Keys are the
 * backend's real PermissionKey values (permissionKeys.generated.ts); each entry
 * cites the backend check it mirrors. The server still authorizes every request.
 *
 * Scope rules (documented, nothing invented):
 *  - Workspace grants come only from the server: /me/context `activePermissions`
 *    for the active workspace, the switch response's `effectivePermissions`, or
 *    GET /workspaces/{id}/permissions.
 *  - Organization grants are never derived on the client. No contract operation
 *    returns them (KNOWN_ISSUES MOB3-004), so organization capabilities start
 *    `unresolved` and are settled by the authorised read itself (200 → allowed,
 *    403 → denied), recorded per account + organization.
 *  - Personal workspaces have no organization and cannot receive invitations
 *    (backend CANNOT_INVITE_TO_PERSONAL_WORKSPACE), so those capabilities are denied there.
 */

import type {ConfirmedScope} from '../features/workspaces/types';

import type {PermissionKey} from './permissionKeys.generated';

export type CapabilityState = 'unresolved' | 'allowed' | 'denied';

interface WorkspaceCapability {
  readonly scope: 'workspace';
  readonly all: ReadonlyArray<PermissionKey>;
  /** When present, at least one of these is needed as well (backend `hasAnyPermission`). */
  readonly any?: ReadonlyArray<PermissionKey>;
  readonly notInPersonal?: boolean;
  readonly source: string;
}

interface OrganizationCapability {
  readonly scope: 'organization';
  readonly all: ReadonlyArray<PermissionKey>;
  readonly source: string;
}

export type Capability = WorkspaceCapability | OrganizationCapability;

export const CAPABILITIES = {
  /** People list + detail: both keys asserted in people-directory.service.ts list()/detail(). */
  'directory.people': {
    scope: 'workspace',
    all: ['employees.view', 'workspace.members.read'],
    source: 'people-directory.service.ts list(), detail()',
  },
  /** Departments list, detail, members: departments.service.ts listDepartments(), getDepartment(), listMembers(). */
  'directory.departments': {
    scope: 'workspace',
    all: ['departments.view'],
    source: 'departments.service.ts',
  },
  /** Teams belong to the organization: teams.service.ts listTeams()/getTeam() assert team.read on organizationId. */
  'directory.teams': {
    scope: 'organization',
    all: ['team.read'],
    source: 'teams.service.ts listTeams(), getTeam()',
  },
  /** Sent invitations: invitations.service.ts list (invitation.read). */
  'invitations.sent': {
    scope: 'workspace',
    all: ['invitation.read'],
    notInPersonal: true,
    source: 'invitations.service.ts listInvitations()',
  },
  /** Create: invitations.service.ts createInvitation (invitation.create; delegation ceiling server-side). */
  'invitations.create': {
    scope: 'workspace',
    all: ['invitation.create'],
    notInPersonal: true,
    source: 'invitations.service.ts createInvitation()',
  },
  'invitations.resend': {
    scope: 'workspace',
    all: ['invitation.resend'],
    notInPersonal: true,
    source: 'invitations.service.ts resendInvitation()',
  },
  'invitations.revoke': {
    scope: 'workspace',
    all: ['invitation.revoke'],
    notInPersonal: true,
    source: 'invitations.service.ts revokeInvitation()',
  },
  /** Role picker for invitations: roles.service.ts listWorkspaceRoles (workspace.roles.read). */
  'roles.read': {
    scope: 'workspace',
    all: ['workspace.roles.read'],
    notInPersonal: true,
    source: 'roles.service.ts listWorkspaceRoles()',
  },

  // ---------------------------------------------------------------- Part 4: tasks
  // Each entry mirrors the backend assertion named in `source`. The server still
  // re-checks every request (and project-level `create_edit_tasks` / `view`, which
  // no contract operation exposes to the client, so a 403 there is handled per action).
  'tasks.read': {scope: 'workspace', all: ['task.read'], source: 'tasks.service.ts getTask(), queryTasks(); productivity-views getMyTasks()'},
  'tasks.create': {scope: 'workspace', all: ['task.create'], source: 'task-unified.service.ts createUnifiedTasks(); tasks.service.ts createSubtask()'},
  'tasks.update': {scope: 'workspace', all: ['task.update'], source: 'tasks.service.ts updateTask(); custom-fields setTaskFieldValues()'},
  'tasks.complete': {scope: 'workspace', all: ['task.complete'], source: 'tasks.service.ts completeTask()'},
  'tasks.reopen': {scope: 'workspace', all: ['task.reopen'], source: 'tasks.service.ts reopenTask()'},
  'tasks.archive': {scope: 'workspace', all: ['task.archive'], source: 'tasks.service.ts archiveTask()'},
  /** Unarchive (POST /tasks/{id}/restore) and restore from Trash both assert task.restore. */
  'tasks.restore': {scope: 'workspace', all: ['task.restore'], source: 'tasks.service.ts restoreTask(), restoreFromTrash()'},
  /** DELETE /tasks/{id} moves to Trash (soft delete); there is no permanent delete operation. */
  'tasks.trash': {scope: 'workspace', all: ['task.delete'], source: 'tasks.service.ts moveToTrash()'},
  'tasks.archiveView': {scope: 'workspace', all: ['archive.view'], source: 'tasks.service.ts listRemovedTasks(archived)'},
  'tasks.trashView': {scope: 'workspace', all: ['trash.view'], source: 'tasks.service.ts listRemovedTasks(trash)'},
  /** Personal quick-capture Inbox list: task-lists.service.ts getOrCreateInbox() asserts task_list.read. */
  'tasks.inbox': {scope: 'workspace', all: ['task.read', 'task_list.read'], source: 'task-lists.service.ts getOrCreateInbox() + tasks.service.ts queryTasks()'},
  /** Attaching / detaching labels is a task edit (labels.service.ts setTaskLabels asserts task.update). */
  'labels.attach': {scope: 'workspace', all: ['task.update'], source: 'labels.service.ts setTaskLabels(), attachLabels(), detachLabel()'},
  /** Creating a label definition is separate (label.create, or workspace.update as fallback server-side). */
  'labels.create': {scope: 'workspace', all: ['label.create'], source: 'labels.service.ts createLabel()'},
  'relations.manage': {scope: 'workspace', all: ['task.update'], source: 'task-relations.service.ts addRelationship(), removeRelationship()'},
  'dependencies.manage': {scope: 'workspace', all: ['dependency.manage'], source: 'task-relations.service.ts addDependency(), removeDependency()'},
  /** Tick / untick: checklists.service.ts assertChecklistPermission('complete'). */
  'checklist.toggle': {
    scope: 'workspace',
    all: [],
    any: ['checklist.complete', 'checklist.submit_proof', 'task.complete', 'checklist.manage'],
    source: "checklists.service.ts assertChecklistPermission('complete')",
  },
  /** Add, rename, reorder, remove: checklists.service.ts assertChecklistPermission('edit'). */
  'checklist.edit': {
    scope: 'workspace',
    all: [],
    any: ['checklist.manage', 'checklist.configure', 'task.update'],
    source: "checklists.service.ts assertChecklistPermission('edit')",
  },
  'time.read': {scope: 'workspace', all: ['time_tracking.read'], source: 'time-tracking.service.ts listTaskTimeEntries()'},
  /** Start/stop own timer, manual entry, edit own entry. */
  'time.track': {scope: 'workspace', all: ['time_tracking.create'], source: 'time-tracking.service.ts startTimer(), stopTimer(), createManualEntry(), updateTimeEntry(own)'},
  /** Edit or delete another person's entry. */
  'time.manageOthers': {scope: 'workspace', all: ['time_tracking.manage'], source: 'time-tracking.service.ts updateTimeEntry(other), deleteTimeEntry(other)'},
} as const satisfies Record<string, Capability>;

export type CapabilityId = keyof typeof CAPABILITIES;

/** Server answers for organization-scoped capabilities, keyed `${accountId}:${organizationId}:${capability}`. */
export type OrganizationAnswers = ReadonlyMap<string, 'allowed' | 'denied'>;

export function organizationAnswerKey(accountId: string, organizationId: string, id: CapabilityId): string {
  return `${accountId}:${organizationId}:${id}`;
}

export function evaluateCapability(
  id: CapabilityId,
  scope: ConfirmedScope | null,
  orgAnswers: OrganizationAnswers,
): CapabilityState {
  if (scope == null) {
    return 'unresolved';
  }
  const cap: Capability = CAPABILITIES[id];
  if (cap.scope === 'workspace') {
    if (cap.notInPersonal === true && scope.isPersonal) {
      return 'denied';
    }
    const anyOk = cap.any == null || cap.any.some(k => scope.grants.has(k));
    return anyOk && cap.all.every(k => scope.grants.has(k)) ? 'allowed' : 'denied';
  }
  // Organization scope
  if (scope.isPersonal || scope.organizationId == null) {
    return 'denied';
  }
  return orgAnswers.get(organizationAnswerKey(scope.accountId, scope.organizationId, id)) ?? 'unresolved';
}
