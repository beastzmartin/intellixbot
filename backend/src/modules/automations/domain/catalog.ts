/**
 * Automation Studio catalog (DEC-301): the triggers, actions and fields a Quick Rule may use. The catalog is the
 * single source the API validates against and the editor renders from. An entry is AVAILABLE only when this codebase
 * has a working event source (trigger) or domain service (action) behind it; everything else is listed as
 * UNAVAILABLE with the reason, so the editor can show it without letting anyone pick it.
 */
import { PermissionKey } from '../../rbac/constants/permissions.constant';

export type FieldType =
  'text' | 'number' | 'date' | 'enum' | 'user' | 'users' | 'department' | 'project' | 'boolean';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  /** Fixed choices for `enum` fields */
  options?: Array<{ value: string; label: string }>;
  /** True when the event can say whether this field changed (enables "has changed") */
  changeTracked?: boolean;
}

export type Availability =
  { state: 'AVAILABLE' } | { state: 'UNAVAILABLE'; reason: string; requires?: string };

export interface TriggerDef {
  key: string;
  module: TriggerModule;
  label: string;
  /** How the summary says it: "When <phrase>" */
  phrase?: string;
  description: string;
  /** Domain events that start this trigger (empty for schedule and sweep triggers) */
  events: string[];
  /** How the trigger starts: a domain event, the schedule clock, or the due-date sweep */
  source: 'EVENT' | 'SCHEDULE' | 'SWEEP' | 'WEBHOOK';
  resourceType: 'task' | 'idea' | 'approval' | 'none';
  fields: FieldDef[];
  /** Permission the rule owner needs to read the resource the trigger is about */
  requires: PermissionKey[];
  /** Configuration the trigger itself needs (for example the schedule) */
  config?: 'SCHEDULE' | 'DUE_SOON' | 'WEBHOOK';
  /** Contributed by a registered integration (Part 2 registry) */
  integration?: string;
  availability: Availability;
}

export type TriggerModule =
  'Tasks' | 'Ideas' | 'Approvals' | 'Schedule' | 'CRM' | 'WhatsApp' | 'Commerce' | 'Integrations';
export type ActionModule =
  'Tasks' | 'Ideas' | 'Notifications' | 'Flow' | 'CRM' | 'WhatsApp' | 'Integrations';

export interface ActionParam {
  key: string;
  label: string;
  type:
    | 'text'
    | 'longtext'
    | 'number'
    | 'enum'
    | 'user'
    | 'users'
    | 'status'
    | 'department'
    | 'tasklist'
    | 'recipient'
    | 'duration'
    | 'date'
    | 'stringlist'
    | 'team'
    | 'channels'
    | 'whatsapp_sender'
    | 'whatsapp_template'
    | 'template_params'
    | 'url'
    | 'http_method'
    | 'headers'
    | 'credential'
    | 'json';
  required?: boolean;
  /** Variables like {{task.title}} may be used in this parameter */
  templated?: boolean;
  options?: Array<{ value: string; label: string }>;
  help?: string;
}

export interface ActionDef {
  key: string;
  module: ActionModule;
  label: string;
  description: string;
  params: ActionParam[];
  /** The action works on the trigger's task, so the trigger must be about a task */
  needsTask?: boolean;
  needsIdea?: boolean;
  /** Outputs later actions may reference as {{steps.<actionId>.<key>}} */
  outputs?: FieldDef[];
  /** Permissions the rule owner needs at run time, re-checked before every execution */
  requires: PermissionKey[];
  availability: Availability;
}

export const PRIORITY_OPTIONS = [
  { value: 'URGENT', label: 'Urgent' },
  { value: 'HIGH', label: 'High' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'LOW', label: 'Low' },
  { value: 'NONE', label: 'None' },
];
const STATUS_CATEGORY_OPTIONS = [
  { value: 'NOT_STARTED', label: 'Not started' },
  { value: 'ACTIVE', label: 'In progress' },
  { value: 'DONE', label: 'Done' },
  { value: 'CANCELLED', label: 'Cancelled' },
];
const IDEA_STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'EXPLORING', label: 'Exploring' },
  { value: 'PLANNED', label: 'Planned' },
  { value: 'CONVERTED', label: 'Converted' },
  { value: 'ARCHIVED', label: 'Archived' },
];

