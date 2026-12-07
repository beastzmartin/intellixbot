import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { CapabilityDescriptor, FieldSpec } from '../foundation/capability-registry';
import { TASK_PRIORITIES, TASK_TRIGGER_VARIABLES } from '../foundation/core-capabilities';
import { JsonObject, JsonValue } from '../foundation/workflow-definition';

/**
 * Automation Studio Part 5: cross-module triggers and actions.
 *
 * Every trigger here is backed by a domain event that a named service already records through the outbox (or that
 * this part added to an existing authoritative producer: geofence events, billing alerts, the overdue sweep). Each
 * event type has a contract: the resource it must name, the data it must carry, the record that proves it belongs to
 * the event's workspace, and the only data fields a run may copy (payload minimisation). Events that break their
 * contract never start a run. See docs/architecture/AUTOMATION_STUDIO_DOMAIN_PACK.md.
 */
export const DOMAIN_PACK_VERSION = 1 as const;

export type DomainModule =
  | 'tasks'
  | 'projects'
  | 'departments'
  | 'attendance'
  | 'hrms'
  | 'approvals'
  | 'reports'
  | 'location'
  | 'workspace'
  | 'billing';

/** Record that must exist in the event's workspace for the event to be accepted. */
export type OwnershipKind =
  | 'task'
  | 'project'
  | 'milestone'
  | 'department'
  | 'approval'
  | 'workspace'
  | 'membership'
  | 'employee'
  | 'place'
  | 'report'
  | 'wallet';

export interface DomainVariable {
  /** Field of `event.data` (or `$resourceId` / `$eventType`). */
  from: string;
  spec: FieldSpec;
}

export interface DomainEventContract {
  eventType: string;
  module: DomainModule;
  /** Lower-case resource types the producer uses. */
  resourceTypes: readonly string[];
  /** Data fields that must be present and non-empty. */
  required: readonly string[];
  ownership: { kind: OwnershipKind; idFrom: '$resourceId' | string };
  /** The only data copied into a run (trigger variables and `event.data`). Everything else is dropped. */
  variables: readonly DomainVariable[];
  /** User whose location consent must be current when the run starts and before every step. */
  consentSubject?: string;
  /** Only this producer may record the event; it stamps `data._producer`. Automation-caused copies are refused. */
  producer?: string;
}

const v = (
  from: string,
  name: string,
  type: FieldSpec['type'],
  label: string,
  extra: Partial<FieldSpec> = {},
): DomainVariable => ({
  from,
  spec: { name, type, label, ...extra },
});

const PROJECT_VARS = [
  v('projectId', 'project.id', 'uuid', 'Project id'),
  v('projectName', 'project.name', 'string', 'Project name'),
];
const APPROVAL_VARS = [
  v('approvalRequestId', 'approval.id', 'uuid', 'Approval id'),
  v('title', 'approval.title', 'string', 'Approval title'),
  v('module', 'approval.module', 'string', 'Approval module'),
  v('taskId', 'approval.taskId', 'uuid', 'Task id'),
  v('projectId', 'approval.projectId', 'uuid', 'Project id'),
  v('departmentId', 'approval.departmentId', 'uuid', 'Department id'),
  v('requestedById', 'approval.requestedById', 'uuid', 'Requested by'),
  v('approval_status', 'approval.status', 'string', 'Approval status'),
  v('$eventType', 'approval.event', 'string', 'Approval event'),
];
/** Alert types MeteringService.notifyOwner raises today (renewal and trial ending are both SUBSCRIPTION_ENDING). */
export const BILLING_ALERT_TYPES = ['LOW_BALANCE', 'USAGE_ALERT', 'SUBSCRIPTION_ENDING'] as const;

