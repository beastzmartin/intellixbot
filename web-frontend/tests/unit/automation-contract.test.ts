import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  automationPaths,
  executionStatusTone,
  toCreateAutomationRequest,
} from '../../src/lib/automations/contract.ts';

describe('Automation web contract (matches AutomationsController / CreateAutomationRuleDto)', () => {
  it('maps the form draft to triggerType / conditions.logicalOperator / actionType', () => {
    const body = toCreateAutomationRequest({
      name: '  Escalate urgent  ',
      description: ' ',
      executionPolicy: 'STOP_ON_FAILURE',
      scopeType: 'WORKSPACE',
      trigger: { type: 'TASK_CREATED' },
      conditionGroup: {
        operator: 'OR',
        conditions: [
          { field: 'priority', operator: 'EQUALS', value: 'URGENT' },
          { field: '', operator: 'EQUALS', value: 'x' },
        ],
      },
      actions: [{ type: 'ADD_COMMENT', config: { content: 'Escalated', empty: '' } }],
    });
    assert.deepEqual(body, {
      name: 'Escalate urgent',
      executionPolicy: 'STOP_ON_FAILURE',
      scopeType: 'WORKSPACE',
      trigger: { triggerType: 'TASK_CREATED' },
      conditions: {
        logicalOperator: 'OR',
        conditions: [{ field: 'priority', operator: 'EQUALS', value: 'URGENT' }],
      },
      actions: [{ actionType: 'ADD_COMMENT', config: { content: 'Escalated' } }],
    });
    // No keys the backend would reject with forbidNonWhitelisted
    assert.equal('conditionGroup' in body, false);
    assert.equal('type' in body.trigger, false);
  });

  it('omits conditions when none are complete and keeps trigger options', () => {
    const body = toCreateAutomationRequest({
      name: 'x',
      trigger: { type: 'TASK_STATUS_CHANGED', config: { toStatus: 'DONE' } },
      conditionGroup: { operator: 'AND', conditions: [] },
      actions: [{ type: 'UPDATE_TASK_PRIORITY', config: { priority: 'HIGH' } }],
    });
    assert.equal(body.conditions, undefined);
    assert.deepEqual(body.trigger, { triggerType: 'TASK_STATUS_CHANGED', options: { toStatus: 'DONE' } });
  });

  it('uses the routes the backend serves', () => {
    assert.equal(automationPaths.list('w1'), '/workspaces/w1/automations');
    assert.equal(automationPaths.rule('r1'), '/automations/r1');
    assert.equal(automationPaths.pause('r1'), '/automations/r1/pause');
    assert.equal(automationPaths.activate('r1'), '/automations/r1/activate');
    assert.equal(automationPaths.archive('r1'), '/automations/r1/archive');
    assert.equal(automationPaths.executions('r1'), '/automations/r1/executions');
    assert.equal(automationPaths.simulate(), '/automations/simulate');
    assert.equal(automationPaths.capabilities('w1'), '/workspaces/w1/automations/capabilities');
  });

  it('maps backend run statuses to badge tones', () => {
    assert.equal(executionStatusTone('SUCCEEDED'), 'success');
    assert.equal(executionStatusTone('PARTIALLY_SUCCEEDED'), 'warning');
    assert.equal(executionStatusTone('SKIPPED'), 'warning');
    assert.equal(executionStatusTone('FAILED'), 'destructive');
    assert.equal(executionStatusTone('RUNNING'), 'secondary');
  });
});
