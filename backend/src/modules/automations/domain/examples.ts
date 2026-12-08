import { DEFAULT_SETTINGS, RuleDefinition } from './definition';

/**
 * The example gallery (Part 2 brief §8). Using one creates an editable, switched-off draft; nothing runs until
 * someone publishes and turns it on. `needs` lists what the person still has to choose. Examples whose trigger or
 * actions are not available in this workspace stay listed with the reason and cannot be used.
 */
export type ExampleCategory = 'CRM' | 'WhatsApp' | 'Tasks & approvals' | 'Commerce' | 'Schedule';
export interface RuleExample {
  id: string;
  name: string;
  description: string;
  category: ExampleCategory;
  /** Integrations the example depends on, shown on the card */
  integrations: string[];
  needs: string[];
  definition: RuleDefinition;
}

const settings = { ...DEFAULT_SETTINGS };
const notify = (id: string, recipient: string, title: string, message: string) => ({
  id,
  key: 'notify.in_app',
  config: { recipient, title, message },
});
const rule = (
  trigger: RuleDefinition['trigger'],
  actions: RuleDefinition['actions'],
  items: RuleDefinition['conditions']['items'] = [],
): RuleDefinition => ({
  trigger,
  conditions: { match: 'ALL', items },
  actions,
  settings,
});