export const TASK_FIELDS: FieldDef[] = [
  { key: 'task.title', label: 'Task title', type: 'text', changeTracked: true },
  { key: 'task.key', label: 'Task key', type: 'text' },
  {
    key: 'task.priority',
    label: 'Priority',
    type: 'enum',
    options: PRIORITY_OPTIONS,
    changeTracked: true,
  },
  { key: 'task.status', label: 'Status', type: 'text', changeTracked: true },
  {
    key: 'task.statusCategory',
    label: 'Status group',
    type: 'enum',
    options: STATUS_CATEGORY_OPTIONS,
    changeTracked: true,
  },
  { key: 'task.dueDate', label: 'Due date', type: 'date', changeTracked: true },
  { key: 'task.startDate', label: 'Start date', type: 'date' },
  { key: 'task.assigneeIds', label: 'Assignees', type: 'users', changeTracked: true },
  { key: 'task.creatorId', label: 'Created by', type: 'user' },
  { key: 'task.departmentId', label: 'Department', type: 'department', changeTracked: true },
  { key: 'task.projectId', label: 'Project', type: 'project' },
  { key: 'task.isSubtask', label: 'Is a subtask', type: 'boolean' },
];
export const IDEA_FIELDS: FieldDef[] = [
  { key: 'idea.title', label: 'Idea title', type: 'text' },
  { key: 'idea.status', label: 'Idea status', type: 'enum', options: IDEA_STATUS_OPTIONS },
  { key: 'idea.stage', label: 'Stage', type: 'text' },
  { key: 'idea.priority', label: 'Priority', type: 'enum', options: PRIORITY_OPTIONS },
  { key: 'idea.category', label: 'Category', type: 'text' },
  { key: 'idea.authorId', label: 'Author', type: 'user' },
  { key: 'idea.departmentId', label: 'Department', type: 'department' },
];
export const APPROVAL_FIELDS: FieldDef[] = [
  { key: 'approval.title', label: 'Approval title', type: 'text' },
  { key: 'approval.module', label: 'Approval for', type: 'text' },
  { key: 'approval.requesterId', label: 'Requested by', type: 'user' },
  { key: 'approval.taskId', label: 'Related task', type: 'text' },
];
export const TIME_FIELDS: FieldDef[] = [
  {
    key: 'time.weekday',
    label: 'Day of week',
    type: 'enum',
    options: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
      (d) => ({ value: d.toUpperCase(), label: d }),
    ),
  },
  { key: 'time.date', label: 'Date', type: 'date' },
];

const ok: Availability = { state: 'AVAILABLE' };
const missing = (requires: string, reason: string): Availability => ({
  state: 'UNAVAILABLE',
  requires,
  reason,
});
const NO_CRM = missing(
  'IntellixAPI CRM',
  'Contacts and leads are not part of Intellix.Bot. They arrive with the IntellixAPI integration.',
);
const NO_WA = missing(
  'IntellixAPI WhatsApp',
  'WhatsApp conversations are not part of Intellix.Bot. They arrive with the IntellixAPI integration.',
);
const NO_COMMERCE = missing(
  'Commerce integration',
  'Orders, carts and payments are not part of Intellix.Bot.',
);

const TASK_READ = [PermissionKey.TASK_READ];
const t = (key: string, label: string, description: string, events: string[]): TriggerDef => ({
  key,
  module: 'Tasks',
  label,
  description,
  events,
  source: 'EVENT',
  resourceType: 'task',
  fields: TASK_FIELDS,
  requires: TASK_READ,
  availability: ok,
});
const unavailableTrigger = (
  key: string,
  module: TriggerModule,
  label: string,
  availability: Availability,
): TriggerDef => ({
  key,
  module,
  label,
  description: label,
  events: [],
  source: 'EVENT',
  resourceType: 'none',
  fields: [],
  requires: [],
  availability,
});

