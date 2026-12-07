import {
  definitionForSave,
  definitionFromForm,
  emptyForm,
  formFromDefinition,
  formProblems,
  type MobileForm,
} from '../../src/features/automations/studio/mobileEditor';
import {runStepTransactions} from '../../src/features/automations/types/governance';
import {basicEditBlockers, type StudioDefinition} from '../../src/features/automations/types/studioDefinition';
import {parseDeepLink} from '../../src/infrastructure/deep-linking/deepLinkParser';

const advanced: StudioDefinition = {
  schemaVersion: 1,
  scope: {type: 'WORKSPACE', id: null},
  policy: {onActionFailure: 'STOP_ON_FAILURE', policyRefs: []},
  nodes: [
    {id: 't', kind: 'TRIGGER', capability: {key: 'approvals.trigger.requested', version: 1}, config: {}, x: 10, y: 20},
    {id: 'w', kind: 'ACTION', capability: {key: 'flow.wait_for_approval', version: 1}, config: {}, runtime: {timeoutSeconds: 3600}},
    {id: 'ok', kind: 'ACTION', capability: {key: 'tasks.action.add_comment', version: 1}, config: {content: 'yes'}},
    {id: 'no', kind: 'ACTION', capability: {key: 'tasks.action.add_comment', version: 1}, config: {content: 'no'}},
  ],
  edges: [
    {id: 'e1', from: 't', to: 'w', port: 'next'},
    {id: 'e2', from: 'w', to: 'ok', port: 'next'},
    {id: 'e3', from: 'w', to: 'no', port: 'rejected'},
  ],
  presentation: {builder: 'WEB', notes: 'keep me'},
};

describe('Automation Studio Part 8 — mobile editor', () => {
  it('opens an advanced workflow read-only and saves its graph unchanged', () => {
    expect(formFromDefinition(advanced)).toBeNull();
    expect(basicEditBlockers(advanced).length).toBeGreaterThan(0);
    const saved = definitionForSave(advanced, null);
    expect(saved).toEqual(advanced);
    expect(JSON.stringify(saved)).toBe(JSON.stringify(advanced));
  });

  it('round-trips a simple workflow and keeps node ids, positions and runtime', () => {
    const form: MobileForm = {
      triggerKey: 'tasks.trigger.task_created',
      priorityIs: 'HIGH',
      steps: [
        {kind: 'comment', content: 'Picked up'},
        {kind: 'message', title: 'New urgent task', message: 'Please look', toAssignee: true},
      ],
    };
    const def = definitionFromForm(form, null);
    expect(basicEditBlockers(def)).toEqual([]);
    expect(def.edges.map(e => e.port)).toEqual(['next', 'true', 'next']);
    expect(formFromDefinition(def)).toEqual(form);
    // A web layout and step settings survive a mobile edit
    const placed: StudioDefinition = {
      ...def,
      nodes: def.nodes.map(n => (n.kind === 'ACTION' ? {...n, x: 300, y: 40, runtime: {optional: true}} : n)),
    };
    const [, second] = form.steps;
    const edited = definitionFromForm({...form, steps: [{kind: 'comment', content: 'Changed'}, ...(second ? [second] : [])]}, placed);
    expect(edited.nodes.map(n => n.id)).toEqual(placed.nodes.map(n => n.id));
    expect(edited.nodes[2]).toMatchObject({x: 300, y: 40, runtime: {optional: true}, config: {content: 'Changed'}});
    expect(edited.presentation).toEqual({builder: 'MOBILE'});
  });

  it('validates the form before sending', () => {
    expect(formProblems('', emptyForm())).toEqual(['Give the automation a name.', 'Step 1: write the comment.']);
    expect(formProblems('x', {triggerKey: 'nope', priorityIs: 'MEGA', steps: []})).toEqual([
      'Choose when it runs.',
      'Choose a priority.',
      'Add at least one step.',
    ]);
    const six = Array.from({length: 6}, () => ({kind: 'comment' as const, content: 'c'}));
    expect(formProblems('x', {...emptyForm(), steps: six})).toContain('Use at most 5 steps on mobile.');
  });

  it('opens the web run link on mobile', () => {
    expect(parseDeepLink('atmp://workspaces/ws-1/automations/runs/run-9')).toEqual({
      kind: 'automation_run',
      workspaceId: 'ws-1',
      runId: 'run-9',
    });
    expect(parseDeepLink('atmp://automations/runs')).toBeNull();
  });

  it('shows ledger links only when the server sent them', () => {
    const base = {id: 's', nodeId: 'n', capability: 'x@1', status: 'SUCCEEDED', takenPort: null, failureCode: null, heldReason: null};
    expect(runStepTransactions(base)).toEqual([]);
    expect(
      runStepTransactions({...base, transactions: [{id: 't1', direction: 'DEBIT', amountMinor: 40}, {bad: true}]} as never),
    ).toEqual([{id: 't1', direction: 'DEBIT', amountMinor: 40}]);
  });
});
