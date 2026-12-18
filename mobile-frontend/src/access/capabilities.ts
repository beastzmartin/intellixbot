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
  readonly excludeForGuest?: boolean;
  /** External client members (memberType CLIENT) never get this, like guests. */
  readonly excludeForClient?: boolean;
  readonly module?: string;
  readonly anyModule?: ReadonlyArray<string>;
  readonly navGroup?: 'attendance' | 'hrms' | 'workplace';
  readonly workplaceFeature?:
    | 'profile'
    | 'attendance'
    | 'shifts'
    | 'leave'
    | 'holidays'
    | 'payslips'
    | 'expenses'
    | 'assets'
    | 'documents'
    | 'policies'
    | 'helpdesk'
    | 'grievances'
    | 'onboarding'
    | 'training'
    | 'requests'
    | 'reports';
  /**
   * Personal workspaces have no paid subscription to protect: the owner always
   * sees its (free) plan. Applied after the guest/client exclusions.
   */
  readonly allowInPersonal?: boolean;
  readonly source: string;
}

interface OrganizationCapability {
  readonly scope: 'organization';
  readonly all: ReadonlyArray<PermissionKey>;
  readonly excludeForGuest?: boolean;
  readonly source: string;
}

export type Capability = WorkspaceCapability | OrganizationCapability;

