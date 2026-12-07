import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { CapabilityDescriptor, FieldSpec } from './capability-registry';
import {
  LEGACY_CONDITION_KEY,
  LEGACY_UNMAPPED_ACTION_KEY,
  LEGACY_UNMAPPED_TRIGGER_KEY,
} from './legacy-adapter';
import { JsonObject, JsonValue } from './workflow-definition';

/**
 * Capabilities owned by the automations module. Every IMPLEMENTED entry is executed today by
 * `AutomationsService.executeAction` (legacy rule engine); the descriptors describe that behaviour, they do not add
 * new behaviour.
 */
export const TASK_PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'] as const;

/** Fields the legacy condition evaluator reads (`AutomationsService.getTaskFieldValue`). */
export const LEGACY_CONDITION_FIELDS = [
  'priority',
  'status',
  'statusCategory',
  'departmentId',
  'title',
  'dueDate',
  'projectId',
  'taskListId',
  'ownerId',
  'createdBy',
] as const;
export const LEGACY_CONDITION_OPERATORS = [
  'EQUALS',
  'NOT_EQUALS',
  'CONTAINS',
  'DOES_NOT_CONTAIN',
  'IN',
  'NOT_IN',
  'IS_EMPTY',
  'IS_NOT_EMPTY',
] as const;

/** Notification channels an automation may request without a billing contract. WhatsApp is metered. */
export const FREE_NOTIFICATION_CHANNELS = ['IN_APP', 'EMAIL', 'WEB_PUSH', 'MOBILE_PUSH'] as const;
export const PAID_NOTIFICATION_CHANNELS = ['WHATSAPP'] as const;

export const TASK_TRIGGER_VARIABLES: FieldSpec[] = [
  { name: 'task.id', type: 'uuid', label: 'Task id' },
  { name: 'task.key', type: 'string', label: 'Task key' },
  { name: 'task.title', type: 'string', label: 'Task title' },
  { name: 'task.priority', type: 'enum', label: 'Priority', enum: TASK_PRIORITIES },
  { name: 'task.statusId', type: 'uuid', label: 'Status id' },
  { name: 'task.projectId', type: 'uuid', label: 'Project id' },
  { name: 'task.departmentId', type: 'uuid', label: 'Department id' },
  { name: 'task.dueDate', type: 'datetime', label: 'Due date' },
  { name: 'actor.id', type: 'uuid', label: 'Who caused the event' },
  { name: 'event.type', type: 'string', label: 'Event type' },
  { name: 'event.occurredAt', type: 'datetime', label: 'When it happened' },
];

const TRIGGER_OPTIONS: FieldSpec = {
  name: 'options',
  type: 'object',
  label: 'Trigger options',
  description:
    'Stored for compatibility. The classic rule engine does not filter on them (see KNOWN_ISSUES AUTO-005).',
};

const LEGACY_ENGINE = { state: 'IMPLEMENTED', executor: 'LEGACY_RULE_ENGINE' } as const;
const RUN_METER = { mode: 'RUN_METER', meterKey: 'automation_runs' } as const;

const trigger = (
  key: string,
  legacyType: string,
  event: string,
  title: string,
  description: string,
): CapabilityDescriptor => ({
  kind: 'TRIGGER',
  key: `tasks.trigger.${key}`,
  version: 1,
  title,
  description,
  ownerModule: 'automations',
  inputs: [TRIGGER_OPTIONS],
  outputs: TASK_TRIGGER_VARIABLES,
  sourceEvents: [event],
  requires: {
    permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_READ],
    module: 'automation',
  },
  billing: RUN_METER,
  implementation: LEGACY_ENGINE,
  legacyType,
});

