import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, describeSchedule, effectiveTrigger, incompatibleConditions, issuesAt, move, operatorsFor, summarize, valueShape, variablesFor } from '../../src/lib/automations/quick-rules.ts';
import type { Catalog, RuleDefinition } from '../../src/lib/api/automations.api.ts';

const catalog: Catalog = {
  triggers: [
    { key: 'task.created', module: 'Tasks', label: 'Task created', description: '', source: 'EVENT', resourceType: 'task', availability: { state: 'AVAILABLE' }, fields: [
      { key: 'task.priority', label: 'Priority', type: 'enum', changeTracked: true, options: [{ value: 'HIGH', label: 'High' }, { value: 'LOW', label: 'Low' }] },
      { key: 'task.title', label: 'Task title', type: 'text' },
    ] },
    { key: 'task.overdue', module: 'Tasks', label: 'Task overdue', description: '', source: 'SWEEP', resourceType: 'task', availability: { state: 'AVAILABLE' }, fields: [
      { key: 'task.priority', label: 'Priority', type: 'enum', changeTracked: true, options: [{ value: 'HIGH', label: 'High' }] },
    ] },
    { key: 'idea.created', module: 'Ideas', label: 'Idea created', description: '', source: 'EVENT', resourceType: 'idea', availability: { state: 'AVAILABLE' }, fields: [{ key: 'idea.title', label: 'Idea title', type: 'text' }] },
  ],
  actions: [
    { key: 'task.create', module: 'Tasks', label: 'Create task', description: '', params: [], outputs: [{ key: 'taskKey', label: 'New task key', type: 'text' }], availability: { state: 'AVAILABLE' } },
    { key: 'notify.in_app', module: 'Notifications', label: 'Send in-app notification', description: '', availability: { state: 'AVAILABLE' }, params: [{ key: 'recipient', label: 'Send to', type: 'recipient', options: [{ value: 'TASK_ASSIGNEES', label: 'Task assignees' }] }] },
  ],
  operatorsByType: { text: ['EQUALS', 'CONTAINS'], number: [], date: [], enum: ['EQUALS', 'ANY_OF'], user: [], users: [], department: [], project: [], boolean: [] },
  operatorLabels: { EQUALS: 'is', CONTAINS: 'contains', ANY_OF: 'is any of', HAS_CHANGED: 'has changed' },
  changedOperator: 'HAS_CHANGED',
};

const def = (): RuleDefinition => ({
  trigger: { key: 'task.created' },
  conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.priority', operator: 'EQUALS', value: 'HIGH' }] },
  actions: [
    { id: 'a1', key: 'task.create', config: {} },
    { id: 'a2', key: 'notify.in_app', config: { recipient: 'TASK_ASSIGNEES' } },
  ],
  settings: { ...DEFAULT_SETTINGS },
});

describe('Quick Rules editor logic', () => {
  it('writes the summary the moment anything changes', () => {
    assert.equal(summarize(catalog, def()), 'When task created and priority is High, create task and notify task assignees.');
    const d = def();
    d.conditions.items.push({ id: 'c2', field: 'task.title', operator: 'CONTAINS', value: 'invoice' });
    d.conditions.match = 'ANY';
    d.settings.delayMinutes = 5;
    assert.equal(summarize(catalog, d), 'When task created and priority is High or task title contains invoice after 5 minutes, create task and notify task assignees.');
    assert.equal(summarize(catalog, { ...def(), trigger: { key: '' } }), 'Choose what starts the rule.');
  });
  it('offers "has changed" only for change-tracked fields on event triggers', () => {
    const created = catalog.triggers[0];
    const overdue = catalog.triggers[1];
    assert.deepEqual(operatorsFor(catalog, created, created.fields[0]), ['EQUALS', 'ANY_OF', 'HAS_CHANGED']);
    assert.deepEqual(operatorsFor(catalog, overdue, overdue.fields[0]), ['EQUALS', 'ANY_OF']);
    assert.deepEqual(operatorsFor(catalog, created, created.fields[1]), ['EQUALS', 'CONTAINS']);
  });
  it('keeps conditions that no longer fit and reports them', () => {
    assert.deepEqual(incompatibleConditions(def(), catalog.triggers[2]), ['c1']);
    assert.deepEqual(incompatibleConditions(def(), catalog.triggers[1]), []);
  });
  it('lets an action use only earlier outputs', () => {
    const at1 = variablesFor(catalog, def(), 1).map((v) => v.key);
    assert.ok(at1.includes('steps.a1.taskKey'));
    assert.ok(!variablesFor(catalog, def(), 0).some((v) => v.key.startsWith('steps.')));
    assert.ok(at1.includes('task.assigneeNames'));
  });
  it('helpers: value shapes, issue paths, reorder, schedules', () => {
    assert.equal(valueShape('IS_EMPTY'), 'none');
    assert.equal(valueShape('BETWEEN'), 'range');
    assert.equal(valueShape('NONE_OF'), 'many');
    assert.equal(issuesAt([{ path: 'actions.1.title' }, { path: 'actions.10' }, { path: 'actions.1' }], 'actions.1').length, 2);
    assert.deepEqual(move(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
    assert.deepEqual(move(['a', 'b'], 0, -1), ['a', 'b']);
    assert.equal(describeSchedule({ kind: 'WEEKLY', time: '09:00', days: [1, 5], timezone: 'UTC' }), 'every Monday, Friday at 09:00');
    assert.equal(describeSchedule({ kind: 'WEEKLY', time: '09:00', days: [], timezone: 'UTC' }), null);
  });
});

describe('Part 2 editor logic', () => {
  const cat: Catalog = {
    ...catalog,
    triggers: [...catalog.triggers, { key: 'webhook.received', module: 'Integrations', label: 'Incoming webhook', phrase: 'the webhook is called', description: '', source: 'WEBHOOK', resourceType: 'none', config: 'WEBHOOK', availability: { state: 'AVAILABLE' }, fields: [] }],
    actions: [...catalog.actions, { key: 'notify.whatsapp', module: 'Notifications', label: 'Send WhatsApp template', description: '', availability: { state: 'AVAILABLE' }, params: [{ key: 'recipient', label: 'Send to', type: 'recipient', options: [{ value: 'RULE_OWNER', label: 'Rule owner' }] }] }],
  };
  const hook = (): RuleDefinition => ({ trigger: { key: 'webhook.received', config: { webhookFields: [{ name: 'amount', label: 'Amount', type: 'number', required: true }] } }, conditions: { match: 'ALL', items: [] }, actions: [{ id: 'a1', key: 'notify.whatsapp', config: { recipient: 'RULE_OWNER' } }], settings: { ...DEFAULT_SETTINGS } });
  it('webhook fields become trigger fields and variables', () => {
    assert.deepEqual(effectiveTrigger(cat, hook())?.fields.map((f) => f.key), ['webhook.amount']);
    assert.ok(variablesFor(cat, hook(), 0).some((v) => v.key === 'webhook.receivedAt'));
  });
  it('summaries name the channel', () => {
    assert.equal(summarize(cat, hook()), 'When the webhook is called, send WhatsApp to rule owner.');
  });
});