export const DOMAIN_EVENT_CONTRACTS: readonly DomainEventContract[] = [
  // ---- tasks (the task itself is re-read by the runtime; only ids are copied)
  {
    eventType: 'task.overdue',
    module: 'tasks',
    resourceTypes: ['task'],
    required: ['taskId', 'dueDate'],
    ownership: { kind: 'task', idFrom: '$resourceId' },
    variables: [v('dueDate', 'overdue.dueDate', 'datetime', 'Was due')],
  },
  {
    eventType: 'task.reassigned',
    module: 'tasks',
    resourceTypes: ['task'],
    required: ['taskId'],
    ownership: { kind: 'task', idFrom: '$resourceId' },
    variables: [
      v('assignedUserId', 'reassign.assignedUserId', 'uuid', 'New assignee'),
      v('assigneeIds', 'reassign.assigneeIds', 'uuid[]', 'Added assignees'),
      v('previousAssigneeIds', 'reassign.previousAssigneeIds', 'uuid[]', 'Removed assignees'),
    ],
  },
  {
    eventType: 'task.dependency.unblocked',
    module: 'tasks',
    resourceTypes: ['task'],
    required: ['taskId', 'unblockedByTaskId'],
    ownership: { kind: 'task', idFrom: '$resourceId' },
    variables: [
      v('unblockedByTaskId', 'dependency.unblockedByTaskId', 'uuid', 'Finished predecessor'),
    ],
  },
  // ---- projects
  ...(
    [
      [
        'project.created',
        [
          v('projectId', 'project.id', 'uuid', 'Project id'),
          v('name', 'project.name', 'string', 'Project name'),
          v('ownerId', 'project.ownerId', 'uuid', 'Project owner'),
        ],
      ],
      [
        'project.status.changed',
        [
          ...PROJECT_VARS,
          v('previousStatus', 'project.previousStatus', 'string', 'Previous status'),
          v('newStatus', 'project.status', 'string', 'New status'),
        ],
      ],
      ['project.completed', [...PROJECT_VARS]],
      [
        'project.member.added',
        [
          ...PROJECT_VARS,
          v('targetUserId', 'member.userId', 'uuid', 'Member'),
          v('role', 'member.role', 'string', 'Project role'),
        ],
      ],
    ] as const
  ).map(([eventType, variables]): DomainEventContract => ({
    eventType,
    module: 'projects',
    resourceTypes: ['project'],
    required: ['projectId'],
    ownership: { kind: 'project', idFrom: 'projectId' },
    variables,
  })),
  {
    eventType: 'milestone.completed',
    module: 'projects',
    resourceTypes: ['milestone'],
    required: ['projectId', 'milestoneId'],
    ownership: { kind: 'milestone', idFrom: 'milestoneId' },
    variables: [
      ...PROJECT_VARS,
      v('milestoneId', 'milestone.id', 'uuid', 'Milestone id'),
      v('milestoneTitle', 'milestone.title', 'string', 'Milestone'),
      v('responsibleUserId', 'milestone.responsibleUserId', 'uuid', 'Responsible person'),
    ],
  },
  // ---- departments and teams
  {
    eventType: 'department.member.added',
    module: 'departments',
    resourceTypes: ['department'],
    required: ['departmentId', 'userId'],
    ownership: { kind: 'department', idFrom: 'departmentId' },
    variables: [
      v('departmentId', 'department.id', 'uuid', 'Department id'),
      v('departmentName', 'department.name', 'string', 'Department'),
      v('userId', 'member.userId', 'uuid', 'Member'),
      v('role', 'member.role', 'string', 'Department role'),
    ],
  },
  {
    eventType: 'department.manager.changed',
    module: 'departments',
    resourceTypes: ['department'],
    required: ['departmentId'],
    ownership: { kind: 'department', idFrom: 'departmentId' },
    variables: [
      v('departmentId', 'department.id', 'uuid', 'Department id'),
      v('departmentName', 'department.name', 'string', 'Department'),
      v('managerId', 'department.managerId', 'uuid', 'New manager'),
      v('previousManagerId', 'department.previousManagerId', 'uuid', 'Previous manager'),
    ],
  },
  // ---- approvals (the approval engine records every transition through ApprovalEngineService.notify)
  ...[
    'approval.requested',
    'approval.approved',
    'approval.rejected',
    'approval.escalated',
    'approval.overdue',
    'approval.reminder',
  ].map((eventType): DomainEventContract => ({
    eventType,
    module: 'approvals',
    resourceTypes: ['approval'],
    required: ['approvalRequestId'],
    ownership: { kind: 'approval', idFrom: '$resourceId' },
    variables: APPROVAL_VARS,
  })),
  // ---- workspace
  {
    eventType: 'member.invitation.accepted',
    module: 'workspace',
    resourceTypes: ['workspace_membership'],
    required: ['userId'],
    ownership: { kind: 'membership', idFrom: '$resourceId' },
    variables: [
      v('userId', 'member.userId', 'uuid', 'New member'),
      v('invitationType', 'member.invitationType', 'string', 'Invitation type'),
    ],
  },
  {
    eventType: 'employee.role.changed',
    module: 'workspace',
    resourceTypes: ['workspace'],
    required: ['userId', 'newRoleId'],
    ownership: { kind: 'workspace', idFrom: '$resourceId' },
    variables: [
      v('userId', 'member.userId', 'uuid', 'Member'),
      v('newRoleId', 'member.roleId', 'uuid', 'New role'),
      v('previousRoleId', 'member.previousRoleId', 'uuid', 'Previous role'),
      v('role_name', 'member.roleName', 'string', 'Role name'),
    ],
  },
  {
    eventType: 'workspace.ownership_transferred',
    module: 'workspace',
    resourceTypes: ['workspace'],
    required: ['targetUserId', 'previousOwnerId'],
    ownership: { kind: 'workspace', idFrom: '$resourceId' },
    variables: [
      v('targetUserId', 'workspace.newOwnerId', 'uuid', 'New owner'),
      v('previousOwnerId', 'workspace.previousOwnerId', 'uuid', 'Previous owner'),
    ],
  },
  // ---- HRMS lifecycle (probation, documents, onboarding, celebrations are registered by the HRMS module itself)
  {
    eventType: 'hrms.employee.transferred',
    module: 'hrms',
    resourceTypes: ['employee'],
    required: ['employeeId'],
    ownership: { kind: 'employee', idFrom: 'employeeId' },
    variables: [
      v('employeeId', 'employee.id', 'uuid', 'Employee id'),
      v('changeType', 'employee.changeType', 'string', 'Change'),
      v('departmentId', 'employee.departmentId', 'uuid', 'Department'),
      v('effectiveDate', 'employee.effectiveDate', 'datetime', 'Effective'),
    ],
  },
  {
    eventType: 'hrms.employee.offboarded',
    module: 'hrms',
    resourceTypes: ['employee'],
    required: ['employeeId'],
    ownership: { kind: 'employee', idFrom: 'employeeId' },
    variables: [
      v('employeeId', 'employee.id', 'uuid', 'Employee id'),
      v('status', 'employee.status', 'string', 'Status'),
      v('exitDate', 'employee.exitDate', 'datetime', 'Exit date'),
    ],
  },
  // ---- reports
  {
    eventType: 'report.scheduled.delivered',
    module: 'reports',
    resourceTypes: ['report'],
    required: ['reportId', 'scheduleId'],
    ownership: { kind: 'report', idFrom: 'reportId' },
    variables: [
      v('reportId', 'report.id', 'uuid', 'Report id'),
      v('scheduleId', 'report.scheduleId', 'uuid', 'Schedule id'),
      v('status', 'report.deliveryStatus', 'string', 'Delivery status'),
    ],
  },
  // ---- location: ids and the event kind only; never coordinates or accuracy
  ...['location.geofence_entry', 'location.geofence_exit', 'location.geofence_dwell'].map(
    (eventType): DomainEventContract => ({
      eventType,
      module: 'location',
      resourceTypes: ['location_place'],
      required: ['placeId', 'userId', 'visitId'],
      ownership: { kind: 'place', idFrom: 'placeId' },
      consentSubject: 'userId',
      variables: [
        v('placeId', 'geofence.placeId', 'uuid', 'Place id'),
        v('placeName', 'geofence.placeName', 'string', 'Place'),
        v('userId', 'geofence.userId', 'uuid', 'Person'),
        v('kind', 'geofence.kind', 'enum', 'Event', { enum: ['ENTRY', 'EXIT', 'DWELL'] }),
      ],
    }),
  ),
  // ---- billing: one authoritative producer (MeteringService.notifyOwner)
  {
    eventType: 'billing.alert',
    module: 'billing',
    resourceTypes: ['workspace'],
    required: ['alertType'],
    ownership: { kind: 'workspace', idFrom: '$resourceId' },
    producer: 'saas.metering',
    variables: [
      v('alertType', 'billing.alertType', 'enum', 'Alert', { enum: BILLING_ALERT_TYPES }),
      v('title', 'billing.title', 'string', 'Title'),
      v('planName', 'billing.planName', 'string', 'Plan'),
      v('endsAtIso', 'billing.endsAt', 'datetime', 'Ends at'),
      v('isTrial', 'billing.isTrial', 'boolean', 'Trial'),
    ],
  },
];