const isObj = (v: JsonValue | undefined): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateConditionGroup(
  config: JsonObject,
): Array<{ path: string; message: string; code?: string }> {
  const problems: Array<{ path: string; message: string; code?: string }> = [];
  const list = Array.isArray(config.conditions) ? config.conditions : [];
  if (list.length > 40) problems.push({ path: 'conditions', message: 'At most 40 conditions.' });
  list.forEach((c, i) => {
    if (!isObj(c)) {
      problems.push({ path: `conditions[${i}]`, message: 'Each condition is an object.' });
      return;
    }
    if (!LEGACY_CONDITION_FIELDS.includes(c.field as (typeof LEGACY_CONDITION_FIELDS)[number])) {
      problems.push({
        path: `conditions[${i}].field`,
        code: 'CONDITION_FIELD_UNKNOWN',
        message: `Unknown field "${String(c.field)}".`,
      });
    }
    if (
      !LEGACY_CONDITION_OPERATORS.includes(
        c.operator as (typeof LEGACY_CONDITION_OPERATORS)[number],
      )
    ) {
      problems.push({
        path: `conditions[${i}].operator`,
        code: 'CONDITION_OPERATOR_UNKNOWN',
        message: `Unknown operator "${String(c.operator)}".`,
      });
    }
    const unknownKeys = Object.keys(c).filter((k) => !['field', 'operator', 'value'].includes(k));
    if (unknownKeys.length) {
      problems.push({
        path: `conditions[${i}]`,
        code: 'CONFIG_FIELD_UNKNOWN',
        message: `Unknown keys: ${unknownKeys.join(', ')}.`,
      });
    }
    if ((c.operator === 'IN' || c.operator === 'NOT_IN') && !Array.isArray(c.value)) {
      problems.push({
        path: `conditions[${i}].value`,
        code: 'CONDITION_VALUE_TYPE',
        message: 'IN and NOT_IN compare against a list.',
      });
    }
  });
  return problems;
}