export const EXAMPLES: RuleExample[] = [
  // CRM and lead management (IntellixAPI)
  {
    id: 'crm-welcome',
    name: 'New contact → send welcome message',
    description: 'Greets every new contact with an approved WhatsApp template.',
    category: 'CRM',
    integrations: ['IntellixAPI CRM', 'WhatsApp'],
    needs: ['Choose the template.'],
    definition: rule({ key: 'crm.contact_created' }, [
      { id: 'a1', key: 'wa.send_template', config: {} },
    ]),
  },
  {
    id: 'crm-website-lead',
    name: 'Website lead → assign sales agent',
    description: 'Leads whose source is Website go to the sales team.',
    category: 'CRM',
    integrations: ['IntellixAPI CRM'],
    needs: ['Choose the agent.'],
    definition: rule({ key: 'crm.contact_created' }, [
      { id: 'a1', key: 'crm.assign_contact', config: {} },
    ]),
  },
  {
    id: 'crm-vip',
    name: 'VIP tag added → notify account manager',
    description: 'Tells the account manager when a contact is tagged VIP.',
    category: 'CRM',
    integrations: ['IntellixAPI CRM'],
    needs: [],
    definition: rule({ key: 'crm.tag_changed' }, [
      notify('a1', 'RULE_OWNER', 'VIP contact', 'A contact was tagged VIP.'),
    ]),
  },
  {
    id: 'crm-lead-status',
    name: 'Lead status changed → notify sales team',
    description: 'The sales team hears when a lead moves.',
    category: 'CRM',
    integrations: ['IntellixAPI CRM'],
    needs: ['Choose the team.'],
    definition: rule({ key: 'crm.lead_status_changed' }, [
      notify('a1', 'TEAM', 'Lead moved', 'A lead changed status.'),
    ]),
  },

  // WhatsApp and support (IntellixAPI)
  {
    id: 'wa-pricing',
    name: 'Pricing keyword → assign sales conversation',
    description: 'Messages that mention pricing go to sales.',
    category: 'WhatsApp',
    integrations: ['IntellixAPI WhatsApp inbox'],
    needs: [],
    definition: rule({ key: 'wa.keyword' }, [
      { id: 'a1', key: 'wa.assign_conversation', config: {} },
    ]),
  },
  {
    id: 'wa-new-message',
    name: 'New customer message → notify assigned agent',
    description: 'The assigned agent hears about each new message.',
    category: 'WhatsApp',
    integrations: ['IntellixAPI WhatsApp inbox'],
    needs: [],
    definition: rule({ key: 'wa.message_received' }, [
      notify('a1', 'RULE_OWNER', 'New message', 'A customer wrote.'),
    ]),
  },
  {
    id: 'wa-feedback',
    name: 'Conversation resolved → send feedback template',
    description: 'Asks for feedback when a conversation closes.',
    category: 'WhatsApp',
    integrations: ['IntellixAPI WhatsApp inbox'],
    needs: ['Choose the template.'],
    definition: rule({ key: 'wa.conversation_resolved' }, [
      { id: 'a1', key: 'wa.send_template', config: {} },
    ]),
  },
  {
    id: 'wa-delivery-failure',
    name: 'Delivery failure → notify workspace administrator',
    description: 'An administrator hears when a customer message fails.',
    category: 'WhatsApp',
    integrations: ['IntellixAPI WhatsApp inbox'],
    needs: [],
    definition: rule({ key: 'wa.delivery_failed' }, [
      notify('a1', 'RULE_OWNER', 'Message failed', 'A WhatsApp message could not be delivered.'),
    ]),
  },

  // Tasks and approvals (Intellix.Bot, available)
  {
    id: 'overdue-high-priority',
    name: 'Overdue high-priority task → alert department manager',
    description:
      'When a high or urgent task passes its due date, the manager of its department gets an alert.',
    category: 'Tasks & approvals',
    integrations: [],
    needs: [],
    definition: rule(
      { key: 'task.overdue' },
      [
        notify(
          'a1',
          'DEPARTMENT_MANAGER',
          'Overdue: {{task.title}}',
          '{{task.key}} was due {{task.dueDate}} and is still open. Assignees: {{task.assigneeNames}}.',
        ),
      ],
      [{ id: 'c1', field: 'task.priority', operator: 'ANY_OF', value: ['HIGH', 'URGENT'] }],
    ),
  },
  {
    id: 'new-task-checklist',
    name: 'New task → add standard checklist',
    description: 'Every new task (not subtasks) gets a short definition-of-done checklist.',
    category: 'Tasks & approvals',
    integrations: [],
    needs: [],
    definition: rule(
      { key: 'task.created' },
      [
        {
          id: 'a1',
          key: 'task.add_checklist',
          config: {
            title: 'Definition of done',
            items: ['Requirements confirmed', 'Work reviewed', 'Stakeholders informed'],
          },
        },
      ],
      [{ id: 'c1', field: 'task.isSubtask', operator: 'IS_FALSE' }],
    ),
  },
  {
    id: 'approval-follow-up',
    name: 'Approval completed → create follow-up task',
    description: 'When something is approved, a follow-up task is created in the list you choose.',
    category: 'Tasks & approvals',
    integrations: [],
    needs: ['Choose the task list for the follow-up task.'],
    definition: rule({ key: 'approval.approved' }, [
      {
        id: 'a1',
        key: 'task.create',
        config: {
          taskListId: '',
          title: 'Follow up: {{approval.title}}',
          priority: 'MEDIUM',
          dueInDays: 3,
        },
      },
    ]),
  },
  {
    id: 'urgent-idea-task',
    name: 'Urgent idea → turn into a task',
    description: 'Urgent ideas get a task in the list you choose, linked by title.',
    category: 'Tasks & approvals',
    integrations: [],
    needs: ['Choose the task list.'],
    definition: rule(
      { key: 'idea.created' },
      [
        {
          id: 'a1',
          key: 'task.create',
          config: {
            taskListId: '',
            title: '{{idea.title}}',
            description: 'From the idea by {{idea.authorName}}: {{idea.url}}',
            priority: 'URGENT',
          },
        },
      ],
      [{ id: 'c1', field: 'idea.priority', operator: 'EQUALS', value: 'URGENT' }],
    ),
  },
  {
    id: 'due-soon-remind',
    name: 'Task due soon → remind assignee',
    description: 'One reminder to the assignees a day before the due date.',
    category: 'Tasks & approvals',
    integrations: [],
    needs: [],
    definition: rule({ key: 'task.due_soon', config: { dueSoonHours: 24 } }, [
      notify(
        'a1',
        'TASK_ASSIGNEES',
        'Due soon: {{task.title}}',
        '{{task.key}} is due {{task.dueDate}}.',
      ),
    ]),
  },
  {
    id: 'completed-notify-creator',
    name: 'Task completed → notify task creator',
    description: 'Tells the person who created a task that it is done.',
    category: 'Tasks & approvals',
    integrations: [],
    needs: [],
    definition: rule({ key: 'task.completed' }, [
      notify('a1', 'TASK_CREATOR', 'Done: {{task.title}}', '{{task.key}} was completed.'),
    ]),
  },

  // Commerce (not part of Intellix.Bot)
  {
    id: 'order-confirmation',
    name: 'New order → send order confirmation',
    description: 'Confirms each order on WhatsApp.',
    category: 'Commerce',
    integrations: ['Commerce', 'WhatsApp'],
    needs: ['Choose the template.'],
    definition: rule({ key: 'commerce.order_created' }, [
      { id: 'a1', key: 'wa.send_template', config: {} },
    ]),
  },
  {
    id: 'cart-reminder',
    name: 'Cart abandoned → send eligible reminder',
    description: 'Reminds customers who opted in about their cart.',
    category: 'Commerce',
    integrations: ['Commerce', 'WhatsApp'],
    needs: ['Choose the template.'],
    definition: rule({ key: 'commerce.cart_abandoned' }, [
      { id: 'a1', key: 'wa.send_template', config: {} },
    ]),
  },
  {
    id: 'order-status',
    name: 'Order status updated → notify customer',
    description: 'Keeps the customer up to date on their order.',
    category: 'Commerce',
    integrations: ['Commerce', 'WhatsApp'],
    needs: ['Choose the template.'],
    definition: rule({ key: 'commerce.order_status_changed' }, [
      { id: 'a1', key: 'wa.send_template', config: {} },
    ]),
  },

  // Scheduled
  {
    id: 'daily-summary',
    name: 'Daily schedule → send a summary reminder',
    description: 'Every weekday morning you get a reminder linking to your open work.',
    category: 'Schedule',
    integrations: [],
    needs: [],
    definition: rule(
      {
        key: 'schedule',
        config: {
          schedule: { kind: 'WEEKLY', time: '09:00', days: [1, 2, 3, 4, 5], timezone: 'UTC' },
        },
      },
      [notify('a1', 'RULE_OWNER', 'Your day', 'Open My Work to see what is due today.')],
    ),
  },
  {
    id: 'weekly-reminder',
    name: 'Weekly schedule → send operational reminder',
    description: 'Every Monday the team you choose gets the weekly reminder.',
    category: 'Schedule',
    integrations: [],
    needs: ['Choose the team.'],
    definition: rule(
      {
        key: 'schedule',
        config: { schedule: { kind: 'WEEKLY', time: '09:00', days: [1], timezone: 'UTC' } },
      },
      [notify('a1', 'TEAM', 'Weekly check-in', 'Review open tasks and blockers for this week.')],
    ),
  },
];