export const CONTRACT_BY_EVENT = new Map(DOMAIN_EVENT_CONTRACTS.map((c) => [c.eventType, c]));

export type ContractProblem =
  | 'RESOURCE_TYPE_MISMATCH'
  | 'REQUIRED_DATA_MISSING'
  | 'PRODUCER_NOT_AUTHORITATIVE'
  | 'FIELD_TYPE_INVALID';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const present = (x: unknown) => x !== undefined && x !== null && x !== '';

function pick(
  data: JsonObject,
  from: string,
  resourceId: string,
  eventType: string,
): JsonValue | undefined {
  if (from === '$resourceId') return resourceId;
  if (from === '$eventType') return eventType;
  return data[from];
}

/**
 * Pure part of event acceptance: shape, required data and producer. Workspace ownership and consent need the
 * database and are checked by `DomainPackService.accept`.
 */
export function checkContract(
  contract: DomainEventContract,
  event: {
    eventType: string;
    resourceType: string;
    resourceId: string;
    data: JsonObject;
    originRuleId?: string | null;
  },
):
  | { ok: true; variables: JsonObject; data: JsonObject }
  | { ok: false; problem: ContractProblem; detail: string } {
  if (!contract.resourceTypes.includes(event.resourceType.toLowerCase())) {
    return { ok: false, problem: 'RESOURCE_TYPE_MISMATCH', detail: event.resourceType };
  }
  const missing = contract.required.filter((f) => !present(event.data[f]));
  if (missing.length)
    return { ok: false, problem: 'REQUIRED_DATA_MISSING', detail: missing.join(',') };
  if (contract.producer && (event.data._producer !== contract.producer || event.originRuleId)) {
    return {
      ok: false,
      problem: 'PRODUCER_NOT_AUTHORITATIVE',
      detail: String(event.data._producer ?? 'none'),
    };
  }
  const variables: JsonObject = {};
  const data: JsonObject = {};
  for (const { from, spec } of contract.variables) {
    const value = pick(event.data, from, event.resourceId, event.eventType);
    if (!present(value)) continue;
    if (spec.type === 'uuid' && (typeof value !== 'string' || !UUID.test(value))) {
      return { ok: false, problem: 'FIELD_TYPE_INVALID', detail: from };
    }
    if (
      spec.type === 'uuid[]' &&
      (!Array.isArray(value) || value.some((x) => typeof x !== 'string' || !UUID.test(x)))
    ) {
      return { ok: false, problem: 'FIELD_TYPE_INVALID', detail: from };
    }
    if (spec.type === 'enum' && spec.enum && !spec.enum.includes(String(value))) {
      return { ok: false, problem: 'FIELD_TYPE_INVALID', detail: from };
    }
    variables[spec.name] = value as JsonValue;
    if (!from.startsWith('$')) data[from] = value as JsonValue;
  }
  // Correlation keys the runtime needs for waits and scopes (ids only)
  for (const k of ['taskId', 'projectId', 'departmentId', 'approvalRequestId']) {
    if (typeof event.data[k] === 'string' && UUID.test(event.data[k] as string))
      data[k] = event.data[k];
  }
  return { ok: true, variables, data };
}