export const TRIGGERS: TriggerDef[] = [
  t('task.created', 'Task created', 'A task or subtask is created.', ['task.created']),
  t('task.assigned', 'Task assigned', 'Someone is added as an assignee.', ['task.assignee.added']),
  t('task.status_changed', 'Task status changed', 'A task moves to another status.', [
    'task.status.changed',
  ]),
  t('task.completed', 'Task completed', 'A task is marked done.', ['task.completed']),
  t('task.priority_changed', 'Task priority changed', 'The priority of a task changes.', [
    'task.updated:priority',
  ]),
  t('task.due_date_changed', 'Task due date changed', 'The due date of a task changes.', [
    'task.updated:dueDate',
  ]),
  {
    key: 'task.overdue',
    module: 'Tasks',
    label: 'Task overdue',
    description:
      'An open task passes its due date. Checked every 15 minutes, once per task per day.',
    events: [],
    source: 'SWEEP',
    resourceType: 'task',
    fields: TASK_FIELDS,
    requires: TASK_READ,
    availability: ok,
  },
  {
    key: 'task.due_soon',
    module: 'Tasks',
    label: 'Task due soon',
    description: 'An open task is due within the hours you choose. Once per task per due date.',
    events: [],
    source: 'SWEEP',
    resourceType: 'task',
    fields: TASK_FIELDS,
    requires: TASK_READ,
    config: 'DUE_SOON',
    availability: ok,
  },
  {
    key: 'idea.created',
    module: 'Ideas',
    label: 'Idea created',
    description: 'A workspace idea is created. Private ideas never start rules.',
    events: ['idea.changed:CREATED'],
    source: 'EVENT',
    resourceType: 'idea',
    fields: IDEA_FIELDS,
    requires: [PermissionKey.IDEA_READ],
    availability: ok,
  },
  {
    key: 'idea.status_changed',
    module: 'Ideas',
    label: 'Idea moved',
    description: 'An idea moves to another stage or status.',
    events: ['idea.changed:MOVED'],
    source: 'EVENT',
    resourceType: 'idea',
    fields: IDEA_FIELDS,
    requires: [PermissionKey.IDEA_READ],
    availability: ok,
  },
  {
    key: 'idea.converted',
    module: 'Ideas',
    label: 'Idea turned into a task',
    description: 'An idea is converted into a task.',
    events: ['idea.changed:CONVERTED'],
    source: 'EVENT',
    resourceType: 'idea',
    fields: IDEA_FIELDS,
    requires: [PermissionKey.IDEA_READ],
    availability: ok,
  },
  {
    key: 'approval.requested',
    module: 'Approvals',
    label: 'Approval requested',
    description: 'Something is submitted for approval.',
    events: ['approval.requested'],
    source: 'EVENT',
    resourceType: 'approval',
    fields: APPROVAL_FIELDS,
    requires: [PermissionKey.APPROVAL_READ],
    availability: ok,
  },
  {
    key: 'approval.approved',
    module: 'Approvals',
    label: 'Approval approved',
    description: 'An approval request is fully approved.',
    events: ['approval.approved'],
    source: 'EVENT',
    resourceType: 'approval',
    fields: APPROVAL_FIELDS,
    requires: [PermissionKey.APPROVAL_READ],
    availability: ok,
  },
  {
    key: 'approval.rejected',
    module: 'Approvals',
    label: 'Approval rejected',
    description: 'An approval request is rejected.',
    events: ['approval.rejected'],
    source: 'EVENT',
    resourceType: 'approval',
    fields: APPROVAL_FIELDS,
    requires: [PermissionKey.APPROVAL_READ],
    availability: ok,
  },
  {
    key: 'schedule',
    module: 'Schedule',
    label: 'On a schedule',
    description:
      'Once at a date and time, or every day, week or month, in the workspace time zone.',
    events: [],
    source: 'SCHEDULE',
    resourceType: 'none',
    fields: TIME_FIELDS,
    requires: [],
    config: 'SCHEDULE',
    availability: ok,
  },
  {
    key: 'webhook.received',
    module: 'Integrations',
    label: 'Incoming webhook',
    description:
      'Another system calls a signed URL. You describe the fields it sends; anything else is refused.',
    events: [],
    source: 'WEBHOOK',
    resourceType: 'none',
    fields: [],
    requires: [],
    config: 'WEBHOOK',
    availability: ok,
  },
  unavailableTrigger('crm.contact_created', 'CRM', 'Contact created', NO_CRM),
  unavailableTrigger('crm.contact_updated', 'CRM', 'Contact updated', NO_CRM),
  unavailableTrigger('crm.tag_changed', 'CRM', 'Tag added or removed', NO_CRM),
  unavailableTrigger('crm.segment_joined', 'CRM', 'Contact added to a segment', NO_CRM),
  unavailableTrigger('crm.lead_assigned', 'CRM', 'Lead assigned', NO_CRM),
  unavailableTrigger('crm.lead_status_changed', 'CRM', 'Lead status changed', NO_CRM),
  unavailableTrigger('wa.message_received', 'WhatsApp', 'Incoming message received', NO_WA),
  unavailableTrigger('wa.conversation_started', 'WhatsApp', 'New conversation started', NO_WA),
  unavailableTrigger('wa.conversation_assigned', 'WhatsApp', 'Conversation assigned', NO_WA),
  unavailableTrigger('wa.conversation_resolved', 'WhatsApp', 'Conversation resolved', NO_WA),
  unavailableTrigger('wa.delivery_failed', 'WhatsApp', 'Message delivery failed', NO_WA),
  unavailableTrigger('wa.keyword', 'WhatsApp', 'Keyword detected', NO_WA),
  unavailableTrigger('commerce.order_created', 'Commerce', 'Order created', NO_COMMERCE),
  unavailableTrigger(
    'commerce.order_status_changed',
    'Commerce',
    'Order status changed',
    NO_COMMERCE,
  ),
  unavailableTrigger('commerce.payment_completed', 'Commerce', 'Payment completed', NO_COMMERCE),
  unavailableTrigger('commerce.cart_abandoned', 'Commerce', 'Cart abandoned', NO_COMMERCE),
];

