import {apiPaths} from '../../src/config/api';
import {
  CapabilityContractSchema,
  selectableCapabilities,
} from '../../src/features/automations/types/capabilities';

const contract = {
  contractVersion: 1,
  schemaVersion: 1,
  registryRevision: 'abc123',
  workspaceId: 'ws-1',
  capabilities: [
    {
      id: 'tasks.action.update_status@1',
      kind: 'ACTION',
      key: 'tasks.action.update_status',
      version: 1,
      title: 'Change status',
      description: 'Moves the task.',
      ownerModule: 'automations',
      inputs: [{name: 'statusId', type: 'uuid', label: 'Status', required: true, entity: 'task_status'}],
      outputs: [{name: 'updatedStatus', type: 'uuid', label: 'New status id'}],
      requires: {permissions: ['automation.manage', 'task.update'], module: 'automation'},
      billing: {mode: 'RUN_METER', meterKey: 'automation_runs'},
      implementation: {state: 'IMPLEMENTED', executor: 'LEGACY_RULE_ENGINE'},
      legacyType: 'UPDATE_TASK_STATUS',
      availability: {state: 'AVAILABLE', reasons: []},
    },
    {
      id: 'ai.action.generate_text@1',
      kind: 'ACTION',
      key: 'ai.action.generate_text',
      version: 1,
      title: 'Write text with AI',
      description: 'Generates text.',
      ownerModule: 'ai',
      inputs: [{name: 'prompt', type: 'text', label: 'Prompt', required: true, allowVariables: true}],
      outputs: [{name: 'text', type: 'text', label: 'Generated text'}],
      requires: {permissions: ['automation.manage', 'ai.use'], module: 'automation'},
      billing: {mode: 'PER_USE', meterKey: 'ai_credits', chargeabilityPolicyRef: null},
      implementation: {state: 'NOT_IMPLEMENTED', reason: 'later'},
      availability: {state: 'UNAVAILABLE', reasons: ['NOT_IMPLEMENTED', 'BILLING_CONTRACT_MISSING']},
    },
  ],
};

describe('Automation Studio capability contract (mobile)', () => {
  it('parses the server contract and offers only available steps', () => {
    const parsed = CapabilityContractSchema.parse(contract);
    expect(selectableCapabilities(parsed, 'ACTION').map((c) => c.key)).toEqual(['tasks.action.update_status']);
    expect(parsed.capabilities[1]?.availability.reasons).toContain('BILLING_CONTRACT_MISSING');
  });

  it('rejects a contract from another schema version', () => {
    expect(CapabilityContractSchema.safeParse({...contract, schemaVersion: 2}).success).toBe(false);
  });

  it('keeps unknown future reason codes instead of failing', () => {
    const next = structuredClone(contract);
    const reasons: string[] = next.capabilities[1]?.availability.reasons ?? [];
    reasons.push('SPEND_CAP_REACHED');
    expect(CapabilityContractSchema.safeParse(next).success).toBe(true);
  });

  it('uses the backend routes', () => {
    expect(apiPaths.workspaceAutomationCapabilities('ws 1')).toBe('/workspaces/ws%201/automations/capabilities');
    expect(apiPaths.automationDefinition('r1')).toBe('/automations/r1/definition');
    expect(apiPaths.workspaceAutomationDefinitionValidate('w')).toBe('/workspaces/w/automations/definitions/validate');
  });
});
