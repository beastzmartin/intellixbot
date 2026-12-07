import { DEFAULT_SETTINGS, RuleDefinition } from './definition';

/**
 * Starter rules. Using one creates an editable, switched-off draft; nothing runs until someone publishes and turns
 * it on. `needs` lists what the person still has to choose (for example a task list).
 */
export interface RuleExample {
  id: string;
  name: string;
  description: string;
  category: 'Tasks' | 'Ideas' | 'Approvals' | 'Schedule';
  needs: string[];
  definition: RuleDefinition;
}

const settings = { ...DEFAULT_SETTINGS };
const notify = (id: string, recipient: string, title: string, message: string) => ({ id, key: 'notify.in_app', config: { recipient, title, message } });

export const EXAMPLES: RuleExample[] = [
  {
    id: 'overdue-high-priority',
    name: 'Overdue high-priority task → alert department manager',
    description: 'When a high or urgent task passes its due date, the manager of its department gets an in-app alert.',
    category: 'Tasks',
    needs: [],
    definition: {
      trigger: { key: 'task.overdue' },
      conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.priority', operator: 'ANY_OF', value: ['HIGH', 'URGENT'] }] },
      actions: [notify('a1', 'DEPARTMENT_MANAGER', 'Overdue: {{task.title}}', '{{task.key}} was due {{task.dueDate}} and is still open. Assignees: {{task.assigneeNames}}.')],
      settings,
    },
  },
  {
    id: 'new-task-checklist',
    name: 'New task → add standard checklist',
    description: 'Every new task (not subtasks) gets a short definition-of-done checklist.',
    category: 'Tasks',
    needs: [],
    definition: {
      trigger: { key: 'task.created' },
      conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.isSubtask', operator: 'IS_FALSE' }] },
      actions: [{ id: 'a1', key: 'task.add_checklist', config: { title: 'Definition of done', items: ['Requirements confirmed', 'Work reviewed', 'Stakeholders informed'] } }],
      settings,
    },
  },
  {
    id: 'completed-notify-creator',
    name: 'Task completed → notify the creator',
    description: 'Tells the person who created a task that it is done.',
    category: 'Tasks',
    needs: [],
    definition: {
      trigger: { key: 'task.completed' },
      conditions: { match: 'ALL', items: [] },
      actions: [notify('a1', 'TASK_CREATOR', 'Done: {{task.title}}', '{{task.key}} was completed.')],
      settings,
    },
  },
  {
    id: 'due-soon-remind',
    name: 'Task due soon → remind assignees',
    description: 'One reminder to the assignees a day before the due date.',
    category: 'Tasks',
    needs: [],
    definition: {
      trigger: { key: 'task.due_soon', config: { dueSoonHours: 24 } },
      conditions: { match: 'ALL', items: [] },
      actions: [notify('a1', 'TASK_ASSIGNEES', 'Due soon: {{task.title}}', '{{task.key}} is due {{task.dueDate}}.')],
      settings,
    },
  },
  {
    id: 'urgent-task-due-tomorrow',
    name: 'Urgent task created → due tomorrow and alert assignees',
    description: 'Urgent tasks without a due date get one for tomorrow, and the assignees are told.',
    category: 'Tasks',
    needs: [],
    definition: {
      trigger: { key: 'task.created' },
      conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.priority', operator: 'EQUALS', value: 'URGENT' }, { id: 'c2', field: 'task.dueDate', operator: 'IS_EMPTY' }] },
      actions: [
        { id: 'a1', key: 'task.set_due_date', config: { daysFromNow: 1 } },
        notify('a2', 'TASK_ASSIGNEES', 'Urgent: {{task.title}}', '{{task.key}} is urgent and due tomorrow.'),
      ],
      settings,
    },
  },
  {
    id: 'approval-approved-notify',
    name: 'Approval approved → tell the requester',
    description: 'The person who asked for approval hears as soon as it is approved.',
    category: 'Approvals',
    needs: [],
    definition: {
      trigger: { key: 'approval.approved' },
      conditions: { match: 'ALL', items: [] },
      actions: [notify('a1', 'APPROVAL_REQUESTER', 'Approved: {{approval.title}}', 'Your request was approved.')],
      settings,
    },
  },
  {
    id: 'idea-created-owner',
    name: 'New idea → notify me',
    description: 'You get an in-app notification for each new workspace idea.',
    category: 'Ideas',
    needs: [],
    definition: {
      trigger: { key: 'idea.created' },
      conditions: { match: 'ALL', items: [] },
      actions: [notify('a1', 'RULE_OWNER', 'New idea: {{idea.title}}', '{{idea.authorName}} shared a new idea.')],
      settings,
    },
  },
  {
    id: 'weekly-review-task',
    name: 'Every Monday → create a weekly review task',
    description: 'Creates a review task every Monday at 09:00 in the list you choose.',
    category: 'Schedule',
    needs: ['Choose the task list for the review task.'],
    definition: {
      trigger: { key: 'schedule', config: { schedule: { kind: 'WEEKLY', time: '09:00', days: [1], timezone: 'UTC' } } },
      conditions: { match: 'ALL', items: [] },
      actions: [{ id: 'a1', key: 'task.create', config: { taskListId: '', title: 'Weekly review', priority: 'MEDIUM', dueInDays: 2 } }],
      settings,
    },
  },
];