const RECIPIENT_HELP = 'Who receives it. People are resolved when the action runs.';
export const RECIPIENT_OPTIONS = [
  { value: 'TASK_ASSIGNEES', label: 'Task assignees' },
  { value: 'TASK_CREATOR', label: 'Task creator' },
  { value: 'DEPARTMENT_MANAGER', label: 'Department manager' },
  { value: 'IDEA_AUTHOR', label: 'Idea author' },
  { value: 'APPROVAL_REQUESTER', label: 'Approval requester' },
  { value: 'APPROVERS', label: 'Current approvers' },
  { value: 'PROJECT_MANAGER', label: 'Project manager' },
  { value: 'RULE_OWNER', label: 'Rule owner' },
  { value: 'USERS', label: 'Specific people' },
  { value: 'TEAM', label: 'A whole team' },
];
const CHANNEL_OPTIONS = [
  { value: 'IN_APP', label: 'In-app' },
  { value: 'PUSH', label: 'Push (mobile and browser)' },
];
const PRIORITY_NOTIFY = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Normal' },
  { value: 'HIGH', label: 'High' },
  { value: 'URGENT', label: 'Urgent' },
];
const recipientParams = (): ActionParam[] => [
  {
    key: 'recipient',
    label: 'Send to',
    type: 'recipient',
    required: true,
    options: RECIPIENT_OPTIONS,
    help: RECIPIENT_HELP,
  },
  { key: 'userIds', label: 'People', type: 'users', help: 'Only for "Specific people"' },
  {
    key: 'teamId',
    label: 'Team',
    type: 'team',
    help: 'Only for "A whole team". Needs the messaging permission; you see who is in it before publishing.',
  },
];

const action = (
  d: Omit<ActionDef, 'availability'> & { availability?: Availability },
): ActionDef => ({ availability: ok, ...d });
const unavailableAction = (
  key: string,
  module: ActionModule,
  label: string,
  availability: Availability,
): ActionDef => ({
  key,
  module,
  label,
  description: label,
  params: [],
  requires: [],
  availability,
});