export const CORE_AUTOMATION_CAPABILITIES: readonly CapabilityDescriptor[] = [
  trigger(
    'task_created',
    'TASK_CREATED',
    'task.created',
    'Task created',
    'A task is created in the workspace.',
  ),
  trigger(
    'task_status_changed',
    'TASK_STATUS_CHANGED',
    'task.status.changed',
    'Status changed',
    'A task moves to another status.',
  ),
  trigger(
    'task_priority_changed',
    'TASK_PRIORITY_CHANGED',
    'task.priority.changed',
    'Priority changed',
    'A task priority changes.',
  ),
  trigger(
    'task_assignee_added',
    'TASK_ASSIGNEE_ADDED',
    'task.assignee.added',
    'Assignee added',
    'Someone is assigned to a task.',
  ),
  trigger(
    'task_completed',
    'TASK_COMPLETED',
    'task.completed',
    'Task completed',
    'A task is completed.',
  ),
  trigger(
    'task_reopened',
    'TASK_REOPENED',
    'task.reopened',
    'Task reopened',
    'A completed task is reopened.',
  ),
  trigger(
    'comment_created',
    'COMMENT_CREATED',
    'comment.created',
    'Comment added',
    'Someone comments on a task.',
  ),
  {
    kind: 'CONDITION',
    key: LEGACY_CONDITION_KEY,
    version: 1,
    title: 'Task fields match',
    description: 'All (AND) or any (OR) of the field comparisons hold for the task.',
    ownerModule: 'automations',
    inputs: [
      {
        name: 'logicalOperator',
        type: 'enum',
        label: 'Match',
        enum: ['AND', 'OR'],
        required: true,
      },
      { name: 'conditions', type: 'object[]', label: 'Conditions' },
    ],
    outputs: [],
    requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
    billing: { mode: 'NONE' },
    implementation: LEGACY_ENGINE,
    legacyType: 'CONDITION_GROUP',
    validateConfig: validateConditionGroup,
  },
  {
    kind: 'ACTION',
    key: 'tasks.action.update_status',
    version: 1,
    title: 'Change status',
    description:
      'Moves the task to a status of this workspace. A Done status completes the task with all its checks.',
    ownerModule: 'automations',
    inputs: [
      { name: 'statusId', type: 'uuid', label: 'Status', required: true, entity: 'task_status' },
    ],
    outputs: [{ name: 'updatedStatus', type: 'uuid', label: 'New status id' }],
    requires: {
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_UPDATE],
      module: 'automation',
    },
    billing: RUN_METER,
    implementation: LEGACY_ENGINE,
    legacyType: 'UPDATE_TASK_STATUS',
  },
  {
    kind: 'ACTION',
    key: 'tasks.action.update_priority',
    version: 1,
    title: 'Change priority',
    description: 'Sets the task priority.',
    ownerModule: 'automations',
    inputs: [
      { name: 'priority', type: 'enum', label: 'Priority', required: true, enum: TASK_PRIORITIES },
    ],
    outputs: [
      { name: 'updatedPriority', type: 'enum', label: 'New priority', enum: TASK_PRIORITIES },
    ],
    requires: {
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_UPDATE],
      module: 'automation',
    },
    billing: RUN_METER,
    implementation: LEGACY_ENGINE,
    legacyType: 'UPDATE_TASK_PRIORITY',
  },
  {
    kind: 'ACTION',
    key: 'tasks.action.assign_user',
    version: 1,
    title: 'Assign someone',
    description:
      'Adds an assignee: a chosen member, or the least-loaded eligible member of a department (strategy ROUND_ROBIN).',
    ownerModule: 'automations',
    inputs: [
      { name: 'userId', type: 'uuid', label: 'Member', entity: 'user' },
      {
        name: 'userRef',
        type: 'string',
        label: 'Member from an earlier step (variable)',
        allowVariables: true,
        maxLength: 200,
        description: 'Studio only, e.g. {{nodes.suggest.userId}}. Re-checked like a chosen member.',
      },
      { name: 'strategy', type: 'enum', label: 'Strategy', enum: ['DIRECT', 'ROUND_ROBIN'] },
      { name: 'departmentId', type: 'uuid', label: 'Department', entity: 'department' },
    ],
    outputs: [{ name: 'assignedUserId', type: 'uuid', label: 'Assigned member' }],
    recipients: {
      resolverKey: 'automations.assignee.least_loaded_department_member',
      description:
        'Active internal department members the rule owner may assign, fewest open tasks first.',
    },
    requires: {
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_ASSIGN],
      module: 'automation',
    },
    billing: RUN_METER,
    implementation: LEGACY_ENGINE,
    legacyType: 'ASSIGN_USER',
    validateConfig: (c) => {
      if (c.strategy === 'ROUND_ROBIN') {
        return c.departmentId
          ? []
          : [
              {
                path: 'departmentId',
                code: 'CONFIG_FIELD_REQUIRED',
                message: 'Round robin needs a department.',
              },
            ];
      }
      return c.userId || c.userRef
        ? []
        : [{ path: 'userId', code: 'CONFIG_FIELD_REQUIRED', message: 'Choose who to assign.' }];
    },
  },
  {
    kind: 'ACTION',
    key: 'tasks.action.assign_department',
    version: 1,
    title: 'Set department',
    description: 'Sets the task department.',
    ownerModule: 'automations',
    inputs: [
      {
        name: 'departmentId',
        type: 'uuid',
        label: 'Department',
        required: true,
        entity: 'department',
      },
    ],
    outputs: [{ name: 'assignedDepartmentId', type: 'uuid', label: 'Department id' }],
    requires: {
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_UPDATE],
      module: 'automation',
    },
    billing: RUN_METER,
    implementation: LEGACY_ENGINE,
    legacyType: 'ASSIGN_DEPARTMENT',
  },
  {
    kind: 'ACTION',
    key: 'tasks.action.add_comment',
    version: 1,
    title: 'Add comment',
    description: 'Posts a comment on the task as the rule owner, marked as automated.',
    ownerModule: 'automations',
    inputs: [
      {
        name: 'content',
        type: 'text',
        label: 'Comment',
        required: true,
        allowVariables: true,
        maxLength: 5000,
      },
    ],
    outputs: [{ name: 'commentId', type: 'uuid', label: 'Comment id' }],
    requires: {
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.COMMENT_CREATE],
      module: 'automation',
    },
    billing: RUN_METER,
    implementation: LEGACY_ENGINE,
    legacyType: 'ADD_COMMENT',
  },
  {
    kind: 'ACTION',
    key: 'notifications.action.send_notification',
    version: 1,
    title: 'Send notification',
    description:
      'Sends a notification through the notification engine to the task audience or chosen members.',
    ownerModule: 'automations',
    inputs: [
      {
        name: 'eventKey',
        type: 'string',
        label: 'Notification event',
        entity: 'notification_event',
        maxLength: 120,
      },
      { name: 'message', type: 'text', label: 'Message', allowVariables: true, maxLength: 2000 },
      {
        name: 'body',
        type: 'text',
        label: 'Message (older field)',
        allowVariables: true,
        maxLength: 2000,
      },
      { name: 'recipientUserIds', type: 'uuid[]', label: 'Members', entity: 'user' },
      { name: 'recipientTypes', type: 'string[]', label: 'Recipient groups' },
      {
        name: 'channels',
        type: 'enum[]',
        label: 'Channels',
        enum: [...FREE_NOTIFICATION_CHANNELS, ...PAID_NOTIFICATION_CHANNELS],
      },
    ],
    outputs: [{ name: 'notificationDispatched', type: 'boolean', label: 'Sent' }],
    recipients: {
      resolverKey: 'notifications.recipients.event_audience',
      description:
        'The notification engine audience for the event, narrowed by members or recipient groups.',
    },
    requires: {
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_READ],
      module: 'automation',
    },
    billing: RUN_METER,
    implementation: LEGACY_ENGINE,
    legacyType: 'SEND_NOTIFICATION',
    validateConfig: (c) =>
      Array.isArray(c.channels) &&
      c.channels.some((ch) =>
        (PAID_NOTIFICATION_CHANNELS as readonly string[]).includes(String(ch)),
      )
        ? [
            {
              path: 'channels',
              code: 'BILLING_CONTRACT_MISSING',
              message:
                'WhatsApp delivery from automations stays off until its billing contract is approved.',
            },
          ]
        : [],
  },
  {
    kind: 'TRIGGER',
    key: LEGACY_UNMAPPED_TRIGGER_KEY,
    version: 1,
    title: 'Unsupported classic trigger',
    description:
      'Holds a classic rule trigger type that no capability provides, so the rule is kept as it was.',
    ownerModule: 'automations',
    inputs: [
      { name: 'legacyType', type: 'string', label: 'Classic trigger type', required: true },
      TRIGGER_OPTIONS,
    ],
    outputs: [],
    sourceEvents: ['legacy.unmapped'],
    requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
    billing: { mode: 'NONE' },
    implementation: {
      state: 'NOT_IMPLEMENTED',
      reason: 'The classic engine never matches this trigger type.',
    },
  },
  {
    kind: 'ACTION',
    key: LEGACY_UNMAPPED_ACTION_KEY,
    version: 1,
    title: 'Unsupported classic action',
    description:
      'Holds a classic rule action type that no capability provides. It fails visibly when run.',
    ownerModule: 'automations',
    inputs: [
      { name: 'legacyType', type: 'string', label: 'Classic action type', required: true },
      { name: 'legacyConfig', type: 'object', label: 'Classic settings' },
    ],
    outputs: [],
    requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
    billing: { mode: 'NONE' },
    implementation: { state: 'NOT_IMPLEMENTED', reason: 'No module provides this action.' },
  },
];