// ---------------------------------------------------------------- capabilities

const STUDIO = { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' } as const;
const RUN_METER = { mode: 'RUN_METER', meterKey: 'automation_runs' } as const;
const COMMON_VARS: FieldSpec[] = [
  { name: 'actor.id', type: 'uuid', label: 'Who caused the event' },
  { name: 'event.type', type: 'string', label: 'Event type' },
  { name: 'event.occurredAt', type: 'datetime', label: 'When it happened' },
];

interface TriggerSpec {
  key: string;
  title: string;
  description: string;
  events: readonly string[];
  permissions: readonly string[];
  module: string;
  integration?: string;
  taskResource?: boolean;
}

/** Catalog module keys (`saas/core/catalog.ts`) and the read permission each trigger needs. */
export const DOMAIN_TRIGGERS: readonly TriggerSpec[] = [
  {
    key: 'tasks.trigger.task_overdue',
    title: 'Task becomes overdue',
    description: 'Its due date passes while it is still open. Fires once per due date.',
    events: ['task.overdue'],
    permissions: [PermissionKey.TASK_READ],
    module: 'automation',
    taskResource: true,
  },
  {
    key: 'tasks.trigger.task_reassigned',
    title: 'Task reassigned',
    description: 'Assignees are replaced on a task.',
    events: ['task.reassigned'],
    permissions: [PermissionKey.TASK_READ],
    module: 'automation',
    taskResource: true,
  },
  {
    key: 'tasks.trigger.dependency_unblocked',
    title: 'Task unblocked',
    description: 'The last task it was waiting on is finished.',
    events: ['task.dependency.unblocked'],
    permissions: [PermissionKey.TASK_READ],
    module: 'automation',
    taskResource: true,
  },
  {
    key: 'projects.trigger.project_created',
    title: 'Project created',
    description: 'A project is created.',
    events: ['project.created'],
    permissions: [PermissionKey.PROJECT_READ],
    module: 'projects',
  },
  {
    key: 'projects.trigger.project_status_changed',
    title: 'Project status changes',
    description: 'A project moves to another status.',
    events: ['project.status.changed'],
    permissions: [PermissionKey.PROJECT_READ],
    module: 'projects',
  },
  {
    key: 'projects.trigger.project_completed',
    title: 'Project completed',
    description: 'A project is completed (by hand or when all work is done).',
    events: ['project.completed'],
    permissions: [PermissionKey.PROJECT_READ],
    module: 'projects',
  },
  {
    key: 'projects.trigger.member_added',
    title: 'Project member added',
    description: 'Someone joins a project.',
    events: ['project.member.added'],
    permissions: [PermissionKey.PROJECT_READ],
    module: 'projects',
  },
  {
    key: 'projects.trigger.milestone_completed',
    title: 'Milestone completed',
    description: 'A project milestone is completed.',
    events: ['milestone.completed'],
    permissions: [PermissionKey.PROJECT_READ],
    module: 'projects',
  },
  {
    key: 'departments.trigger.member_added',
    title: 'Department member added',
    description: 'Someone joins a department.',
    events: ['department.member.added'],
    permissions: [PermissionKey.DEPARTMENT_VIEW],
    module: 'departments',
  },
  {
    key: 'departments.trigger.manager_changed',
    title: 'Department manager changes',
    description: 'A department gets a new manager.',
    events: ['department.manager.changed'],
    permissions: [PermissionKey.DEPARTMENT_VIEW],
    module: 'departments',
  },
  {
    key: 'approvals.trigger.requested',
    title: 'Approval requested',
    description: 'An approval request is submitted.',
    events: ['approval.requested'],
    permissions: [PermissionKey.APPROVAL_READ],
    module: 'approvals',
  },
  {
    key: 'approvals.trigger.decided',
    title: 'Approval decided',
    description: 'An approval request reaches its final decision (approved or rejected).',
    events: ['approval.approved', 'approval.rejected'],
    permissions: [PermissionKey.APPROVAL_READ],
    module: 'approvals',
  },
  {
    key: 'approvals.trigger.escalated',
    title: 'Approval escalated',
    description: 'A pending approval is escalated by its workflow.',
    events: ['approval.escalated'],
    permissions: [PermissionKey.APPROVAL_READ],
    module: 'approvals',
  },
  {
    key: 'approvals.trigger.pending_overdue',
    title: 'Approval overdue or reminded',
    description: 'A pending approval passes its deadline or its reminder is due.',
    events: ['approval.overdue', 'approval.reminder'],
    permissions: [PermissionKey.APPROVAL_READ],
    module: 'approvals',
  },
  {
    key: 'workspace.trigger.member_joined',
    title: 'Member joined',
    description: 'An invitation is accepted and the person becomes a member.',
    events: ['member.invitation.accepted'],
    permissions: [PermissionKey.WORKSPACE_MEMBERS_READ],
    module: 'automation',
  },
  {
    key: 'workspace.trigger.member_role_changed',
    title: 'Member role changed',
    description: "A member's workspace role changes.",
    events: ['employee.role.changed'],
    permissions: [PermissionKey.WORKSPACE_MEMBERS_READ],
    module: 'automation',
  },
  {
    key: 'workspace.trigger.ownership_transferred',
    title: 'Ownership transferred',
    description: 'The workspace gets a new owner.',
    events: ['workspace.ownership_transferred'],
    permissions: [PermissionKey.WORKSPACE_MEMBERS_READ],
    module: 'automation',
  },
  {
    key: 'hrms.trigger.employee_transferred',
    title: 'Employee transferred',
    description: 'An employee moves department, branch or team.',
    events: ['hrms.employee.transferred'],
    permissions: [PermissionKey.EMPLOYEES_VIEW],
    module: 'hrms',
  },
  {
    key: 'hrms.trigger.employee_offboarded',
    title: 'Employee offboarded',
    description: 'An employee leaves (resigned, terminated, retired).',
    events: ['hrms.employee.offboarded'],
    permissions: [PermissionKey.EMPLOYEES_VIEW],
    module: 'hrms',
  },
  {
    key: 'reports.trigger.schedule_delivered',
    title: 'Scheduled report sent',
    description: 'A scheduled report finished a delivery round.',
    events: ['report.scheduled.delivered'],
    permissions: [PermissionKey.REPORT_READ],
    module: 'reports',
  },
  {
    key: 'location.trigger.geofence_event',
    title: 'Geofence entered, left or dwelled',
    description:
      'A person with current location consent enters, leaves or stays at a place. Only ids reach the automation.',
    events: ['location.geofence_entry', 'location.geofence_exit', 'location.geofence_dwell'],
    permissions: [PermissionKey.LOCATION_INTEL_LIVE_VIEW],
    module: 'automation',
    integration: 'location_intelligence',
  },
  {
    key: 'billing.trigger.billing_alert',
    title: 'Billing alert',
    description:
      'Low balance, usage threshold, renewal or trial ending. Triggers only; it grants no spending authority.',
    events: ['billing.alert'],
    permissions: [PermissionKey.BILLING_VIEW],
    module: 'automation',
  },
];

function triggerOutputs(t: TriggerSpec): FieldSpec[] {
  const seen = new Set<string>();
  const out: FieldSpec[] = [];
  const add = (f: FieldSpec) => {
    if (!seen.has(f.name)) {
      seen.add(f.name);
      out.push(f);
    }
  };
  if (t.taskResource) TASK_TRIGGER_VARIABLES.forEach(add);
  for (const e of t.events) CONTRACT_BY_EVENT.get(e)?.variables.forEach((x) => add(x.spec));
  COMMON_VARS.forEach(add);
  return out;
}

export const TASK_CREATE_ACTION = 'tasks.action.create_task';
export const NOTIFY_MANAGERS_ACTION = 'departments.action.notify_managers';
export const DELIVER_REPORT_ACTION = 'reports.action.deliver_report';
export const MANAGER_ROLES = [
  'DEPARTMENT_MANAGER',
  'HEAD',
  'MANAGER',
  'REPORTING_MANAGER',
] as const;

const AUTOMATION = PermissionKey.AUTOMATION_MANAGE;

export function domainTriggerDescriptors(): CapabilityDescriptor[] {
  return DOMAIN_TRIGGERS.map((t) => ({
    kind: 'TRIGGER',
    key: t.key,
    version: 1,
    title: t.title,
    description: t.description,
    ownerModule: t.key.split('.')[0],
    inputs: [],
    outputs: triggerOutputs(t),
    sourceEvents: t.events,
    requires: {
      permissions: [AUTOMATION, ...t.permissions],
      module: t.module,
      ...(t.integration ? { integration: t.integration } : {}),
    },
    billing: RUN_METER,
    implementation: STUDIO,
  }));
}

const uuidOrVariable = (x: JsonValue | undefined) =>
  x === undefined ||
  x === null ||
  x === '' ||
  (typeof x === 'string' && (UUID.test(x) || /^\{\{[^{}]+\}\}$/.test(x.trim())));

/** Actions. `implemented` is false when the owning service is not deployed in this process. */
export function domainActionDescriptors(implemented: {
  tasks: boolean;
  notifications: boolean;
  reports: boolean;
}): CapabilityDescriptor[] {
  const state = (ok: boolean, reason: string) =>
    ok ? STUDIO : ({ state: 'NOT_IMPLEMENTED', reason } as const);
  return [
    {
      kind: 'ACTION',
      key: TASK_CREATE_ACTION,
      version: 1,
      title: 'Create a task',
      description:
        'Creates a task in a list through the normal task service: list access, assignee eligibility and project policy apply to the acting person.',
      ownerModule: 'tasks',
      inputs: [
        { name: 'taskListId', type: 'uuid', label: 'List', required: true, entity: 'task_list' },
        {
          name: 'title',
          type: 'string',
          label: 'Title',
          required: true,
          allowVariables: true,
          maxLength: 500,
        },
        {
          name: 'description',
          type: 'text',
          label: 'Description',
          allowVariables: true,
          maxLength: 4000,
        },
        { name: 'priority', type: 'enum', label: 'Priority', enum: TASK_PRIORITIES },
        { name: 'dueInHours', type: 'integer', label: 'Due in (hours)' },
        {
          name: 'assigneeId',
          type: 'string',
          label: 'Assignee (person or variable)',
          allowVariables: true,
          maxLength: 200,
        },
      ],
      outputs: [
        { name: 'taskId', type: 'uuid', label: 'New task' },
        { name: 'taskKey', type: 'string', label: 'New task key' },
      ],
      requires: { permissions: [AUTOMATION, PermissionKey.TASK_CREATE], module: 'automation' },
      billing: RUN_METER,
      implementation: state(implemented.tasks, 'Task service not deployed'),
      validateConfig: (c) => {
        const out: Array<{ path: string; message: string; code: string }> = [];
        if (
          c.dueInHours !== undefined &&
          c.dueInHours !== null &&
          (Number(c.dueInHours) < 1 || Number(c.dueInHours) > 24 * 365)
        ) {
          out.push({
            path: 'dueInHours',
            code: 'DUE_INVALID',
            message: 'Due in 1 hour to 1 year.',
          });
        }
        if (!uuidOrVariable(c.assigneeId))
          out.push({
            path: 'assigneeId',
            code: 'ASSIGNEE_INVALID',
            message: 'A person id or one {{variable}}.',
          });
        return out;
      },
    },
    {
      kind: 'ACTION',
      key: NOTIFY_MANAGERS_ACTION,
      version: 1,
      title: 'Notify managers (escalate)',
      description:
        "In-app notice to the department's current manager and heads and/or a person's reporting manager, resolved when the step runs. Inactive or removed managers are skipped.",
      ownerModule: 'departments',
      inputs: [
        {
          name: 'departmentId',
          type: 'string',
          label: 'Department (id or variable)',
          allowVariables: true,
          maxLength: 200,
        },
        {
          name: 'subjectUserId',
          type: 'string',
          label: 'Person whose reporting manager to notify',
          allowVariables: true,
          maxLength: 200,
        },
        { name: 'roles', type: 'enum[]', label: 'Who', enum: MANAGER_ROLES, required: true },
        {
          name: 'title',
          type: 'string',
          label: 'Title',
          required: true,
          allowVariables: true,
          maxLength: 200,
        },
        { name: 'message', type: 'text', label: 'Message', allowVariables: true, maxLength: 2000 },
      ],
      outputs: [
        { name: 'recipientCount', type: 'integer', label: 'Notified' },
        { name: 'recipientIds', type: 'uuid[]', label: 'Notified people' },
      ],
      recipients: {
        resolverKey: 'departments.recipients.managers',
        description: 'Active department managers/heads and reporting managers at execution time.',
      },
      requires: { permissions: [AUTOMATION, PermissionKey.DEPARTMENT_VIEW], module: 'automation' },
      billing: RUN_METER,
      implementation: state(implemented.notifications, 'Notification service not deployed'),
      validateConfig: (c) => {
        const out: Array<{ path: string; message: string; code: string }> = [];
        if (!uuidOrVariable(c.departmentId))
          out.push({
            path: 'departmentId',
            code: 'DEPARTMENT_INVALID',
            message: 'A department id or one {{variable}}.',
          });
        if (!uuidOrVariable(c.subjectUserId))
          out.push({
            path: 'subjectUserId',
            code: 'SUBJECT_INVALID',
            message: 'A person id or one {{variable}}.',
          });
        const roles = Array.isArray(c.roles) ? c.roles : [];
        if (roles.includes('REPORTING_MANAGER') && !c.subjectUserId)
          out.push({
            path: 'subjectUserId',
            code: 'SUBJECT_REQUIRED',
            message: 'Name the person whose reporting manager to notify.',
          });
        if (roles.some((r) => r !== 'REPORTING_MANAGER') && !c.departmentId)
          out.push({
            path: 'departmentId',
            code: 'DEPARTMENT_REQUIRED',
            message: 'Name the department.',
          });
        return out;
      },
    },
    {
      kind: 'ACTION',
      key: DELIVER_REPORT_ACTION,
      version: 1,
      title: 'Send a report',
      description:
        "Runs a saved report for each recipient within that person's own report access, then sends an in-app link. Recipients who lost access are skipped and listed.",
      ownerModule: 'reports',
      inputs: [
        { name: 'reportId', type: 'uuid', label: 'Report', required: true, entity: 'report' },
        { name: 'recipientUserIds', type: 'uuid[]', label: 'Recipients', entity: 'user' },
        {
          name: 'recipientFromTrigger',
          type: 'string',
          label: 'Also send to (variable)',
          allowVariables: true,
          maxLength: 200,
        },
      ],
      outputs: [
        { name: 'delivered', type: 'integer', label: 'Delivered' },
        { name: 'deliveredIds', type: 'uuid[]', label: 'Delivered to' },
        { name: 'refusedIds', type: 'uuid[]', label: 'Refused (no access)' },
      ],
      recipients: {
        resolverKey: 'reports.recipients.with_access',
        description:
          'Listed people who are active members and can run the report at delivery time.',
      },
      requires: { permissions: [AUTOMATION, PermissionKey.REPORT_MANAGE], module: 'reports' },
      billing: RUN_METER,
      implementation: state(implemented.reports, 'Report service not deployed'),
      validateConfig: (c) => {
        const ids = Array.isArray(c.recipientUserIds) ? c.recipientUserIds : [];
        if (!ids.length && !c.recipientFromTrigger)
          return [
            {
              path: 'recipientUserIds',
              code: 'RECIPIENTS_REQUIRED',
              message: 'Choose at least one recipient.',
            },
          ];
        if (ids.length > 50)
          return [
            {
              path: 'recipientUserIds',
              code: 'RECIPIENTS_TOO_MANY',
              message: 'At most 50 recipients.',
            },
          ];
        if (!uuidOrVariable(c.recipientFromTrigger))
          return [
            {
              path: 'recipientFromTrigger',
              code: 'RECIPIENT_INVALID',
              message: 'One {{variable}} holding a person id.',
            },
          ];
        return [];
      },
    },
  ];
}

// ---------------------------------------------------------------- module matrix

export type MatrixClassification =
  'INTERNAL' | 'NOTIFICATION' | 'PERSONAL_DATA' | 'FINANCIAL_SIGNAL';

export interface MatrixEntry {
  module: DomainModule;
  item: string;
  kind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  /** Registered capability key, when the item is implemented. */
  capabilityKey?: string;
  /** Producer or executor entry point. */
  service: string;
  classification: MatrixClassification;
  /** Who quotes and charges. RUN_METER = workflow run counted by MeteringService (`automation_runs`), never per step. */
  billingOwner: string;
  /** Present when the item is not available: the exact missing dependency. */
  deferred?: string;
}

const RUN_OWNER = 'MeteringService automation_runs (plan limit; no per-step charge)';

/** The Part 5 module capability matrix. Rows with `deferred` are never registered, so builders cannot publish them. */
export const MODULE_MATRIX: readonly MatrixEntry[] = [
  // tasks
  {
    module: 'tasks',
    item: 'Task created / status / priority / assignee / completed / reopened / comment',
    kind: 'TRIGGER',
    capabilityKey: 'tasks.trigger.task_created',
    service: 'TasksService.emitTaskEvent, TaskCompletionEngineService',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'tasks',
    item: 'Task becomes overdue (escalation)',
    kind: 'TRIGGER',
    capabilityKey: 'tasks.trigger.task_overdue',
    service: 'DomainPackService.sweepOverdueTasks → task.overdue',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'tasks',
    item: 'Task reassigned',
    kind: 'TRIGGER',
    capabilityKey: 'tasks.trigger.task_reassigned',
    service: 'TasksService (task.reassigned)',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'tasks',
    item: 'Task unblocked (dependency)',
    kind: 'TRIGGER',
    capabilityKey: 'tasks.trigger.dependency_unblocked',
    service: 'TaskCompletionEngineService (task.dependency.unblocked)',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'tasks',
    item: 'Create task',
    kind: 'ACTION',
    capabilityKey: TASK_CREATE_ACTION,
    service: 'TasksService.createTask',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'tasks',
    item: 'Assign (named person or least-loaded eligible department member) / status / priority / department / comment',
    kind: 'ACTION',
    capabilityKey: 'tasks.action.assign_user',
    service:
      'AutomationsService.runStudioAction → assertCanAssignTaskTargets, ProjectAccessService.getEligibleAssignees',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'tasks',
    item: 'Subtask created',
    kind: 'TRIGGER',
    service: 'TasksService.createSubtask',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
    deferred:
      'createSubtask records only task.updated on the parent; a typed task.subtask.created event is needed',
  },
  {
    module: 'tasks',
    item: 'Deadline changed',
    kind: 'TRIGGER',
    service: 'TasksService.updateTask',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
    deferred:
      'task.updated carries no typed previous/new due date; task.due_date.changed is declared but never recorded',
  },
  {
    module: 'tasks',
    item: 'Recurrence occurrence created',
    kind: 'TRIGGER',
    capabilityKey: 'tasks.trigger.task_created',
    service: 'TasksService.processDueRecurrences → task.created',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  // projects
  {
    module: 'projects',
    item: 'Project created / status changed / completed / member added',
    kind: 'TRIGGER',
    capabilityKey: 'projects.trigger.project_status_changed',
    service: 'ProjectsService, ProjectProgressService, ProjectCollaborationService',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'projects',
    item: 'Milestone completed',
    kind: 'TRIGGER',
    capabilityKey: 'projects.trigger.milestone_completed',
    service: 'ProjectCollaborationService (milestone.completed)',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'projects',
    item: 'Project updated (generic)',
    kind: 'TRIGGER',
    service: 'ProjectsService.update',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
    deferred: 'project.updated is declared but never recorded by ProjectsService',
  },
  // departments / teams
  {
    module: 'departments',
    item: 'Department member added / manager changed',
    kind: 'TRIGGER',
    capabilityKey: 'departments.trigger.member_added',
    service: 'DepartmentsService',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'departments',
    item: 'Notify / escalate to managers, heads, reporting manager',
    kind: 'ACTION',
    capabilityKey: NOTIFY_MANAGERS_ACTION,
    service: 'DomainPackService.resolveManagers → NotificationsService.createNotification (IN_APP)',
    classification: 'NOTIFICATION',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'departments',
    item: 'Team membership changes',
    kind: 'TRIGGER',
    service: 'TeamsService',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
    deferred: 'TeamsService records no outbox events for membership changes',
  },
  {
    module: 'departments',
    item: 'Custom-role recipients',
    kind: 'ACTION',
    service: 'AuthorizationService',
    classification: 'NOTIFICATION',
    billingOwner: RUN_OWNER,
    deferred:
      'No resolver lists members by custom role with scope; owner decision on custom-role addressing needed',
  },
  // attendance (registered by the HR module, Attendance 2.0)
  {
    module: 'attendance',
    item: 'Check-in/out, late/early, missed checkout/absence, overtime, shift starting soon, exceptions, regularization, period lifecycle',
    kind: 'TRIGGER',
    capabilityKey: 'attendance.late_or_early',
    service:
      'AttendanceService / AttendanceReconciliationService / AttendanceAutomationService (shift + workspace time zone)',
    classification: 'PERSONAL_DATA',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'attendance',
    item: 'Attendance notification / flag exception',
    kind: 'ACTION',
    capabilityKey: 'attendance.action.flag_exception',
    service: 'AttendanceAutomationService executors',
    classification: 'NOTIFICATION',
    billingOwner: 'attendance.central_wallet.v1 (paid channels; Part 6)',
  },
  // hrms
  {
    module: 'hrms',
    item: 'Probation ending, document expiring, onboarding overdue, performance deadline, celebrations',
    kind: 'TRIGGER',
    capabilityKey: 'hrms.probation_ending',
    service: 'HrmsAutomationService (registered by HRMS)',
    classification: 'PERSONAL_DATA',
    billingOwner: 'NONE',
  },
  {
    module: 'hrms',
    item: 'Employee transferred / offboarded',
    kind: 'TRIGGER',
    capabilityKey: 'hrms.trigger.employee_offboarded',
    service: 'HrmsEmployeesService',
    classification: 'PERSONAL_DATA',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'hrms',
    item: 'Leave request submitted / decided',
    kind: 'TRIGGER',
    service: 'HrmsLeaveService / LeaveService',
    classification: 'PERSONAL_DATA',
    billingOwner: RUN_OWNER,
    deferred: 'leave.requested / leave.decided go only to the notification engine, not the outbox',
  },
  // approvals
  {
    module: 'approvals',
    item: 'Requested / decided (final) / escalated / overdue / reminder',
    kind: 'TRIGGER',
    capabilityKey: 'approvals.trigger.decided',
    service:
      'ApprovalEngineService.notify (final decision, delegation and self-approval rules applied by the engine)',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'approvals',
    item: 'Wait for a task approval (approved / rejected / timeout)',
    kind: 'ACTION',
    capabilityKey: 'flow.wait_for_approval',
    service: 'AutomationRuntimeService.runWait (CAS: first of decision or timeout wins)',
    classification: 'INTERNAL',
    billingOwner: 'NONE',
  },
  // reports
  {
    module: 'reports',
    item: 'Scheduled report delivered',
    kind: 'TRIGGER',
    capabilityKey: 'reports.trigger.schedule_delivered',
    service: 'ReportsService.runScheduleNow',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'reports',
    item: 'Send a report (access rechecked per recipient at delivery)',
    kind: 'ACTION',
    capabilityKey: DELIVER_REPORT_ACTION,
    service: 'ReportsService.runReport (recipient scope) → NotificationsService.createNotification',
    classification: 'NOTIFICATION',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'reports',
    item: 'Email / WhatsApp report delivery',
    kind: 'ACTION',
    service: 'EmailService / IntellixService',
    classification: 'NOTIFICATION',
    billingOwner: 'CentralWalletService (Part 6)',
    deferred: 'Channel delivery and its metering are owned by Automation Studio Part 6',
  },
  // location
  {
    module: 'location',
    item: 'Geofence entry / exit / dwell',
    kind: 'TRIGGER',
    capabilityKey: 'location.trigger.geofence_event',
    service:
      'GeofenceService.event → location.geofence_* (ids only; consent rechecked at start and every step)',
    classification: 'PERSONAL_DATA',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'location',
    item: 'Field visit (task location) and gap exceptions',
    kind: 'TRIGGER',
    service: 'TaskLocationService / LocationOperationsService',
    classification: 'PERSONAL_DATA',
    billingOwner: RUN_OWNER,
    deferred:
      'Field-visit and gap events are recorded only as task.updated / notifications; typed outbox events needed',
  },
  // workspace
  {
    module: 'workspace',
    item: 'Member joined / role changed / ownership transferred',
    kind: 'TRIGGER',
    capabilityKey: 'workspace.trigger.member_joined',
    service: 'InvitationsService, WorkspacesService',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
  },
  {
    module: 'workspace',
    item: 'Workspace suspended',
    kind: 'TRIGGER',
    service: 'DirectoryService.setWorkspaceStatus',
    classification: 'INTERNAL',
    billingOwner: RUN_OWNER,
    deferred:
      'Suspension is audited, not evented; suspension stops every run instead (no new runs, steps fail ENTITLEMENT_REVOKED)',
  },
  // billing
  {
    module: 'billing',
    item: 'Low balance, usage threshold, renewal / trial ending',
    kind: 'TRIGGER',
    capabilityKey: 'billing.trigger.billing_alert',
    service: 'MeteringService.notifyOwner → billing.alert (deduplicated id)',
    classification: 'FINANCIAL_SIGNAL',
    billingOwner:
      'Trigger only: grants no spending authority; paid steps still need CentralWalletService',
  },
  {
    module: 'billing',
    item: 'Payment status (received / failed)',
    kind: 'TRIGGER',
    service: 'Payment webhooks / ModularBillingService',
    classification: 'FINANCIAL_SIGNAL',
    billingOwner: 'Trigger only',
    deferred:
      'Payment outcomes are not raised through MeteringService.notifyOwner or the outbox; an authoritative payment event is needed',
  },
];