export const ACTIONS: ActionDef[] = [
  action({
    key: 'task.create',
    module: 'Tasks',
    label: 'Create task',
    description: 'Creates a new task in a task list.',
    params: [
      { key: 'taskListId', label: 'Task list', type: 'tasklist', required: true },
      { key: 'title', label: 'Title', type: 'text', required: true, templated: true },
      { key: 'description', label: 'Description', type: 'longtext', templated: true },
      { key: 'priority', label: 'Priority', type: 'enum', options: PRIORITY_OPTIONS },
      { key: 'assigneeIds', label: 'Assign to', type: 'users' },
      { key: 'dueInDays', label: 'Due in (days)', type: 'number' },
    ],
    outputs: [
      { key: 'taskId', label: 'New task ID', type: 'text' },
      { key: 'taskKey', label: 'New task key', type: 'text' },
    ],
    requires: [PermissionKey.TASK_CREATE],
  }),
  action({
    key: 'task.create_subtask',
    module: 'Tasks',
    label: 'Create subtask',
    description: 'Adds a subtask under the task that started the rule.',
    needsTask: true,
    params: [
      { key: 'title', label: 'Title', type: 'text', required: true, templated: true },
      { key: 'assigneeIds', label: 'Assign to', type: 'users' },
    ],
    outputs: [{ key: 'taskId', label: 'New subtask ID', type: 'text' }],
    requires: [PermissionKey.TASK_CREATE],
  }),
  action({
    key: 'task.set_status',
    module: 'Tasks',
    label: 'Change status',
    description: 'Moves the task to a status.',
    needsTask: true,
    params: [{ key: 'statusId', label: 'Status', type: 'status', required: true }],
    requires: [PermissionKey.TASK_UPDATE],
  }),
  action({
    key: 'task.set_priority',
    module: 'Tasks',
    label: 'Change priority',
    description: 'Sets the priority of the task.',
    needsTask: true,
    params: [
      {
        key: 'priority',
        label: 'Priority',
        type: 'enum',
        options: PRIORITY_OPTIONS,
        required: true,
      },
    ],
    requires: [PermissionKey.TASK_UPDATE],
  }),
  action({
    key: 'task.assign',
    module: 'Tasks',
    label: 'Assign task',
    description: 'Adds people as assignees, or replaces the assignees.',
    needsTask: true,
    params: [
      { key: 'userIds', label: 'People', type: 'users', required: true },
      {
        key: 'mode',
        label: 'How',
        type: 'enum',
        options: [
          { value: 'ADD', label: 'Add to current assignees' },
          { value: 'REPLACE', label: 'Replace current assignees' },
        ],
      },
    ],
    requires: [PermissionKey.TASK_ASSIGN],
  }),
  action({
    key: 'task.set_due_date',
    module: 'Tasks',
    label: 'Change due date',
    description: 'Sets the due date a number of days from now.',
    needsTask: true,
    params: [{ key: 'daysFromNow', label: 'Days from now', type: 'number', required: true }],
    requires: [PermissionKey.TASK_UPDATE],
  }),
  action({
    key: 'task.add_comment',
    module: 'Tasks',
    label: 'Add comment',
    description: 'Posts a comment on the task as the rule owner.',
    needsTask: true,
    params: [
      { key: 'content', label: 'Comment', type: 'longtext', required: true, templated: true },
    ],
    requires: [PermissionKey.COMMENT_CREATE],
  }),
  action({
    key: 'task.add_checklist',
    module: 'Tasks',
    label: 'Add checklist',
    description: 'Adds a checklist with items to the task.',
    needsTask: true,
    params: [
      { key: 'title', label: 'Checklist name', type: 'text', required: true, templated: true },
      {
        key: 'items',
        label: 'Items',
        type: 'stringlist',
        required: true,
        help: 'One item per line',
      },
    ],
    requires: [PermissionKey.TASK_UPDATE],
  }),
  action({
    key: 'idea.create',
    module: 'Ideas',
    label: 'Create idea',
    description: 'Creates a workspace idea.',
    params: [
      { key: 'title', label: 'Title', type: 'text', required: true, templated: true },
      { key: 'description', label: 'Description', type: 'longtext', templated: true },
    ],
    outputs: [{ key: 'ideaId', label: 'New idea ID', type: 'text' }],
    requires: [PermissionKey.IDEA_CREATE],
  }),
  action({
    key: 'notify.in_app',
    module: 'Notifications',
    label: 'Send notification',
    description:
      "In-app, and push if you choose. Each person's notification settings are respected.",
    params: [
      ...recipientParams(),
      { key: 'title', label: 'Title', type: 'text', required: true, templated: true },
      { key: 'message', label: 'Message', type: 'longtext', required: true, templated: true },
      {
        key: 'channels',
        label: 'Channels',
        type: 'channels',
        options: CHANNEL_OPTIONS,
        help: 'In-app is always on.',
      },
      { key: 'priority', label: 'Priority', type: 'enum', options: PRIORITY_NOTIFY },
      {
        key: 'link',
        label: 'Link (optional)',
        type: 'text',
        templated: true,
        help: 'Where the notification opens. Defaults to the task, idea or approval.',
      },
    ],
    outputs: [{ key: 'recipients', label: 'People notified', type: 'number' }],
    requires: [],
  }),
  action({
    key: 'notify.email',
    module: 'Notifications',
    label: 'Send email',
    description:
      "Sent through the workspace's own email connection (Integrations → Email). Automations never use the platform mail sender.",
    params: [
      ...recipientParams(),
      { key: 'subject', label: 'Subject', type: 'text', required: true, templated: true },
      { key: 'message', label: 'Message', type: 'longtext', required: true, templated: true },
      { key: 'link', label: 'Link (optional)', type: 'text', templated: true },
    ],
    outputs: [{ key: 'recipients', label: 'People emailed', type: 'number' }],
    requires: [PermissionKey.AUTOMATION_MESSAGING],
  }),
  action({
    key: 'notify.whatsapp',
    module: 'Notifications',
    label: 'Send WhatsApp template',
    description:
      "An approved template from the workspace's own WhatsApp Business number (Integrations → WhatsApp). People who opted out are skipped.",
    params: [
      { key: 'connectionId', label: 'Sender number', type: 'whatsapp_sender', required: true },
      { key: 'template', label: 'Approved template', type: 'whatsapp_template', required: true },
      {
        key: 'params',
        label: 'Template values',
        type: 'template_params',
        help: 'One value per {{n}} in the template: a value from the rule or fixed text, with an optional fallback.',
      },
      ...recipientParams(),
    ],
    outputs: [{ key: 'recipients', label: 'People messaged', type: 'number' }],
    requires: [PermissionKey.AUTOMATION_MESSAGING],
  }),
  action({
    key: 'webhook.send',
    module: 'Integrations',
    label: 'Call a webhook',
    description:
      'Sends JSON to an HTTPS address on the public internet. Private and internal addresses are refused.',
    params: [
      { key: 'url', label: 'URL', type: 'url', required: true, help: 'https:// only.' },
      {
        key: 'method',
        label: 'Method',
        type: 'http_method',
        required: true,
        options: ['POST', 'PUT', 'PATCH', 'GET'].map((m) => ({ value: m, label: m })),
      },
      {
        key: 'credentialId',
        label: 'Credential (optional)',
        type: 'credential',
        help: 'Stored encrypted; never shown again.',
      },
      {
        key: 'headers',
        label: 'Extra headers (optional)',
        type: 'headers',
        help: 'Not for secrets: use a credential.',
      },
      {
        key: 'body',
        label: 'JSON body',
        type: 'json',
        templated: true,
        help: 'Values like {{task.title}} are filled in and JSON-escaped.',
      },
      {
        key: 'responsePath',
        label: 'Keep from the response (optional)',
        type: 'text',
        help: 'A field path such as data.id; later actions can use it.',
      },
    ],
    outputs: [
      { key: 'status', label: 'HTTP status', type: 'number' },
      { key: 'value', label: 'Value from the response', type: 'text' },
    ],
    requires: [PermissionKey.AUTOMATION_MESSAGING],
  }),
  action({
    key: 'flow.wait',
    module: 'Flow',
    label: 'Wait',
    description:
      'Pauses this run before the next action. The rule must still be on when it resumes.',
    params: [{ key: 'minutes', label: 'Wait (minutes)', type: 'duration', required: true }],
    requires: [],
  }),
  action({
    key: 'flow.stop',
    module: 'Flow',
    label: 'Stop',
    description: 'Ends the run here. Later actions are skipped.',
    params: [],
    requires: [],
  }),
  unavailableAction('wa.send_template', 'WhatsApp', 'Send approved WhatsApp template', NO_WA),
  unavailableAction('wa.send_session', 'WhatsApp', 'Send session message', NO_WA),
  unavailableAction('wa.assign_conversation', 'WhatsApp', 'Assign conversation', NO_WA),
  unavailableAction('crm.update_contact', 'CRM', 'Update contact', NO_CRM),
  unavailableAction('crm.add_tag', 'CRM', 'Add or remove tag', NO_CRM),
  unavailableAction('crm.assign_contact', 'CRM', 'Assign contact to agent', NO_CRM),
  unavailableAction('crm.update_lead_status', 'CRM', 'Update lead status', NO_CRM),
];

