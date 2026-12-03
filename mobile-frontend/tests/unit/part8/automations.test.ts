import {
  AutomationDetailSchema,
  AutomationExecutionsSchema,
  AutomationSimulationResultSchema,
  describeAction,
  describeTrigger,
} from '../../../src/features/automations/types';

describe('Module B — Automations', () => {
  it('describes all verified backend trigger & action enums and renders safe fallback for future types', () => {
    expect(describeTrigger('TASK_CREATED')).toBe('When task is created');
    expect(describeTrigger('TASK_STATUS_CHANGED')).toBe('When task status changes');
    expect(describeTrigger('WEBHOOK_CRON_FUTURE')).toBe('Trigger: webhook cron future');

    expect(describeAction('UPDATE_TASK_STATUS')).toBe('Update task status');
    expect(describeAction('SEND_NOTIFICATION')).toBe('Send notification');
    expect(describeAction('FUTURE_CRM_PUSH')).toBe('Action: future crm push');
  });

  it('parses automation rule versions, nodes, executions, and dry-run simulation payloads safely', () => {
    const detail = AutomationDetailSchema.parse({
      id: 'auto-1',
      workspaceId: 'ws-1',
      name: 'Escalate urgent tasks',
      status: 'ACTIVE',
      createdAt: '2026-12-01T00:00:00.000Z',
      activeVersionConfig: {
        trigger: {triggerType: 'TASK_PRIORITY_CHANGED', config: {priority: 'URGENT'}},
        conditions: [{field: 'priority', operator: 'EQUALS', value: 'URGENT'}],
        actions: [{actionType: 'SEND_NOTIFICATION', config: {message: 'Escalated'}}],
      },
    });
    expect(detail.status).toBe('ACTIVE');
    expect(detail.activeVersionConfig?.trigger.triggerType).toBe('TASK_PRIORITY_CHANGED');

    const executions = AutomationExecutionsSchema.parse([
      {
        id: 'exec-1',
        ruleId: 'auto-1',
        workspaceId: 'ws-1',
        triggerEvent: 'TASK_PRIORITY_CHANGED',
        status: 'PARTIALLY_SUCCEEDED',
        durationMs: 42,
        createdAt: '2026-12-03T12:00:00.000Z',
        actions: [
          {
            id: 'act-1',
            actionIndex: 0,
            actionType: 'SEND_NOTIFICATION',
            status: 'SUCCEEDED',
            safeResult: 'Dispatched 1 notification',
          },
        ],
      },
    ]);
    expect(executions).toHaveLength(1);
    expect(executions[0]?.actions[0]?.safeResult).toBe('Dispatched 1 notification');

    const sim = AutomationSimulationResultSchema.parse({
      simulationId: 'sim-1',
      taskId: 't-1',
      taskTitle: 'Fix checkout',
      triggerType: 'TASK_PRIORITY_CHANGED',
      triggerMatched: true,
      conditionsPassed: true,
      conditionDetails: [{field: 'priority', operator: 'EQUALS', expected: 'URGENT', actual: 'URGENT', passed: true}],
      actionsPlanned: [{actionType: 'SEND_NOTIFICATION', config: {}, willExecute: true}],
    });
    expect(sim.triggerMatched).toBe(true);
    expect(sim.actionsPlanned[0]?.willExecute).toBe(true);
  });
});
