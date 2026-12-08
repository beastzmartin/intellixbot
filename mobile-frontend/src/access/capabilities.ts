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
  // ---------------------------------------------------------------- repo unit 10: editing & collaboration
  // The backend checks task.* keys for comments and attachments; the separate
  // comment.* / attachment.* keys exist in the catalog but are not asserted
  // anywhere (KNOWN_ISSUES MOB10-002), so they are not used here.
  /** Assignee add/remove and reparent-with-assignees: tasks.service.ts assignUsers(), removeAssignee() (task.assign). */
  'tasks.assign': {scope: 'workspace', all: ['task.assign'], source: 'tasks.service.ts assignUsers(), removeAssignee()'},
  /** POST /tasks/{id}/move: tasks.service.ts moveTask() (task.move + project access). */
  'tasks.move': {scope: 'workspace', all: ['task.move'], source: 'tasks.service.ts moveTask()'},
  /** POST /tasks/bulk-move-project: per task, bulkMoveTasksToProject() (task.update + create on target). */
  'tasks.bulkMove': {scope: 'workspace', all: ['task.update', 'task.create'], source: 'tasks.service.ts bulkMoveTasksToProject()'},
  /** POST /tasks/{id}/duplicate: tasks.service.ts duplicateTask() (task.create). */
  'tasks.duplicate': {scope: 'workspace', all: ['task.create'], source: 'tasks.service.ts duplicateTask()'},
  /** Reorder / reparent: tasks.service.ts reorderTask(), reparentTask() (task.update + project edit). */
  'tasks.structure': {scope: 'workspace', all: ['task.update'], source: 'tasks.service.ts reorderTask(), reparentTask()'},
  /** POST /tasks/bulk: bulkOperations() asserts task.update, then each task's own action check. */
  'tasks.bulk': {scope: 'workspace', all: ['task.update'], source: 'tasks.service.ts bulkOperations()'},
  /** Read comments, react, watch yourself, read attachments and activity: task.read (+ project view). */
  'tasks.discuss.read': {scope: 'workspace', all: ['task.read'], source: 'tasks.service.ts getTaskComments(), toggleCommentReaction(), getTaskActivity(); task-relations addWatcher(self)'},
  /** Post / delete comments: tasks.service.ts createTaskComment(), deleteTaskComment() (task.update + project edit). */
  'tasks.comment': {scope: 'workspace', all: ['task.update'], source: 'tasks.service.ts createTaskComment(), deleteTaskComment()'},
  /** Upload / link / remove attachments: tasks.service.ts createTaskAttachment(), deleteTaskAttachment() (task.update). */
  'tasks.attach': {scope: 'workspace', all: ['task.update'], source: 'tasks.service.ts createTaskAttachment(), uploadTaskAttachmentBinary(), deleteTaskAttachment()'},
  /** Add or remove someone else as a watcher, or replace the list: task-relations setWatchers()/addWatcher(other) (task.update). */
  'tasks.watchers.manage': {scope: 'workspace', all: ['task.update'], source: 'task-relations.service.ts setWatchers(), addWatcher(), removeWatcher()'},
  /** Rename / delete label definitions: labels.service.ts updateLabel(), deleteLabel() (workspace.update). */
  'labels.manage': {scope: 'workspace', all: ['workspace.update'], source: 'labels.service.ts updateLabel(), deleteLabel()'},
  /** Inline project creation from the picker: projects.service.ts createProject() (project.create). */
  'projects.create': {scope: 'workspace', all: ['project.create'], source: 'projects.service.ts createProject()'},
  /** Inline task-list creation from the picker: task-lists.service.ts createTaskList() (task_list.create). */
  'taskLists.create': {scope: 'workspace', all: ['task_list.create'], source: 'task-lists.service.ts createTaskList()'},
  /** Stored workspace files (link existing asset): files.controller.ts getAssetMetadata()/uploadWorkspaceFile() (workspace.read). */
  'files.workspace': {scope: 'workspace', all: ['workspace.read'], source: 'files.controller.ts assertCanReadAsset(), uploadWorkspaceFile()'},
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
  'tasks.schedule': {scope: 'workspace', all: ['task.update'], source: 'tasks.service.ts upsertTaskRecurrence(), generateNextRecurrenceOccurrence(), updateTask(reminders)'},
  /** Submit completion proof: task-completion-engine.service.ts submitCompletionProof() (task.update + project edit). */
  'tasks.proof.submit': {scope: 'workspace', all: ['task.update'], source: 'task-completion-engine.service.ts submitCompletionProof()'},
  /** Review proof and location exceptions: task-completion-engine.service.ts reviewCompletionProof(), reviewLocationException() (task.approve). */
  'tasks.approve': {scope: 'workspace', all: ['task.approve'], source: 'task-completion-engine.service.ts reviewCompletionProof(), reviewLocationException()'},
  /** Verify location / request an exception: verifyTaskLocation(), requestLocationException() (task.read). */
  'tasks.location': {scope: 'workspace', all: ['task.read'], source: 'task-completion-engine.service.ts verifyTaskLocation(), requestLocationException()'},
  /** Request approval from the task: approvals.service.ts createApprovalRequest() (approval.submit). */
  'tasks.requestApproval': {scope: 'workspace', all: ['approval.submit'], source: 'approvals.service.ts createApprovalRequest()'},
  /** Templates: list/resolve (task.read), create (task.create), edit (task.update), delete (task.delete). Personal templates: owner only (server). */
  'templates.read': {scope: 'workspace', all: ['task.read'], source: 'task-unified.service.ts listTaskTemplates(), resolveTemplateForAddTask()'},
  'templates.create': {scope: 'workspace', all: ['task.create'], source: 'task-unified.service.ts createTaskTemplate()'},
  'templates.update': {scope: 'workspace', all: ['task.update'], source: 'task-unified.service.ts updateTaskTemplate()'},
  'templates.delete': {scope: 'workspace', all: ['task.delete'], source: 'task-unified.service.ts deleteTaskTemplate()'},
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
  'projects.read': {scope: 'workspace', all: ['project.read'], source: 'projects.service.ts listProjects(), getProject()'},
  'projects.update': {scope: 'workspace', all: ['project.update'], source: 'projects.service.ts updateProject(), updateManualProgress()'},
  'projects.archive': {scope: 'workspace', all: ['project.archive'], source: 'projects.service.ts archiveProject()'},
  'projects.restore': {scope: 'workspace', all: ['project.restore'], source: 'projects.service.ts restoreProject()'},
  'projects.delete': {scope: 'workspace', all: ['project.delete'], source: 'projects.service.ts deleteProject()'},
  'projects.export': {scope: 'workspace', all: ['project.export'], source: 'projects.service.ts exportProjectData()'},
  'projects.activity': {scope: 'workspace', all: ['activity.view'], source: 'project-collaboration.service.ts listActivity()'},
  'folders.read': {scope: 'workspace', all: ['folder.read'], source: 'folders.service.ts listFolders(), getFolder()'},
  'folders.create': {scope: 'workspace', all: ['folder.create'], source: 'folders.service.ts createFolder()'},
  'folders.update': {scope: 'workspace', all: ['folder.update'], source: 'folders.service.ts updateFolder(), moveFolder()'},
  'folders.delete': {scope: 'workspace', all: ['folder.delete'], source: 'folders.service.ts deleteFolder()'},
  'taskLists.update': {scope: 'workspace', all: ['task_list.update'], source: 'task-lists.service.ts updateTaskList(), moveTaskList(), reorderTaskList()'},
  'taskLists.delete': {scope: 'workspace', all: ['task_list.delete'], source: 'task-lists.service.ts deleteTaskList()'},
  'time.read': {scope: 'workspace', all: ['time_tracking.read'], source: 'time-tracking.service.ts listTaskTimeEntries()'},
  /** Start/stop own timer, manual entry, edit own entry. */
  'time.track': {scope: 'workspace', all: ['time_tracking.create'], source: 'time-tracking.service.ts startTimer(), stopTimer(), createManualEntry(), updateTimeEntry(own)'},
  /** Edit or delete another person's entry. */
  'time.manageOthers': {scope: 'workspace', all: ['time_tracking.manage'], source: 'time-tracking.service.ts updateTimeEntry(other), deleteTimeEntry(other)'},

  // ---------------------------------------------------------------- Part 8: Approvals
  'approvals.read': {scope: 'workspace', all: ['approval.read'], source: 'approval-query.service.ts list(), summary(), assertVisible()'},
  'approvals.submit': {scope: 'workspace', all: ['approval.submit'], source: 'approval-engine.service.ts submit()'},
  'approvals.decide': {scope: 'workspace', all: ['approval.decide'], source: 'approval-engine.service.ts decide()'},
  'approvals.delegate': {scope: 'workspace', all: ['approval.delegate'], source: 'approval-engine.service.ts handOver(DELEGATE)'},
  'approvals.reassign': {scope: 'workspace', all: ['approval.reassign'], source: 'approval-engine.service.ts handOver(REASSIGN)'},
  'approvals.escalate': {scope: 'workspace', all: ['approval.escalate'], source: 'approval-engine.service.ts escalateNow()'},
  'approvals.override': {scope: 'workspace', all: ['approval.override'], source: 'approval-engine.service.ts override()'},
  'approvals.cancel': {scope: 'workspace', all: ['approval.cancel'], source: 'approval-engine.service.ts cancel()'},
  'approvals.bulk': {scope: 'workspace', all: ['approval.bulk'], source: 'approvals.service.ts bulkAction()'},
  'approvals.manage': {scope: 'workspace', all: ['approval.manage'], source: 'approval-actions.service.ts retryActions(), settings'},

  // ---------------------------------------------------------------- Part 8: Automations
  'automations.read': {scope: 'workspace', all: ['automation.read'], source: 'automations.service.ts listRules(), getRule(), simulateRule(), getExecutions()'},
  'automations.manage': {scope: 'workspace', all: ['automation.manage'], source: 'automations.service.ts createRule(), updateRule(), activateRule(), pauseRule(), archiveRule()'},

  // ---------------------------------------------------------------- Part 8: Ideas
  'ideas.read': {scope: 'workspace', all: ['idea.read'], source: 'idea-core.service.ts actor()'},
  'ideas.create': {scope: 'workspace', all: ['idea.create'], source: 'ideas.service.ts create(), idea-ai.service.ts structure()'},
  'ideas.manage': {scope: 'workspace', all: ['idea.manage'], source: 'idea-core.service.ts ideaCapabilities()'},
  'ideas.collaborate': {scope: 'workspace', all: ['idea.collaborate'], source: 'idea-collaboration.service.ts vote(), addComment()'},
  'ideas.review': {scope: 'workspace', all: ['idea.review'], source: 'idea-review.service.ts decide()'},
  'ideas.promote': {scope: 'workspace', all: ['idea.promote', 'task.create'], source: 'idea-rules.ts ideaCapabilities().promote'},

  // ---------------------------------------------------------------- Part 8: AI
  'ai.use': {scope: 'workspace', all: ['ai.use'], source: 'ai-engine.service.ts assertAccess()'},
  'ai.read': {scope: 'workspace', all: ['ai.read'], source: 'ai-admin.service.ts workspaceUsage(), workspaceRequests()'},
  'ai.tasks': {scope: 'workspace', all: ['ai.use', 'task.create'], source: 'ai-task-creator.service.ts catalog() + engine'},
  'ai.ideas': {scope: 'workspace', all: ['ai.use', 'idea.read'], source: 'idea-ai.service.ts context() + engine'},

  // ---------------------------------------------------------------- Part 9: Dashboard & analytics
  /** dashboard-summary and custom dashboards assert workspace.read (productivity-views, dashboards.service listDashboards()). */
  'dashboard.read': {scope: 'workspace', all: ['workspace.read'], source: 'productivity-views getDashboardSummary(); dashboards.service listDashboards()'},
  /** Project / department / organization analytics assert analytics.read (analytics.service.ts). Personal analytics needs only a session. */
  'analytics.read': {scope: 'workspace', all: ['analytics.read'], source: 'analytics.service.ts getProjectAnalytics(), getOperationalInsights()'},
  /** Department analytics also asserts department.view (permission key departments.view). */
  'analytics.departments': {scope: 'workspace', all: ['analytics.read', 'departments.view'], source: 'analytics.service.ts getDepartmentAnalytics()'},

  // ---------------------------------------------------------------- Part 9: Workload
  'workload.read': {scope: 'workspace', all: ['workload.read'], notInPersonal: true, source: 'workload.service.ts getWorkspaceWorkload()'},

  // ---------------------------------------------------------------- Part 9: Attendance & leave
  'attendance.view': {scope: 'workspace', all: ['attendance.view'], notInPersonal: true, source: 'attendance.service.ts listAttendance()'},
  'attendance.checkIn': {scope: 'workspace', all: ['attendance.create'], notInPersonal: true, source: 'attendance.service.ts checkIn(), checkOut()'},
  /** Team view: rows are limited server-side (getVisibleUserIdsForScope); offered to people who may approve, edit or manage attendance. */
  'attendance.team': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.approve', 'attendance.manage', 'attendance.edit'],
    notInPersonal: true,
    source: 'attendance.service.ts listAttendance() scoped by getEffectiveScope()',
  },
  'attendance.approve': {
    scope: 'workspace',
    all: ['attendance.view', 'attendance.approve'],
    notInPersonal: true,
    source: 'attendance-verification.service.ts decideVerificationReview(), attendance.service.ts approveAttendance()',
  },
  'attendance.manage': {
    scope: 'workspace',
    all: ['attendance.view', 'attendance.manage'],
    notInPersonal: true,
    source: 'attendance-verification.service.ts decideDeviceTrust()',
  },
  'attendance.reviews': {
    scope: 'workspace',
    all: ['attendance.view'],
    any: ['attendance.approve', 'attendance.manage'],
    notInPersonal: true,
    source: 'attendance-verification.service.ts listVerificationReviews()',
  },
  // ---------------------------------------------------------------- Location Intelligence
  /** Own tracking status/history: any member; the module's own on/off gate is checked by the server (location-access.service.ts). */
  'locationIntel.self': {
    scope: 'workspace',
    all: [],
    any: ['location_intel.tracked', 'location_intel.live_view', 'location_intel.reports_view', 'location_intel.settings_manage'],
    notInPersonal: true,
    source: 'location-insights.service.ts me()',
  },
  /** Team live status, scoped server-side to the viewer's reporting/department scope. */
  'locationIntel.live': {scope: 'workspace', all: ['location_intel.live_view'], notInPersonal: true, source: 'location-insights.service.ts live()'},
  'leave.view': {scope: 'workspace', all: ['leave.view'], notInPersonal: true, source: 'leave.service.ts listLeaveRequests()'},
  'leave.create': {scope: 'workspace', all: ['leave.create'], notInPersonal: true, source: 'leave.service.ts createLeaveRequest()'},
  'leave.approve': {scope: 'workspace', all: ['leave.view', 'leave.approve'], notInPersonal: true, source: 'leave.service.ts approveLeaveRequest()'},
  'leave.reject': {scope: 'workspace', all: ['leave.view', 'leave.reject'], notInPersonal: true, source: 'leave.service.ts rejectLeaveRequest()'},

  // ---------------------------------------------------------------- Part 9: Report Center
  /** report-scope.service.ts actor(): any of these opens the Report Center (else 403 REPORT_ACCESS_DENIED). */
  'reports.access': {
    scope: 'workspace',
    all: [],
    any: ['reports.view', 'reports.view_own', 'reports.create'],
    source: 'report-scope.service.ts actor()',
  },
  'reports.create': {scope: 'workspace', all: ['reports.create'], source: 'generated-reports.service.ts create()'},

  // ---------------------------------------------------------------- Part 5 (repo unit 16): people administration
  // memberId (workspace membership) and userId (account) are separate ids; each binding names which one it takes.
  'people.add': {scope: 'workspace', all: ['invitation.create'], notInPersonal: true, source: 'account-provisioning.service.ts presets(), checkIdentity(), createAccount()'},
  'people.import': {scope: 'workspace', all: ['invitation.import'], notInPersonal: true, source: 'invitations.service.ts importCsvInvitations()'},
  'people.edit': {scope: 'workspace', all: ['employees.view', 'workspace.members.read', 'workspace.members.edit'], source: 'people-directory.service.ts setProjects(), updateAccess(), requestPasswordReset(); workspaces.service.ts updateMemberProfile()'},
  'people.departments': {scope: 'workspace', all: ['employees.view', 'workspace.members.read'], any: ['workspace.members.edit', 'departments.manage_members'], source: 'people-directory.service.ts setDepartments()'},
  'people.role': {scope: 'workspace', all: ['workspace.members.manage_roles'], source: 'workspaces.service.ts updateMemberRole()'},
  'people.suspend': {scope: 'workspace', all: ['workspace.members.suspend'], source: 'workspaces.service.ts suspendMember(), reactivateMember()'},
  'people.deactivate': {scope: 'workspace', all: ['workspace.members.deactivate'], source: 'workspaces.service.ts deactivateMember()'},
  'people.remove': {scope: 'workspace', all: ['workspace.members.remove'], source: 'workspaces.service.ts removeMember()'},
  'people.impact': {scope: 'workspace', all: ['employees.view'], source: 'workspaces.service.ts getMemberOffboardingImpact()'},
  'people.moduleAccess': {scope: 'workspace', all: ['permissions.manage'], source: 'workspaces.service.ts updateMemberModuleAccess()'},
  'people.resendActivation': {scope: 'workspace', all: ['invitation.resend'], notInPersonal: true, source: 'account-provisioning.service.ts resendActivation()'},
  'people.editPending': {scope: 'workspace', all: ['invitation.edit'], notInPersonal: true, source: 'account-provisioning.service.ts updatePendingContact()'},
  'invitations.edit': {scope: 'workspace', all: ['invitation.edit'], notInPersonal: true, source: 'invitations.service.ts updateInvitation()'},
  'invitations.extend': {scope: 'workspace', all: ['invitation.resend'], notInPersonal: true, source: 'invitations.service.ts extendInvitation()'},
  'invitations.organization': {scope: 'organization', all: ['invitation.read'], source: 'invitations.service.ts listInvitationsForScope({organizationId})'},
  'hierarchy.read': {scope: 'workspace', all: ['departments.view'], source: 'hierarchy.service.ts chart()'},
  'hierarchy.person': {scope: 'workspace', all: ['employees.view', 'workspace.read'], source: 'hierarchy.service.ts getPerson()'},
  'hierarchy.manage': {scope: 'workspace', all: ['org_hierarchy.manage'], source: 'hierarchy.service.ts savePerson(), saveDepartment()'},
  'departments.archive': {scope: 'workspace', all: ['departments.archive'], source: 'departments.service.ts archiveDepartment(), restoreDepartment()'},
  'departments.members': {scope: 'workspace', all: ['departments.manage_members'], source: 'departments.service.ts removeMember(), updateMemberRole()'},
  'departments.managers': {scope: 'workspace', all: ['departments.manage_managers'], source: 'departments.service.ts assignManager()'},
  'departments.reports': {scope: 'workspace', all: ['departments.view_reports'], source: 'departments.service.ts getDepartmentReports()'},
  'teams.update': {scope: 'organization', all: ['team.update'], source: 'teams.service.ts updateTeam()'},
  'teams.archive': {scope: 'organization', all: ['team.archive', 'team.restore'], source: 'teams.service.ts archiveTeam(), restoreTeam()'},
  'teams.members': {scope: 'organization', all: ['team.members.manage'], source: 'teams.service.ts addTeamMember(), removeTeamMember(), updateTeamMemberRole()'},

  // ---------------------------------------------------------------- Part 4 (repo units 13–14)
  // Notifications, announcements, My Work and the workspace list are the signed-in account's own data (no grant).
  'search.read': {scope: 'workspace', all: ['workspace.read'], source: 'productivity-views.service.ts searchWorkspace()'},
  'views.read': {scope: 'workspace', all: ['workspace.read'], source: 'productivity-views.service.ts listSavedViews(), getViewTasks()'},
  'views.manage': {scope: 'workspace', all: ['workspace.read', 'view.manage'], source: 'productivity-views.service.ts createSavedView(), updateSavedView(), deleteSavedView(), reorderSavedViews()'},
  'activity.feed': {scope: 'workspace', all: ['activity.view'], source: 'activity-feed.service.ts getWorkspaceActivity(), getCategoryCounts(), exportActivity()'},

  // ---------------------------------------------------------------- HRMS module (organizational workspaces only)
  'hrms.view': {scope: 'workspace', all: ['hrms.view'], notInPersonal: true, source: 'hrms-settings.service.ts getDashboard()'},
  'hrms.directory': {scope: 'workspace', all: ['hrms.directory.view'], notInPersonal: true, source: 'hrms-employees.service.ts listDirectory(), getProfile()'},
  'hrms.org': {scope: 'workspace', all: ['hrms.org.view'], notInPersonal: true, source: 'hrms-org.service.ts getOrgChart(), getStructureOverview()'},
  'hrms.documents': {scope: 'workspace', all: ['hrms.documents.view'], notInPersonal: true, source: 'hrms-documents.service.ts listDocuments(), acknowledgeDocument()'},
  'hrms.confidential': {scope: 'workspace', all: ['hrms.confidential.view'], notInPersonal: true, source: 'hrms-employees.service.ts getProfile(revealConfidential)'},
  'hrms.settings': {scope: 'workspace', all: ['hrms.settings.manage'], notInPersonal: true, source: 'hrms-settings.service.ts updateSettings()'},
  'hrms.leave': {scope: 'workspace', all: [], any: ['hrms.leave.view', 'leave.view'], notInPersonal: true, source: 'hrms-leave.service.ts getLeaveDashboard()'},
  'hrms.leaveApply': {scope: 'workspace', all: [], any: ['hrms.leave.apply', 'leave.create'], notInPersonal: true, source: 'hrms-leave.service.ts applyLeave()'},
  'hrms.leaveApprove': {scope: 'workspace', all: [], any: ['hrms.leave.approve', 'leave.approve'], notInPersonal: true, source: 'hrms-leave.service.ts decideLeave()'},
  'hrms.shifts': {scope: 'workspace', all: [], any: ['hrms.shifts.view', 'attendance.view'], notInPersonal: true, source: 'hrms-shifts-holidays.service.ts getWeeklyRoster()'},
  'hrms.shiftsManage': {scope: 'workspace', all: [], any: ['hrms.shifts.manage', 'attendance.manage'], notInPersonal: true, source: 'hrms-scheduling.service.ts publishRoster(), createOpenShift(), assignOpenShift()'},
  'hrms.workforceRequest': {scope: 'workspace', all: [], any: ['hrms.workforce.request', 'attendance.create'], notInPersonal: true, source: 'hrms-shifts-holidays.service.ts createWorkforceRequest()'},
  'hrms.workforceApprove': {scope: 'workspace', all: [], any: ['hrms.workforce.approve', 'attendance.approve'], notInPersonal: true, source: 'hrms-shifts-holidays.service.ts decideWorkforceRequest()'},
  'hrms.policies': {scope: 'workspace', all: [], any: ['hrms.policies.view', 'hrms.view'], notInPersonal: true, source: 'hrms-policies.service.ts listPolicies()'},
  'hrms.payroll': {scope: 'workspace', all: ['hrms.payroll.view'], notInPersonal: true, source: 'hrms-payroll-runs.service.ts getDashboard()'},
  'hrms.payslipsSelf': {scope: 'workspace', all: [], any: ['hrms.payslips.self', 'hrms.payroll.view'], notInPersonal: true, source: 'hrms-payroll-runs.service.ts listPayslips()'},
  'hrms.expensesApply': {scope: 'workspace', all: ['hrms.expenses.apply'], notInPersonal: true, source: 'hrms-expenses-benefits.service.ts createExpenseClaim()'},
  'hrms.expensesApprove': {scope: 'workspace', all: ['hrms.expenses.approve'], notInPersonal: true, source: 'hrms-expenses-benefits.service.ts decideExpenseClaim()'},
  'hrms.recruitment': {scope: 'workspace', all: [], any: ['hrms.recruitment.view', 'hrms.recruitment.manage'], notInPersonal: true, source: 'hrms-recruitment.service.ts getPipelineBoard()'},
  'hrms.onboarding': {scope: 'workspace', all: [], any: ['hrms.onboarding.view', 'hrms.onboarding.manage'], notInPersonal: true, source: 'hrms-onboarding.service.ts listPlans()'},
  'hrms.performance': {scope: 'workspace', all: [], any: ['hrms.performance.view', 'hrms.performance.manage'], notInPersonal: true, source: 'hrms-performance.service.ts listReviews()'},
  'hrms.learning': {scope: 'workspace', all: [], any: ['hrms.learning.view', 'hrms.learning.manage'], notInPersonal: true, source: 'hrms-learning.service.ts listProgramsAndEnrollments()'},
  'hrms.assets': {scope: 'workspace', all: [], any: ['hrms.assets.view', 'hrms.assets.manage'], notInPersonal: true, source: 'hrms-assets-helpdesk.service.ts listAssets()'},
  'hrms.helpdesk': {scope: 'workspace', all: [], any: ['hrms.helpdesk.submit', 'hrms.helpdesk.manage'], notInPersonal: true, source: 'hrms-assets-helpdesk.service.ts listTickets()'},
  'hrms.grievancesSubmit': {scope: 'workspace', all: [], any: ['hrms.grievances.submit', 'hrms.grievances.manage'], notInPersonal: true, source: 'hrms-assets-helpdesk.service.ts createGrievance()'},
  'hrms.grievancesManage': {scope: 'workspace', all: ['hrms.grievances.manage'], notInPersonal: true, source: 'hrms-assets-helpdesk.service.ts updateOrEscalateGrievance()'},
  'hrms.offboarding': {scope: 'workspace', all: [], any: ['hrms.offboarding.view', 'hrms.offboarding.manage'], notInPersonal: true, source: 'hrms-offboarding.service.ts listCases()'},
  'hrms.selfService': {scope: 'workspace', all: ['hrms.view'], notInPersonal: true, source: 'hrms-self-service.service.ts getEmployeePortalSummary()'},
  'hrms.managerHub': {scope: 'workspace', all: [], any: ['hrms.leave.approve', 'hrms.workforce.approve', 'hrms.expenses.approve'], notInPersonal: true, source: 'hrms-self-service.service.ts getManagerHubSummary()'},
  'hrms.analytics': {scope: 'workspace', all: ['hrms.analytics.view'], notInPersonal: true, source: 'hrms-analytics.service.ts getAnalyticsDashboard()'},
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