const PHRASES: Record<string, string> = {
  'task.created': 'a task is created',
  'task.assigned': 'a task is assigned',
  'task.status_changed': "a task's status changes",
  'task.completed': 'a task is completed',
  'task.priority_changed': "a task's priority changes",
  'task.due_date_changed': "a task's due date changes",
  'task.overdue': 'a task is overdue',
  'task.due_soon': 'a task is due soon',
  'idea.created': 'an idea is created',
  'idea.status_changed': 'an idea moves',
  'idea.converted': 'an idea becomes a task',
  'approval.requested': 'approval is requested',
  'approval.approved': 'an approval is approved',
  'approval.rejected': 'an approval is rejected',
  schedule: 'the schedule fires',
  'webhook.received': 'the webhook is called',
};
for (const t of TRIGGERS) t.phrase = PHRASES[t.key];

export const triggerByKey = new Map(TRIGGERS.map((x) => [x.key, x]));
export const actionByKey = new Map(ACTIONS.map((x) => [x.key, x]));

/** Operators each field type allows. The editor shows only these, and the API rejects anything else. */
export const OPERATORS_BY_TYPE: Record<FieldType, string[]> = {
  text: [
    'EQUALS',
    'NOT_EQUALS',
    'CONTAINS',
    'NOT_CONTAINS',
    'STARTS_WITH',
    'ENDS_WITH',
    'IS_EMPTY',
    'IS_NOT_EMPTY',
    'ANY_OF',
    'NONE_OF',
  ],
  number: [
    'EQUALS',
    'NOT_EQUALS',
    'GREATER_THAN',
    'LESS_THAN',
    'BETWEEN',
    'IS_EMPTY',
    'IS_NOT_EMPTY',
  ],
  date: [
    'BEFORE',
    'AFTER',
    'BETWEEN',
    'WITHIN_NEXT_DAYS',
    'WITHIN_LAST_DAYS',
    'IS_EMPTY',
    'IS_NOT_EMPTY',
  ],
  enum: ['EQUALS', 'NOT_EQUALS', 'ANY_OF', 'NONE_OF'],
  user: ['EQUALS', 'NOT_EQUALS', 'ANY_OF', 'NONE_OF', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  users: ['CONTAINS', 'NOT_CONTAINS', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  department: ['EQUALS', 'NOT_EQUALS', 'ANY_OF', 'NONE_OF', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  project: ['EQUALS', 'NOT_EQUALS', 'ANY_OF', 'NONE_OF', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  boolean: ['IS_TRUE', 'IS_FALSE'],
};
/** "Has changed" is allowed on any field the event marks as changed. */
export const CHANGED_OPERATOR = 'HAS_CHANGED';

export const OPERATOR_LABELS: Record<string, string> = {
  EQUALS: 'is',
  NOT_EQUALS: 'is not',
  CONTAINS: 'contains',
  NOT_CONTAINS: 'does not contain',
  STARTS_WITH: 'starts with',
  ENDS_WITH: 'ends with',
  GREATER_THAN: 'is greater than',
  LESS_THAN: 'is less than',
  BETWEEN: 'is between',
  IS_EMPTY: 'is empty',
  IS_NOT_EMPTY: 'is not empty',
  ANY_OF: 'is any of',
  NONE_OF: 'is none of',
  HAS_CHANGED: 'has changed',
  BEFORE: 'is before',
  AFTER: 'is after',
  WITHIN_NEXT_DAYS: 'is within the next',
  WITHIN_LAST_DAYS: 'is within the last',
  IS_TRUE: 'is yes',
  IS_FALSE: 'is no',
};

/** Public catalog shape for the API (no functions, stable order). */
export function catalogView() {
  return {
    triggers: TRIGGERS.map(({ events: _e, ...rest }) => rest),
    actions: ACTIONS,
    operatorsByType: OPERATORS_BY_TYPE,
    operatorLabels: OPERATOR_LABELS,
    changedOperator: CHANGED_OPERATOR,
  };
}