export const CAPABILITIES = {
  /** People list + detail: both keys asserted in people-directory.service.ts list()/detail(). */
  'directory.people': {
    scope: 'workspace',
    all: ['employees.view', 'workspace.members.read'],
    notInPersonal: true,
    excludeForGuest: true,
    module: 'employees',
    source: 'people-directory.service.ts list(), detail()',
  },
  /** Departments list, detail, members: departments.service.ts listDepartments(), getDepartment(), listMembers(). */
  'directory.departments': {
    scope: 'workspace',
    all: ['departments.view'],
    notInPersonal: true,
    excludeForGuest: true,
    module: 'departments',
    source: 'departments.service.ts',
  },
  /** Teams belong to the organization: teams.service.ts listTeams()/getTeam() assert team.read on organizationId. */
  'directory.teams': {
    scope: 'organization',
    all: ['team.read'],
    excludeForGuest: true,
    source: 'teams.service.ts listTeams(), getTeam()',
  },
  /** Sent invitations: invitations.service.ts list (invitation.read). */
  'invitations.sent': {
    scope: 'workspace',
    all: ['invitation.read'],
    notInPersonal: true,
    excludeForGuest: true,
    source: 'invitations.service.ts listInvitations()',
  },
  /** Create: invitations.service.ts createInvitation (invitation.create; delegation ceiling server-side). */
  'invitations.create': {
    scope: 'workspace',
    all: ['invitation.create'],
    notInPersonal: true,
    excludeForGuest: true,
    source: 'invitations.service.ts createInvitation()',
  },
  'invitations.resend': {
    scope: 'workspace',
    all: ['invitation.resend'],
    notInPersonal: true,
    excludeForGuest: true,
    source: 'invitations.service.ts resendInvitation()',
  },
  'invitations.revoke': {
    scope: 'workspace',
    all: ['invitation.revoke'],
    notInPersonal: true,
    excludeForGuest: true,
    source: 'invitations.service.ts revokeInvitation()',
  },
  /** Role picker for invitations: roles.service.ts listWorkspaceRoles (workspace.roles.read). */
  'roles.read': {
    scope: 'workspace',
    all: ['workspace.roles.read'],
    notInPersonal: true,
    excludeForGuest: true,
    source: 'roles.service.ts listWorkspaceRoles()',
  },

  // ---------------------------------------------------------------- Part 4: tasks
  // Each entry mirrors the backend assertion named in `source`. The server still
  // re-checks every request (and project-level `create_edit_tasks` / `view`, which
  // no contract operation exposes to the client, so a 403 there is handled per action).
  'tasks.read': {scope: 'workspace', all: ['task.read'], module: 'tasks', source: 'tasks.service.ts getTask(), queryTasks(); productivity-views getMyTasks()'},
  'tasks.create': {scope: 'workspace', all: ['task.create'], module: 'tasks', source: 'task-unified.service.ts createUnifiedTasks(); tasks.service.ts createSubtask()'},
  'tasks.update': {scope: 'workspace', all: ['task.update'], module: 'tasks', source: 'tasks.service.ts updateTask(); custom-fields setTaskFieldValues()'},
  'tasks.complete': {scope: 'workspace', all: ['task.complete'], module: 'tasks', source: 'tasks.service.ts completeTask()'},
  'tasks.reopen': {scope: 'workspace', all: ['task.reopen'], module: 'tasks', source: 'tasks.service.ts reopenTask()'},
  'tasks.archive': {scope: 'workspace', all: ['task.archive'], module: 'tasks', source: 'tasks.service.ts archiveTask()'},
  /** Unarchive (POST /tasks/{id}/restore) and restore from Trash both assert task.restore. */
  'tasks.restore': {scope: 'workspace', all: ['task.restore'], module: 'tasks', source: 'tasks.service.ts restoreTask(), restoreFromTrash()'},
  /** DELETE /tasks/{id} moves to Trash (soft delete); there is no permanent delete operation. */
  'tasks.trash': {scope: 'workspace', all: ['task.delete'], module: 'tasks', source: 'tasks.service.ts moveToTrash()'},
  'tasks.archiveView': {scope: 'workspace', all: ['archive.view'], module: 'tasks', excludeForGuest: true, source: 'tasks.service.ts listRemovedTasks(archived)'},
  'tasks.trashView': {scope: 'workspace', all: ['trash.view'], module: 'tasks', excludeForGuest: true, source: 'tasks.service.ts listRemovedTasks(trash)'},
  /** Personal quick-capture Inbox list: task-lists.service.ts getOrCreateInbox() asserts task_list.read. */
  'tasks.inbox': {scope: 'workspace', all: ['task.read', 'task_list.read'], module: 'tasks', source: 'task-lists.service.ts getOrCreateInbox() + tasks.service.ts queryTasks()'},
  /** Attaching / detaching labels is a task edit (labels.service.ts setTaskLabels asserts task.update). */
  'labels.attach': {scope: 'workspace', all: ['task.update'], module: 'tasks', source: 'labels.service.ts setTaskLabels(), attachLabels(), detachLabel()'},
  /** Creating a label definition is separate (label.create, or workspace.update as fallback server-side). */
  'labels.create': {scope: 'workspace', all: ['label.create'], module: 'tasks', source: 'labels.service.ts createLabel()'},
  'relations.manage': {scope: 'workspace', all: ['task.update'], module: 'tasks', source: 'task-relations.service.ts addRelationship(), removeRelationship()'},
  'dependencies.manage': {scope: 'workspace', all: ['dependency.manage'], module: 'tasks', source: 'task-relations.service.ts addDependency(), removeDependency()'},
  // ---------------------------------------------------------------- repo unit 10: editing & collaboration
  // The backend checks task.* keys for comments and attachments; the separate
  // comment.* / attachment.* keys exist in the catalog but are not asserted
  // anywhere (KNOWN_ISSUES MOB10-002), so they are not used here.
  /** Assignee add/remove and reparent-with-assignees: tasks.service.ts assignUsers(), removeAssignee() (task.assign). */
  'tasks.assign': {scope: 'workspace', all: ['task.assign'], module: 'tasks', source: 'tasks.service.ts assignUsers(), removeAssignee()'},
  /** POST /tasks/{id}/move: tasks.service.ts moveTask() (task.move + project access). */
  'tasks.move': {scope: 'workspace', all: ['task.move'], module: 'tasks', source: 'tasks.service.ts moveTask()'},
  /** POST /tasks/bulk-move-project: per task, bulkMoveTasksToProject() (task.update + create on target). */
  'tasks.bulkMove': {scope: 'workspace', all: ['task.update', 'task.create'], anyModule: ['tasks', 'projects'], source: 'tasks.service.ts bulkMoveTasksToProject()'},
  /** POST /tasks/{id}/duplicate: tasks.service.ts duplicateTask() (task.create). */
  'tasks.duplicate': {scope: 'workspace', all: ['task.create'], module: 'tasks', source: 'tasks.service.ts duplicateTask()'},
  /** Reorder / reparent: tasks.service.ts reorderTask(), reparentTask() (task.update + project edit). */
  'tasks.structure': {scope: 'workspace', all: ['task.update'], module: 'tasks', source: 'tasks.service.ts reorderTask(), reparentTask()'},
  /** POST /tasks/bulk: bulkOperations() asserts task.update, then each task's own action check. */
  'tasks.bulk': {scope: 'workspace', all: ['task.update'], module: 'tasks', source: 'tasks.service.ts bulkOperations()'},
  /** Read comments, react, watch yourself, read attachments and activity: task.read (+ project view). */
  'tasks.discuss.read': {scope: 'workspace', all: ['task.read'], module: 'tasks', source: 'tasks.service.ts getTaskComments(), toggleCommentReaction(), getTaskActivity(); task-relations addWatcher(self)'},
  /** Post comments: tasks.service.ts createTaskComment() (comment.create). */
  'tasks.comment': {scope: 'workspace', all: ['comment.create'], module: 'tasks', source: 'tasks.service.ts createTaskComment()'},
  /** Delete own comments: tasks.service.ts deleteTaskComment() (comment.create | comment.delete). */
  'tasks.comment.deleteOwn': {scope: 'workspace', all: [], any: ['comment.create', 'comment.delete'], module: 'tasks', source: 'tasks.service.ts deleteTaskComment(own)'},
  /** Moderate / delete any user's comment: tasks.service.ts deleteTaskComment() (comment.delete). */
  'tasks.comment.moderate': {scope: 'workspace', all: ['comment.delete'], module: 'tasks', source: 'tasks.service.ts deleteTaskComment()'},
  /** Upload / link attachments: tasks.service.ts createTaskAttachment() (attachment.create). */
  'tasks.attach': {scope: 'workspace', all: ['attachment.create'], module: 'tasks', source: 'tasks.service.ts createTaskAttachment(), uploadTaskAttachmentBinary()'},
  /** Remove own attachments: tasks.service.ts deleteTaskAttachment() (attachment.create | attachment.delete). */
  'tasks.attach.deleteOwn': {scope: 'workspace', all: [], any: ['attachment.create', 'attachment.delete'], module: 'tasks', source: 'tasks.service.ts deleteTaskAttachment(own)'},
  /** Moderate / delete any user's attachment: tasks.service.ts deleteTaskAttachment() (attachment.delete). */
  'tasks.attach.moderate': {scope: 'workspace', all: ['attachment.delete'], module: 'tasks', source: 'tasks.service.ts deleteTaskAttachment()'},
  /** Add or remove someone else as a watcher, or replace the list: task-relations setWatchers()/addWatcher(other) (task.update). */
  'tasks.watchers.manage': {scope: 'workspace', all: ['task.update'], module: 'tasks', source: 'task-relations.service.ts setWatchers(), addWatcher(), removeWatcher()'},
  /** Rename / delete label definitions: labels.service.ts updateLabel(), deleteLabel() (workspace.update). */
  'labels.manage': {scope: 'workspace', all: ['workspace.update'], module: 'tasks', excludeForGuest: true, source: 'labels.service.ts updateLabel(), deleteLabel()'},
  /** Inline project creation from the picker: projects.service.ts createProject() (project.create). */
  'projects.create': {scope: 'workspace', all: ['project.create'], module: 'projects', source: 'projects.service.ts createProject()'},
  /** Inline task-list creation from the picker: task-lists.service.ts createTaskList() (task_list.create). */
  'taskLists.create': {scope: 'workspace', all: ['task_list.create'], anyModule: ['tasks', 'projects'], source: 'task-lists.service.ts createTaskList()'},
  /** Stored workspace files (link existing asset): files.controller.ts getAssetMetadata()/uploadWorkspaceFile() (workspace.read). */
  'files.workspace': {scope: 'workspace', all: ['workspace.read'], excludeForGuest: true, source: 'files.controller.ts assertCanReadAsset(), uploadWorkspaceFile()'},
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
  // ---------------------------------------------------------------- repo unit 11: recurrence, proof, location, templates, checklists
  /** Recurrence and reminders change the task: tasks.service.ts upsertTaskRecurrence(), deleteTaskRecurrence(), updateTask(reminders) (task.update). */
  'tasks.schedule': {scope: 'workspace', all: ['task.update'], module: 'tasks', source: 'tasks.service.ts upsertTaskRecurrence(), generateNextRecurrenceOccurrence(), updateTask(reminders)'},
  /** Submit completion proof: task-completion-engine.service.ts submitCompletionProof() (checklist.submit_proof / task.complete / task.update + project edit). */
  'tasks.proof.submit': {scope: 'workspace', all: [], any: ['checklist.submit_proof', 'task.complete', 'task.update'], module: 'tasks', source: 'task-completion-engine.service.ts submitCompletionProof()'},
  /** Review proof and location exceptions: task-completion-engine.service.ts reviewCompletionProof(), reviewLocationException() (task.approve). */
  'tasks.approve': {scope: 'workspace', all: ['task.approve'], module: 'tasks', source: 'task-completion-engine.service.ts reviewCompletionProof(), reviewLocationException()'},
  /** Verify location / request an exception: verifyTaskLocation(), requestLocationException() (task.read). */
  'tasks.location': {scope: 'workspace', all: ['task.read'], module: 'tasks', source: 'task-completion-engine.service.ts verifyTaskLocation(), requestLocationException()'},
  /** Request approval from the task: approvals.service.ts createApprovalRequest() (approval.submit). */
  'tasks.requestApproval': {scope: 'workspace', all: ['approval.submit'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approvals.service.ts createApprovalRequest()'},
  /** Templates: list/resolve (task.read), create (task.create), edit (task.update), delete (task.delete). Personal templates: owner only (server). */
  'templates.read': {scope: 'workspace', all: ['task.read'], module: 'tasks', excludeForGuest: true, source: 'task-unified.service.ts listTaskTemplates(), resolveTemplateForAddTask()'},
  'templates.create': {scope: 'workspace', all: ['task.create'], module: 'tasks', excludeForGuest: true, source: 'task-unified.service.ts createTaskTemplate()'},
  'templates.update': {scope: 'workspace', all: ['task.update'], module: 'tasks', excludeForGuest: true, source: 'task-unified.service.ts updateTaskTemplate()'},
  'templates.delete': {scope: 'workspace', all: ['task.delete'], module: 'tasks', excludeForGuest: true, source: 'task-unified.service.ts deleteTaskTemplate()'},
  /** Review checklist proof: checklists.service.ts reviewChecklistItem() (any of these). */
  'checklist.review': {
    scope: 'workspace',
    all: [],
    any: ['checklist.review', 'checklist.manage', 'checklist.configure', 'task.approve'],
    source: 'checklists.service.ts reviewChecklistItem()',
  },
  /** Change mandatory / proof / approval settings of items: assertChecklistPermission('configure'). */
  'checklist.configure': {
    scope: 'workspace',
    all: [],
    any: ['checklist.configure', 'checklist.manage', 'task_settings.checklists.manage', 'approval.manage'],
    source: "checklists.service.ts assertChecklistPermission('configure')",
  },
  /** Workspace checklist review queue: checklists.service.ts listReviewQueue() (task.read) — offered with checklist.review. */
  'checklist.reviewQueue': {
    scope: 'workspace',
    all: ['task.read'],
    any: ['checklist.review', 'checklist.manage', 'checklist.configure', 'task.approve'],
    source: 'checklists.service.ts listReviewQueue()',
  },
  // ---------------------------------------------------------------- repo unit 12: projects
  // Workspace grants below are combined with the server's per-project answer
  // (`currentUserPermissions`, project-access.service.ts assertProjectAction) in projects/logic.ts canProject().
  'projects.read': {scope: 'workspace', all: ['project.read'], module: 'projects', source: 'projects.service.ts listProjects(), getProject()'},
  'projects.update': {scope: 'workspace', all: ['project.update'], module: 'projects', source: 'projects.service.ts updateProject(), updateManualProgress()'},
  'projects.archive': {scope: 'workspace', all: ['project.archive'], module: 'projects', excludeForGuest: true, source: 'projects.service.ts archiveProject()'},
  'projects.restore': {scope: 'workspace', all: ['project.restore'], module: 'projects', excludeForGuest: true, source: 'projects.service.ts restoreProject()'},
  'projects.delete': {scope: 'workspace', all: ['project.delete'], module: 'projects', excludeForGuest: true, source: 'projects.service.ts deleteProject()'},
  'projects.export': {scope: 'workspace', all: ['project.export'], module: 'projects', excludeForGuest: true, source: 'projects.service.ts exportProjectData()'},
  'projects.activity': {scope: 'workspace', all: ['activity.view'], module: 'projects', excludeForGuest: true, source: 'project-collaboration.service.ts listActivity()'},
  'projects.comment': {scope: 'workspace', all: ['project.read', 'comment.create'], module: 'projects', source: 'project-collaboration.service.ts addProjectComment()'},
  'projects.comment.moderate': {scope: 'workspace', all: ['project.update'], any: ['comment.delete'], module: 'projects', excludeForGuest: true, source: 'project-collaboration.service.ts deleteProjectComment(), togglePinProjectComment()'},
  'folders.read': {scope: 'workspace', all: ['folder.read'], module: 'projects', source: 'folders.service.ts listFolders(), getFolder()'},
  'folders.create': {scope: 'workspace', all: ['folder.create'], module: 'projects', excludeForGuest: true, source: 'folders.service.ts createFolder()'},
  'folders.update': {scope: 'workspace', all: ['folder.update'], module: 'projects', excludeForGuest: true, source: 'folders.service.ts updateFolder(), moveFolder()'},
  'folders.delete': {scope: 'workspace', all: ['folder.delete'], module: 'projects', excludeForGuest: true, source: 'folders.service.ts deleteFolder()'},
  'taskLists.update': {scope: 'workspace', all: ['task_list.update'], anyModule: ['tasks', 'projects'], source: 'task-lists.service.ts updateTaskList(), moveTaskList(), reorderTaskList()'},
  'taskLists.delete': {scope: 'workspace', all: ['task_list.delete'], anyModule: ['tasks', 'projects'], source: 'task-lists.service.ts deleteTaskList()'},
  'time.read': {scope: 'workspace', all: ['time_tracking.read'], anyModule: ['tasks', 'projects'], source: 'time-tracking.service.ts listTaskTimeEntries()'},
  /** Start/stop own timer, manual entry, edit own entry. */
  'time.track': {scope: 'workspace', all: ['time_tracking.create'], anyModule: ['tasks', 'projects'], source: 'time-tracking.service.ts startTimer(), stopTimer(), createManualEntry(), updateTimeEntry(own)'},
  /** Edit or delete another person's entry. */
  'time.manageOthers': {scope: 'workspace', all: ['time_tracking.manage'], anyModule: ['tasks', 'projects'], excludeForGuest: true, source: 'time-tracking.service.ts updateTimeEntry(other), deleteTimeEntry(other)'},

  // ---------------------------------------------------------------- Part 8: Approvals
  'approvals.read': {scope: 'workspace', all: ['approval.read'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-query.service.ts list(), summary(), assertVisible()'},
  'approvals.submit': {scope: 'workspace', all: ['approval.submit'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-engine.service.ts submit()'},
  'approvals.decide': {scope: 'workspace', all: ['approval.decide'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-engine.service.ts decide()'},
  'approvals.delegate': {scope: 'workspace', all: ['approval.delegate'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-engine.service.ts handOver(DELEGATE)'},
  'approvals.reassign': {scope: 'workspace', all: ['approval.reassign'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-engine.service.ts handOver(REASSIGN)'},
  'approvals.escalate': {scope: 'workspace', all: ['approval.escalate'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-engine.service.ts escalateNow()'},
  'approvals.override': {scope: 'workspace', all: ['approval.override'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-engine.service.ts override()'},
  'approvals.cancel': {scope: 'workspace', all: ['approval.cancel'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-engine.service.ts cancel()'},
  'approvals.bulk': {scope: 'workspace', all: ['approval.bulk'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approvals.service.ts bulkAction()'},
  'approvals.manage': {scope: 'workspace', all: ['approval.manage'], module: 'approvals', notInPersonal: true, excludeForGuest: true, source: 'approval-actions.service.ts retryActions(), settings'},


  // ---------------------------------------------------------------- Part 8: Ideas
  /** Master Prompt 05 scanner: GET inventory/scan/resolve asserts inventory.read (+ inventory module). */
  'inventory.scan': {scope: 'workspace', all: ['inventory.read'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'scan-resolver.service.ts resolve()'},
  /** My materials and offline material commands: material-requests.service.ts readScope()/create()/acknowledge()/consume(). */
  'inventory.materials': {scope: 'workspace', all: [], any: ['inventory.materials.request', 'inventory.materials.use'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'material-requests.service.ts; sync-gateway.service.ts'},
  'ideas.read': {scope: 'workspace', all: ['idea.read'], module: 'ideas', excludeForGuest: true, source: 'idea-core.service.ts actor()'},
  'ideas.create': {scope: 'workspace', all: ['idea.create'], module: 'ideas', excludeForGuest: true, source: 'ideas.service.ts create(), idea-ai.service.ts structure()'},
  'ideas.manage': {scope: 'workspace', all: ['idea.manage'], module: 'ideas', excludeForGuest: true, source: 'idea-core.service.ts ideaCapabilities()'},
  'ideas.collaborate': {scope: 'workspace', all: ['idea.collaborate'], module: 'ideas', excludeForGuest: true, source: 'idea-collaboration.service.ts vote(), addComment()'},
  'ideas.review': {scope: 'workspace', all: ['idea.review'], module: 'ideas', excludeForGuest: true, source: 'idea-review.service.ts decide()'},
  'ideas.promote': {scope: 'workspace', all: ['idea.promote', 'task.create'], module: 'ideas', excludeForGuest: true, source: 'idea-rules.ts ideaCapabilities().promote'},

  // ---------------------------------------------------------------- Part 8: AI
  'ai.use': {scope: 'workspace', all: ['ai.use'], module: 'ai', excludeForGuest: true, source: 'ai-engine.service.ts assertAccess()'},
  'ai.read': {scope: 'workspace', all: ['ai.read'], module: 'ai', excludeForGuest: true, source: 'ai-admin.service.ts workspaceUsage(), workspaceRequests()'},
  'ai.tasks': {scope: 'workspace', all: ['ai.use', 'task.create'], module: 'ai', excludeForGuest: true, source: 'ai-task-creator.service.ts catalog() + engine'},
  'ai.ideas': {scope: 'workspace', all: ['ai.use', 'idea.read'], module: 'ai', excludeForGuest: true, source: 'idea-ai.service.ts context() + engine'},

  // ---------------------------------------------------------------- Part 9: Dashboard & analytics
  /** dashboard-summary and action center assert workspace.read (productivity-views getDashboardSummary()). */
  'dashboard.read': {scope: 'workspace', all: ['workspace.read'], source: 'productivity-views getDashboardSummary()'},
  /** Custom dashboards & widget layouts assert dashboard.view or dashboard.manage and exclude guests/clients. */
  'dashboard.custom': {
    scope: 'workspace',
    all: [],
    any: ['dashboard.view', 'dashboard.manage'],
    excludeForGuest: true,
    excludeForClient: true,
    source: 'dashboards.service.ts assertCanReadDashboards()',
  },
  /** Manage & customize shared workspace dashboards: dashboards.service.ts DASHBOARD_MANAGE. */
  'dashboard.manage': {
    scope: 'workspace',
    all: ['dashboard.manage'],
    excludeForGuest: true,
    excludeForClient: true,
    source: 'dashboards.service.ts DASHBOARD_MANAGE',
  },
  /** Project / department / organization analytics assert analytics.read (analytics.service.ts). Personal analytics needs only a session. */
  'analytics.read': {scope: 'workspace', all: ['analytics.read'], excludeForGuest: true, excludeForClient: true, source: 'analytics.service.ts getProjectAnalytics(), getOperationalInsights()'},
  /**
   * Personal task figures on Home (GET /me/analytics, analytics.service.ts personal analytics: session only).
   * Guests and external clients have no personal task workload in the workspace, so Home does not ask (DEC-336).
   */
  'analytics.personal': {scope: 'workspace', all: [], excludeForGuest: true, excludeForClient: true, source: 'analytics.service.ts getPersonalAnalytics() (GET /me/analytics)'},
  /** Department analytics also asserts department.view (permission key departments.view). */
  'analytics.departments': {scope: 'workspace', all: ['analytics.read', 'departments.view'], module: 'departments', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'analytics.service.ts getDepartmentAnalytics()'},

  // ---------------------------------------------------------------- Part 9: Workload
  /**
   * workload.service.ts asserts workload.read (workloadLimit(), getWorkspaceWorkload()). The server nav
   * item `workload` (navigation-registry.constant.ts) uses the same key since DEC-336; `workload.view`
   * is granted alongside it (team-access.constant.ts) but no endpoint asserts it.
   */
  'workload.read': {scope: 'workspace', all: ['workload.read'], module: 'tasks', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'workload.service.ts getWorkspaceWorkload()'},

  // ---------------------------------------------------------------- More hub: workspace administration (DEC-336)
  /** billing-rights.ts billingRights(): view = billing.view, manage = billing.manage; workspaces.service.ts getBilling() asserts billing.view. */
  'billing.read': {
    scope: 'workspace',
    all: [],
    any: ['billing.view', 'billing.manage'],
    excludeForGuest: true,
    allowInPersonal: true,
    source: 'saas/core/billing-rights.ts billingRights(); workspaces.service.ts (BILLING_VIEW)',
  },
  /**
   * Notification Command Center (DEC-351): server nav item `alerts-wallet` (navigation-registry.constant.ts).
   * notification-command-center.service.ts overview() returns only the sections each of these grants.
   */
  'notifications.commandCenter': {
    scope: 'workspace',
    all: [],
    any: ['notifications.manage', 'notifications.logs.view', 'billing.view', 'integrations.read'],
    notInPersonal: true,
    excludeForGuest: true,
    source: "navigation-registry.constant.ts 'alerts-wallet'; notification-command-center.service.ts overview()",
  },
  /** Integrations hub (Mobile Part 15): connections.service.ts catalog()/listForWorkspace() need membership only; workspace rows need integrations.read. */
  'integrations.hub': {scope: 'workspace', all: ['workspace.read'], excludeForGuest: true, excludeForClient: true, source: 'connections.service.ts catalog(), listForWorkspace()'},
  'integrations.read': {scope: 'workspace', all: ['integrations.read'], excludeForGuest: true, source: 'connections.service.ts load(read), activity(), usage()'},
  'integrations.manage': {scope: 'workspace', all: ['integrations.manage'], excludeForGuest: true, source: 'connections.service.ts load(manage); mcp-connections.service.ts decide()'},
  /** Inventory stock (Mobile Part 16): inventory-stock.controller.ts @RequirePermissions + @RequireModule('inventory'). */
  'inventory.stock': {scope: 'workspace', all: ['inventory.stock.read'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'inventory-stock.controller.ts overview(), listStock(), itemStock()'},
  'inventory.ledger': {scope: 'workspace', all: ['inventory.ledger.read'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'inventory-stock.controller.ts movements()'},
  'inventory.receive': {scope: 'workspace', all: ['inventory.stock.receive'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'inventory-stock.controller.ts receipt()'},
  'inventory.issue': {scope: 'workspace', all: ['inventory.stock.issue'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'inventory-stock.controller.ts issue()'},
  'inventory.adjust': {scope: 'workspace', all: ['inventory.stock.adjust'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'inventory-stock.controller.ts adjustment()'},
  'inventory.transfersReceive': {scope: 'workspace', all: ['inventory.transfers.receive'], module: 'inventory', notInPersonal: true, excludeForGuest: true, excludeForClient: true, source: 'inventory-stock.controller.ts receiveTransfer()'},
  /** Delivery center + analytics (Mobile Part 14): workspace-notifications.controller.ts listDeliveries(), analytics(), deliveryDetail(). */
  'notifications.logs': {scope: 'workspace', all: ['notifications.logs.view'], notInPersonal: true, excludeForGuest: true, source: 'workspace-notifications.controller.ts listDeliveries(); notification-command-center.service.ts analytics()'},
  /** Retry a failed delivery / decide an unknown outcome: retryDelivery(), resolveUnknown() assert notifications.retry. */
  'notifications.retry': {scope: 'workspace', all: ['notifications.retry'], notInPersonal: true, excludeForGuest: true, source: 'workspace-notifications.controller.ts retryDelivery(), resolveUnknown()'},
  /** Server nav item `settings` (navigation-registry.constant.ts): requiredAnyPermissions settings.update | workspace.update. */
  'settings.workspace': {
    scope: 'workspace',
    all: [],
    any: ['settings.update', 'workspace.update'],
    excludeForGuest: true,
    source: "navigation-registry.constant.ts 'settings' (settings.update | workspace.update)",
  },
  /** Server nav item `task-settings`: module tasks + settings.update | workspace.update. Editing is web-only. */
  'settings.tasks': {
    scope: 'workspace',
    all: [],
    any: ['settings.update', 'workspace.update'],
    module: 'tasks',
    excludeForGuest: true,
    source: "navigation-registry.constant.ts 'task-settings' (settings.update | workspace.update)",
  },
  /** clients.service.ts listClients(), getClient() assert clients.read (PermissionKey.CLIENT_READ). No mobile screen (web-only). */
  'clients.read': {
    scope: 'workspace',
    all: ['clients.read'],
    module: 'clients',
    notInPersonal: true,
    excludeForGuest: true,
    source: 'clients.service.ts listClients() (CLIENT_READ)',
  },
  /** audit.service.ts asserts audit.read (PermissionKey.AUDIT_READ) for workspace audit logs. No mobile screen (web-only). */
  'audit.read': {
    scope: 'workspace',
    all: ['audit.read'],
    notInPersonal: true,
    excludeForGuest: true,
    source: 'audit.service.ts (AUDIT_READ); task-settings.service.ts audit logs',
  },
  /**
   * Server nav item `calendar`: module calendar, guests excluded, no permission of its own. The web
   * calendar reads tasks (tasks.service.ts queryTasks(), task.read); `calendar.view` is not asserted anywhere.
   */
  'calendar.read': {
    scope: 'workspace',
    all: ['task.read'],
    module: 'calendar',
    excludeForGuest: true,
    source: "navigation-registry.constant.ts 'calendar'; tasks.service.ts queryTasks() (task.read)",
  },

  // ---------------------------------------------------------------- Part 9: Attendance & leave
  'attendance.view': {scope: 'workspace', all: ['attendance.view'], module: 'attendance', notInPersonal: true, excludeForGuest: true, navGroup: 'attendance', source: 'attendance.service.ts listAttendance()'},
  'attendance.checkIn': {scope: 'workspace', all: ['attendance.create'], module: 'attendance', notInPersonal: true, excludeForGuest: true, navGroup: 'attendance', source: 'attendance.service.ts checkIn(), checkOut()'},
  /** Team view: rows are limited server-side (getVisibleUserIdsForScope); offered to people who may approve, edit or manage attendance. */
  'attendance.team': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.approve', 'attendance.manage', 'attendance.edit'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance.service.ts listAttendance() scoped by getEffectiveScope()',
  },
  'attendance.edit': {
    scope: 'workspace',
    all: ['attendance.view', 'attendance.edit'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance-operations.service.ts resolveMissingPunch()',
  },
  'attendance.ops': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.approve', 'attendance.edit', 'attendance.manage'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance-operations.service.ts getOperationsOverview(), decideUnifiedApproval()',
  },
  'attendance.field': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.approve', 'attendance.edit', 'attendance.manage', 'location_intel.live_view', 'location_intel.places_manage'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'field-workforce.service.ts getAvailabilityBoard(), listAuthorizations()',
  },
  'attendance.approve': {
    scope: 'workspace',
    all: ['attendance.view', 'attendance.approve'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance-verification.service.ts decideVerificationReview(), attendance.service.ts approveAttendance()',
  },
  'attendance.devices': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.devices.manage', 'attendance.manage'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance-verification.service.ts decideDeviceTrust()',
  },
  'attendance.settings': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.settings.manage', 'attendance.manage'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance.service.ts updateAttendanceSettings()',
  },
  'attendance.manage': {
    scope: 'workspace',
    all: ['attendance.view', 'attendance.manage'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance-capabilities.helper.ts ATTENDANCE_CAPABILITY_PERMISSIONS',
  },
  'attendance.reviews': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.approve', 'attendance.manage'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    navGroup: 'attendance',
    source: 'attendance-verification.service.ts listVerificationReviews()',
  },
  // ---------------------------------------------------------------- Location Intelligence
  /** Own tracking status/history: any member; the module's own on/off gate is checked by the server (location-access.service.ts). */
  'locationIntel.self': {
    scope: 'workspace',
    all: [],
    any: [
      'location_intel.tracked',
      'location_intel.live_view',
      'location_intel.history_view',
      'location_intel.reports_view',
      'location_intel.exceptions_review',
      'location_intel.settings_manage',
      'location_intel.places_manage',
    ],
    notInPersonal: true,
    excludeForGuest: true,
    source: 'location-insights.service.ts me()',
  },
  /** Team live status, scoped server-side to the viewer's reporting/department scope. */
  'locationIntel.live': {scope: 'workspace', all: ['location_intel.live_view'], notInPersonal: true, excludeForGuest: true, source: 'location-insights.service.ts live()'},
  /** Approval reports (Mobile Part 11): approval-reports.service.ts report() needs approval_report.view; rows are limited to visible approvals. */
  'approvals.reports': {scope: 'workspace', all: ['approval_report.view'], notInPersonal: true, excludeForGuest: true, source: 'approval-reports.service.ts report()'},
  /** Quick Rules (Mobile Part 12): automation-rules.service.ts list()/usage() need automation.read. */
  'automations.read': {scope: 'workspace', all: ['automation.read'], notInPersonal: true, excludeForGuest: true, source: 'automation-rules.service.ts list(), usage()'},
  'automations.history': {scope: 'workspace', all: ['automation.history'], notInPersonal: true, excludeForGuest: true, source: 'automation-rules.service.ts runs(), run()'},
  'automations.activate': {scope: 'workspace', all: ['automation.activate'], notInPersonal: true, excludeForGuest: true, source: 'automation-rules.service.ts activate(), pause()'},
  'locationIntel.history': {scope: 'workspace', all: ['location_intel.history_view'], notInPersonal: true, excludeForGuest: true, source: 'location-insights.service.ts history() (scope-checked, audited)'},
  'leave.view': {scope: 'workspace', all: ['leave.view'], module: 'leave', notInPersonal: true, excludeForGuest: true, navGroup: 'attendance', source: 'leave.service.ts listLeaveRequests()'},
  'leave.create': {scope: 'workspace', all: ['leave.create'], module: 'leave', notInPersonal: true, excludeForGuest: true, navGroup: 'attendance', source: 'leave.service.ts createLeaveRequest()'},
  'leave.approve': {scope: 'workspace', all: ['leave.view', 'leave.approve'], module: 'leave', notInPersonal: true, excludeForGuest: true, navGroup: 'attendance', source: 'leave.service.ts approveLeaveRequest()'},
  'leave.reject': {scope: 'workspace', all: ['leave.view', 'leave.reject'], module: 'leave', notInPersonal: true, excludeForGuest: true, navGroup: 'attendance', source: 'leave.service.ts rejectLeaveRequest()'},
  'leave.decide': {scope: 'workspace', all: ['leave.view'], any: ['leave.approve', 'leave.reject'], module: 'leave', notInPersonal: true, excludeForGuest: true, navGroup: 'attendance', source: 'leave.service.ts approveLeaveRequest(), rejectLeaveRequest()'},

  // ---------------------------------------------------------------- Part 9: Report Center
  /** report-scope.service.ts actor(): any of these opens the Report Center (else 403 REPORT_ACCESS_DENIED). */
  'reports.access': {
    scope: 'workspace',
    all: [],
    any: ['reports.view', 'reports.view_own', 'reports.create'],
    module: 'reports',
    excludeForGuest: true,
    source: 'report-scope.service.ts actor()',
  },
  'reports.create': {scope: 'workspace', all: ['reports.create'], module: 'reports', excludeForGuest: true, source: 'generated-reports.service.ts create()'},

  // ---------------------------------------------------------------- Part 5 (repo unit 16): people administration
  // memberId (workspace membership) and userId (account) are separate ids; each binding names which one it takes.
  'people.add': {scope: 'workspace', all: ['invitation.create'], notInPersonal: true, excludeForGuest: true, source: 'account-provisioning.service.ts presets(), checkIdentity(), createAccount()'},
  'people.import': {scope: 'workspace', all: ['invitation.import'], notInPersonal: true, excludeForGuest: true, source: 'invitations.service.ts importCsvInvitations()'},
  'people.edit': {scope: 'workspace', all: ['employees.view', 'workspace.members.read', 'workspace.members.edit'], module: 'employees', notInPersonal: true, excludeForGuest: true, source: 'people-directory.service.ts setProjects(), updateAccess(), requestPasswordReset(); workspaces.service.ts updateMemberProfile()'},
  'people.departments': {scope: 'workspace', all: ['employees.view', 'workspace.members.read'], any: ['workspace.members.edit', 'departments.manage_members'], module: 'employees', notInPersonal: true, excludeForGuest: true, source: 'people-directory.service.ts setDepartments()'},
  'people.role': {scope: 'workspace', all: ['workspace.members.manage_roles'], notInPersonal: true, excludeForGuest: true, source: 'workspaces.service.ts updateMemberRole()'},
  'people.suspend': {scope: 'workspace', all: ['workspace.members.suspend'], notInPersonal: true, excludeForGuest: true, source: 'workspaces.service.ts suspendMember(), reactivateMember()'},
  'people.deactivate': {scope: 'workspace', all: ['workspace.members.deactivate'], notInPersonal: true, excludeForGuest: true, source: 'workspaces.service.ts deactivateMember()'},
  'people.remove': {scope: 'workspace', all: ['workspace.members.remove'], notInPersonal: true, excludeForGuest: true, source: 'workspaces.service.ts removeMember()'},
  'people.impact': {scope: 'workspace', all: ['employees.view'], module: 'employees', notInPersonal: true, excludeForGuest: true, source: 'workspaces.service.ts getMemberOffboardingImpact()'},
  'people.moduleAccess': {scope: 'workspace', all: ['permissions.manage'], notInPersonal: true, excludeForGuest: true, source: 'workspaces.service.ts updateMemberModuleAccess()'},
  'people.resendActivation': {scope: 'workspace', all: ['invitation.resend'], notInPersonal: true, excludeForGuest: true, source: 'account-provisioning.service.ts resendActivation()'},
  'people.editPending': {scope: 'workspace', all: ['invitation.edit'], notInPersonal: true, excludeForGuest: true, source: 'account-provisioning.service.ts updatePendingContact()'},
  'invitations.edit': {scope: 'workspace', all: ['invitation.edit'], notInPersonal: true, excludeForGuest: true, source: 'invitations.service.ts updateInvitation()'},
  'invitations.extend': {scope: 'workspace', all: ['invitation.resend'], notInPersonal: true, excludeForGuest: true, source: 'invitations.service.ts extendInvitation()'},
  'invitations.organization': {scope: 'organization', all: ['invitation.read'], excludeForGuest: true, source: 'invitations.service.ts listInvitationsForScope({organizationId})'},
  /** Organization hub (Mobile Part 6): profile and counts. organizations.service.ts getOrganization() asserts organization.read. */
  'organization.read': {scope: 'organization', all: ['organization.read'], excludeForGuest: true, source: 'organizations.service.ts getOrganization(), getOrganizationWorkspaces()'},
  /** Organization member list (no phone numbers shown on mobile). */
  'organization.members': {scope: 'organization', all: ['organization.members.read'], excludeForGuest: true, source: 'organizations.service.ts getOrganizationMembers()'},
  'organization.membersSuspend': {scope: 'organization', all: ['organization.members.suspend'], excludeForGuest: true, source: 'organizations.service.ts suspendMember(), reactivateMember()'},
  'organization.membersRemove': {scope: 'organization', all: ['organization.members.remove'], excludeForGuest: true, source: 'organizations.service.ts removeMember()'},
  'hierarchy.read': {scope: 'workspace', all: ['departments.view'], module: 'departments', notInPersonal: true, excludeForGuest: true, source: 'hierarchy.service.ts chart()'},
  'hierarchy.person': {scope: 'workspace', all: ['employees.view', 'workspace.read'], module: 'employees', notInPersonal: true, excludeForGuest: true, source: 'hierarchy.service.ts getPerson()'},
  'hierarchy.manage': {scope: 'workspace', all: ['org_hierarchy.manage'], notInPersonal: true, excludeForGuest: true, source: 'hierarchy.service.ts savePerson(), saveDepartment()'},
  'departments.archive': {scope: 'workspace', all: ['departments.archive'], module: 'departments', notInPersonal: true, excludeForGuest: true, source: 'departments.service.ts archiveDepartment(), restoreDepartment()'},
  'departments.members': {scope: 'workspace', all: ['departments.manage_members'], module: 'departments', notInPersonal: true, excludeForGuest: true, source: 'departments.service.ts removeMember(), updateMemberRole()'},
  'departments.managers': {scope: 'workspace', all: ['departments.manage_managers'], module: 'departments', notInPersonal: true, excludeForGuest: true, source: 'departments.service.ts assignManager()'},
  'departments.reports': {scope: 'workspace', all: ['departments.view_reports'], module: 'departments', notInPersonal: true, excludeForGuest: true, source: 'departments.service.ts getDepartmentReports()'},
  'teams.update': {scope: 'organization', all: ['team.update'], excludeForGuest: true, source: 'teams.service.ts updateTeam()'},
  'teams.archive': {scope: 'organization', all: ['team.archive', 'team.restore'], excludeForGuest: true, source: 'teams.service.ts archiveTeam(), restoreTeam()'},
  'teams.members': {scope: 'organization', all: ['team.members.manage'], excludeForGuest: true, source: 'teams.service.ts addTeamMember(), removeTeamMember(), updateTeamMemberRole()'},

  // ---------------------------------------------------------------- Part 4 (repo units 13–14)
  // Notifications, announcements, My Work and the workspace list are the signed-in account's own data (no grant).
  'search.read': {scope: 'workspace', all: ['workspace.read'], excludeForClient: true, source: 'productivity-views.service.ts searchWorkspace()'},
  'views.read': {scope: 'workspace', all: ['workspace.read'], source: 'productivity-views.service.ts listSavedViews(), getViewTasks()'},
  'views.manage': {scope: 'workspace', all: ['workspace.read', 'view.manage'], excludeForGuest: true, source: 'productivity-views.service.ts createSavedView(), updateSavedView(), deleteSavedView(), reorderSavedViews()'},
  'activity.feed': {scope: 'workspace', all: ['activity.view'], module: 'activity', excludeForGuest: true, source: 'activity-feed.service.ts getWorkspaceActivity(), getCategoryCounts()'},
  'activity.export': {scope: 'workspace', all: ['activity.view', 'audit.export'], module: 'activity', excludeForGuest: true, source: 'activity-feed.service.ts exportActivity()'},

  // ---------------------------------------------------------------- HRMS module (organizational workspaces only)
  'hrms.view': {scope: 'workspace', all: ['hrms.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-settings.service.ts getDashboard()'},
  'hrms.directory': {scope: 'workspace', all: ['hrms.directory.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-employees.service.ts listDirectory(), getProfile()'},
  'hrms.org': {scope: 'workspace', all: ['hrms.org.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-org.service.ts getOrgChart(), getStructureOverview()'},
  'hrms.documents': {scope: 'workspace', all: ['hrms.documents.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-documents.service.ts listDocuments(), acknowledgeDocument()'},
  'hrms.confidential': {scope: 'workspace', all: ['hrms.confidential.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-employees.service.ts getProfile(revealConfidential)'},
  'hrms.settings': {scope: 'workspace', all: ['hrms.settings.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-settings.service.ts updateSettings()'},
  'hrms.leave': {scope: 'workspace', all: [], any: ['hrms.leave.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-leave.service.ts getLeaveDashboard()'},
  'hrms.leaveApply': {scope: 'workspace', all: [], any: ['hrms.leave.apply'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-leave.service.ts applyLeave()'},
  'hrms.leaveApprove': {scope: 'workspace', all: [], any: ['hrms.leave.approve', 'leave.approve'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-leave.service.ts decideLeave()'},
  'hrms.shifts': {scope: 'workspace', all: [], any: ['hrms.shifts.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-shifts-holidays.service.ts getWeeklyRoster()'},
  'hrms.shiftsManage': {scope: 'workspace', all: [], any: ['hrms.shifts.manage', 'attendance.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-scheduling.service.ts publishRoster(), createOpenShift(), assignOpenShift()'},
  'hrms.workforceRequest': {scope: 'workspace', all: [], any: ['hrms.workforce.request'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-shifts-holidays.service.ts createWorkforceRequest()'},
  'hrms.workforceApprove': {scope: 'workspace', all: [], any: ['hrms.workforce.approve', 'attendance.approve'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-shifts-holidays.service.ts decideWorkforceRequest()'},
  'hrms.policies': {scope: 'workspace', all: [], any: ['hrms.policies.view', 'hrms.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-policies.service.ts listPolicies()'},
  'hrms.payroll': {scope: 'workspace', all: ['hrms.payroll.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-payroll-runs.service.ts getDashboard()'},
  'hrms.payslipsSelf': {scope: 'workspace', all: [], any: ['hrms.payslips.self', 'hrms.payroll.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-payroll-runs.service.ts listPayslips()'},
  'hrms.expensesApply': {scope: 'workspace', all: ['hrms.expenses.apply'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-expenses-benefits.service.ts createExpenseClaim()'},
  'hrms.expensesApprove': {scope: 'workspace', all: ['hrms.expenses.approve'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-expenses-benefits.service.ts decideExpenseClaim()'},
  'hrms.recruitment': {scope: 'workspace', all: [], any: ['hrms.recruitment.view', 'hrms.recruitment.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-recruitment.service.ts getPipelineBoard()'},
  'hrms.onboarding': {scope: 'workspace', all: [], any: ['hrms.onboarding.view', 'hrms.onboarding.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-onboarding.service.ts listPlans()'},
  'hrms.performance': {scope: 'workspace', all: [], any: ['hrms.performance.view', 'hrms.performance.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-performance.service.ts listReviews()'},
  'hrms.learning': {scope: 'workspace', all: [], any: ['hrms.learning.view', 'hrms.learning.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-learning.service.ts listProgramsAndEnrollments()'},
  'hrms.assets': {scope: 'workspace', all: [], any: ['hrms.assets.view', 'hrms.assets.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-assets-helpdesk.service.ts listAssets()'},
  'hrms.helpdesk': {scope: 'workspace', all: [], any: ['hrms.helpdesk.submit', 'hrms.helpdesk.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-assets-helpdesk.service.ts listTickets()'},
  'hrms.grievancesSubmit': {scope: 'workspace', all: [], any: ['hrms.grievances.submit', 'hrms.grievances.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-assets-helpdesk.service.ts createGrievance()'},
  'hrms.grievancesManage': {scope: 'workspace', all: ['hrms.grievances.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-assets-helpdesk.service.ts updateOrEscalateGrievance()'},
  'hrms.offboarding': {scope: 'workspace', all: [], any: ['hrms.offboarding.view', 'hrms.offboarding.manage'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-offboarding.service.ts listCases()'},
  'hrms.selfService': {scope: 'workspace', all: ['hrms.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-self-service.service.ts getEmployeePortalSummary()'},
  'hrms.managerHub': {scope: 'workspace', all: [], any: ['hrms.leave.approve', 'hrms.workforce.approve', 'hrms.expenses.approve'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-self-service.service.ts getManagerHubSummary()'},
  'hrms.analytics': {scope: 'workspace', all: ['hrms.analytics.view'], module: 'hrms', notInPersonal: true, excludeForGuest: true, navGroup: 'hrms', source: 'hrms-analytics.service.ts getAnalyticsDashboard()'},

  // ---- My Workplace (Employee Self-Service — strictly decoupled from hrms.view / memberModuleAccess.hrms)
  'workplace.home': {
    scope: 'workspace',
    all: [],
    any: [
      'workplace.profile.view',
      'workplace.profile.edit',
      'attendance.view',
      'attendance.create',
      'workplace.shifts.view',
      'hrms.shifts.view',
      'hrms.leave.view',
      'hrms.leave.apply',
      'leave.view',
      'leave.create',
      'workplace.holidays.view',
      'hrms.payslips.self',
      'hrms.payroll.view',
      'hrms.expenses.apply',
      'workplace.assets.view',
      'hrms.assets.view',
      'workplace.documents.view',
      'hrms.documents.view',
      'hrms.policies.view',
      'hrms.helpdesk.submit',
      'hrms.helpdesk.manage',
      'hrms.grievances.submit',
      'workplace.onboarding.view',
      'hrms.onboarding.view',
      'workplace.learning.view',
      'hrms.learning.view',
      'approval.read',
      'approval.submit',
      'hrms.workforce.request',
      'reports.view_own',
      'reports.view',
    ],
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    source: 'my-workplace.controller.ts getSummary()',
  },
  'workplace.profile': {
    scope: 'workspace',
    all: [],
    any: ['workplace.profile.view', 'workplace.profile.edit', 'hrms.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'profile',
    source: 'my-workplace.controller.ts getProfile()',
  },
  'workplace.profileEdit': {
    scope: 'workspace',
    all: ['workplace.profile.edit'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'profile',
    source: 'my-workplace.controller.ts updateSelfProfile()',
  },
  'workplace.attendance': {
    scope: 'workspace',
    all: [],
    any: ['attendance.view', 'attendance.create'],
    module: 'attendance',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'attendance',
    source: 'my-workplace.controller.ts getAttendance()',
  },
  'workplace.shifts': {
    scope: 'workspace',
    all: [],
    any: ['workplace.shifts.view', 'hrms.shifts.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'shifts',
    source: 'my-workplace.controller.ts getShifts()',
  },
  'workplace.leave': {
    scope: 'workspace',
    all: [],
    any: ['hrms.leave.view', 'hrms.leave.apply', 'leave.view', 'leave.create'],
    anyModule: ['hrms', 'leave'],
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'leave',
    source: 'my-workplace.controller.ts getLeave()',
  },
  'workplace.holidays': {
    scope: 'workspace',
    all: [],
    any: ['workplace.holidays.view', 'workplace.shifts.view', 'hrms.shifts.view', 'hrms.leave.view', 'leave.view'],
    anyModule: ['hrms', 'leave', 'attendance'],
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'holidays',
    source: 'my-workplace.controller.ts getHolidays()',
  },
  'workplace.payslips': {
    scope: 'workspace',
    all: [],
    any: ['hrms.payslips.self', 'hrms.payroll.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'payslips',
    source: 'my-workplace.controller.ts getPayslips()',
  },
  'workplace.expenses': {
    scope: 'workspace',
    all: [],
    any: ['hrms.expenses.apply'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'expenses',
    source: 'my-workplace.controller.ts getExpenses()',
  },
  'workplace.assets': {
    scope: 'workspace',
    all: [],
    any: ['workplace.assets.view', 'hrms.assets.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'assets',
    source: 'my-workplace.controller.ts getAssets()',
  },
  'workplace.documents': {
    scope: 'workspace',
    all: [],
    any: ['workplace.documents.view', 'hrms.documents.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'documents',
    source: 'my-workplace.controller.ts getDocuments()',
  },
  'workplace.policies': {
    scope: 'workspace',
    all: [],
    any: ['hrms.policies.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'policies',
    source: 'my-workplace.controller.ts getPolicies()',
  },
  'workplace.helpdesk': {
    scope: 'workspace',
    all: [],
    any: ['hrms.helpdesk.submit', 'hrms.helpdesk.manage'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'helpdesk',
    source: 'my-workplace.controller.ts getHelpdesk()',
  },
  'workplace.grievances': {
    scope: 'workspace',
    all: [],
    any: ['hrms.grievances.submit'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'grievances',
    source: 'my-workplace.controller.ts getGrievances()',
  },
  'workplace.onboarding': {
    scope: 'workspace',
    all: [],
    any: ['workplace.onboarding.view', 'hrms.onboarding.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'onboarding',
    source: 'my-workplace.controller.ts getOnboarding()',
  },
  'workplace.training': {
    scope: 'workspace',
    all: [],
    any: ['workplace.learning.view', 'hrms.learning.view'],
    module: 'hrms',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'training',
    source: 'my-workplace.controller.ts getTraining()',
  },
  'workplace.requests': {
    scope: 'workspace',
    all: [],
    any: [
      'approval.read',
      'approval.submit',
      'hrms.workforce.request',
      'hrms.leave.view',
      'hrms.leave.apply',
      'leave.view',
      'leave.create',
      'attendance.create',
      'attendance.view',
      'hrms.expenses.apply',
      'hrms.helpdesk.submit',
      'workplace.profile.edit',
    ],
    anyModule: ['approvals', 'attendance', 'leave', 'hrms'],
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'requests',
    source: 'my-workplace.controller.ts getRequests()',
  },
  'workplace.reports': {
    scope: 'workspace',
    all: [],
    any: ['reports.view_own', 'reports.view'],
    module: 'reports',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    navGroup: 'workplace',
    workplaceFeature: 'reports',
    source: 'my-workplace.controller.ts getReports()',
  },
  /** Optional Universal Records module (Phase 1 master foundation). */
  'records.read': {
    scope: 'workspace',
    all: [],
    any: ['records.read', 'records.types.read'],
    module: 'records',
    excludeForGuest: true,
    excludeForClient: true,
    source: 'resources.controller.ts listRecords()',
  },
  'records.create': {
    scope: 'workspace',
    all: ['records.create'],
    module: 'records',
    excludeForGuest: true,
    excludeForClient: true,
    source: 'resources.controller.ts createRecord()',
  },
  /** Optional Inventory Master Data module (Phase 1 master foundation, requires records). */
  'inventory.read': {
    scope: 'workspace',
    all: ['inventory.read'],
    module: 'inventory',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    source: 'inventory.controller.ts listItems()',
  },
  'inventory.locations.read': {
    scope: 'workspace',
    all: ['inventory.locations.read'],
    module: 'inventory',
    notInPersonal: true,
    excludeForGuest: true,
    excludeForClient: true,
    source: 'inventory.controller.ts listLocations()',
  },
  'resources.settings': {
    scope: 'workspace',
    all: [],
    any: ['resources.settings.read', 'resources.settings.manage', 'settings.security'],
    excludeForGuest: true,
    excludeForClient: true,
    source: 'resources.controller.ts getModulesOverview()',
  },
} as const satisfies Record<string, Capability>;

const OPT_IN_MODULES = new Set<string>(['records', 'inventory']);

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
  const mType = (scope.memberType ?? '').toUpperCase();
  const isGuest = mType === 'GUEST' || mType === 'PROJECT_COLLABORATOR';
  const isClient = mType === 'CLIENT' || mType === 'EXTERNAL_CLIENT' || mType === 'CLIENT_EXTERNAL';
  if (cap.excludeForGuest === true && isGuest) {
    return 'denied';
  }
  if (isClient && cap.scope === 'workspace' && cap.excludeForClient === true) {
    return 'denied';
  }
  if (
    isClient &&
    ((cap.scope === 'workspace' &&
      (cap.navGroup === 'attendance' || cap.navGroup === 'hrms' || cap.navGroup === 'workplace')) ||
      id.startsWith('directory.') ||
      id.startsWith('people.') ||
      id.startsWith('hierarchy.') ||
      id.startsWith('teams.') ||
      id.startsWith('invitations.'))
  ) {
    return 'denied';
  }
  if (cap.scope === 'workspace') {
    if (cap.allowInPersonal === true && scope.isPersonal) {
      return scope.isOwner ? 'allowed' : 'denied';
    }
    if (cap.notInPersonal === true && scope.isPersonal) {
      return 'denied';
    }
    if (cap.navGroup === 'attendance' && scope.navigationAttendanceAvailable === false) {
      return 'denied';
    }
    if (cap.navGroup === 'hrms' && scope.navigationHrmsAvailable === false) {
      return 'denied';
    }
    // DEC-337 (mirrors the server): nothing in HRMS opens without hrms.view, so plain members never see it.
    if (cap.navGroup === 'hrms' && !scope.isOwner && !scope.grants.has('hrms.view')) {
      return 'denied';
    }
    if (cap.navGroup === 'workplace') {
      if (scope.navigationWorkplaceAvailable === false) {
        return 'denied';
      }
      if (scope.navigationWorkplaceFeatures != null) {
        if (cap.workplaceFeature != null) {
          return scope.navigationWorkplaceFeatures[cap.workplaceFeature] === true ? 'allowed' : 'denied';
        }
        if (id === 'workplace.home') {
          if (scope.navigationWorkplaceAvailable === true) {
            return 'allowed';
          }
          return Object.values(scope.navigationWorkplaceFeatures).some(Boolean) ? 'allowed' : 'denied';
        }
      }
      const workplaceGrants = scope.workplaceGrants ?? scope.grants;
      if (cap.module != null || cap.anyModule != null) {
        const requiredMods = cap.anyModule ?? (cap.module != null ? [cap.module] : []);
        if (scope.moduleAvailability != null) {
          const anyAvail = requiredMods.some(m => scope.moduleAvailability?.[m]?.available !== false);
          if (!anyAvail) {
            return 'denied';
          }
        }
        const enabledModules = scope.enabledModules;
        const memberModuleAccess = scope.memberModuleAccess;
        if (enabledModules != null) {
          // Self-service ignores memberModuleAccess.hrms so restricted HRMS sidebar does not hide authorized self-service.
          const eligibleMods = requiredMods.filter(
            m =>
              enabledModules.includes(m) &&
              (m === 'hrms' || scope.isOwner || memberModuleAccess == null || memberModuleAccess[m] !== false),
          );
          if (eligibleMods.length === 0) {
            return 'denied';
          }
        } else if (!scope.isOwner && memberModuleAccess != null) {
          const eligibleMods = requiredMods.filter(m => m === 'hrms' || memberModuleAccess[m] !== false);
          if (eligibleMods.length === 0) {
            return 'denied';
          }
        }
      }
      const anyOk = cap.any == null || cap.any.some(k => workplaceGrants.has(k));
      return anyOk && cap.all.every(k => workplaceGrants.has(k)) ? 'allowed' : 'denied';
    }
    if (cap.module != null || cap.anyModule != null) {
      const requiredMods = cap.anyModule ?? (cap.module != null ? [cap.module] : []);
      if (scope.moduleAvailability != null) {
        const anyAvail = requiredMods.some(m => scope.moduleAvailability?.[m]?.available !== false);
        if (!anyAvail) {
          return 'denied';
        }
      }
      const enabledModules = scope.enabledModules;
      const memberModuleAccess = scope.memberModuleAccess;
      if (enabledModules != null) {
        const eligibleMods = requiredMods.filter(
          m =>
            enabledModules.includes(m) &&
            (m !== 'inventory' || enabledModules.includes('records')) &&
            (scope.isOwner || memberModuleAccess == null || memberModuleAccess[m] !== false),
        );
        if (eligibleMods.length === 0) {
          return 'denied';
        }
      } else {
        if (requiredMods.some(m => OPT_IN_MODULES.has(m))) {
          return 'denied';
        }
        if (!scope.isOwner && memberModuleAccess != null) {
          if (!requiredMods.some(m => memberModuleAccess[m] !== false)) {
            return 'denied';
          }
        }
      }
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
