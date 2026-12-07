import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  alignTo,
  canAutosave,
  chargeabilityOf,
  copySelection,
  duplicateNodes,
  groupIssues,
  issueArea,
  libraryGroupOf,
  missingInputs,
  moveNodesFrom,
  nodeHealth,
  nodesInRect,
  normRect,
  parseClipboard,
  parseIdList,
  pasteClipboard,
  pushRecent,
  removeNodes,
  runStateOfSimulation,
  runStateOfStep,
  semanticKey,
  searchCapabilities,
  snap,
  spliceIntoEdge,
  toggleFavourite,
  variantOf,
} from '../../src/lib/automations/canvas.ts';
import type { Capability, WorkflowDefinition } from '../../src/lib/automations/studio.ts';

const cap = (key: string, kind: Capability['kind'], extra: Partial<Capability> = {}): Capability => ({
  id: `${key}@1`,
  kind,
  key,
  version: 1,
  title: key,
  description: '',
  ownerModule: key.split('.')[0],
  inputs: [],
  outputs: [],
  billing: { mode: 'NONE' },
  availability: { state: 'AVAILABLE', reasons: [] },
  ...extra,
});

const def = (): WorkflowDefinition => ({
  schemaVersion: 1,
  scope: { type: 'WORKSPACE', id: null },
  policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
  nodes: [
    { id: 'trigger', kind: 'TRIGGER', capability: { key: 'tasks.trigger.task_created', version: 1 }, config: {}, x: 0, y: 0 },
    { id: 'cond-1', kind: 'CONDITION', capability: { key: 'core.condition.expression', version: 1 }, config: {}, x: 0, y: 140 },
    { id: 'notify-1', kind: 'ACTION', capability: { key: 'notifications.action.send_message', version: 1 }, config: { title: 'Hi' }, x: 0, y: 280 },
    { id: 'status-1', kind: 'ACTION', capability: { key: 'tasks.action.update_status', version: 1 }, config: {}, x: 272, y: 280 },
  ],
  edges: [
    { id: 'e1', from: 'trigger', to: 'cond-1', port: 'next' },
    { id: 'e2', from: 'cond-1', to: 'notify-1', port: 'true' },
    { id: 'e3', from: 'cond-1', to: 'status-1', port: 'false' },
  ],
});

describe('node variants and library groups', () => {
  it('classifies by kind and key prefix', () => {
    assert.equal(variantOf({ key: 'automations.trigger.schedule' }, 'TRIGGER'), 'schedule');
    assert.equal(variantOf({ key: 'tasks.trigger.task_created' }, 'TRIGGER'), 'trigger');
    assert.equal(variantOf({ key: 'core.condition.expression' }, 'CONDITION'), 'condition');
    assert.equal(variantOf({ key: 'flow.delay' }, 'ACTION'), 'delay');
    assert.equal(variantOf({ key: 'flow.wait_for_approval' }, 'ACTION'), 'approval');
    assert.equal(variantOf({ key: 'tasks.action.update_status' }, 'ACTION'), 'task');
    assert.equal(variantOf({ key: 'attendance.action.flag_exception' }, 'ACTION'), 'attendance');
    assert.equal(variantOf({ key: 'hrms.action.anything' }, 'ACTION'), 'hrms');
    assert.equal(variantOf({ key: 'notifications.action.send_message' }, 'ACTION'), 'notification');
    assert.equal(variantOf({ key: 'ai.action.summarize' }, 'ACTION'), 'ai');
    assert.equal(variantOf({ key: 'integrations.action.sync_task_calendar' }, 'ACTION'), 'integration');
    assert.equal(variantOf({ key: 'reports.action.x' }, 'ACTION'), 'report');
  });
  it('groups the library', () => {
    assert.equal(libraryGroupOf(cap('tasks.trigger.task_created', 'TRIGGER')), 'Triggers');
    assert.equal(libraryGroupOf(cap('flow.delay', 'ACTION')), 'Logic');
    assert.equal(libraryGroupOf(cap('flow.wait_for_approval', 'ACTION')), 'Approvals');
    assert.equal(libraryGroupOf(cap('ai.action.summarize', 'ACTION')), 'AI');
    assert.equal(libraryGroupOf(cap('notifications.action.send_message', 'ACTION')), 'Messages');
  });
});

describe('search', () => {
  const items = [
    cap('a', 'ACTION', { title: 'Send a message', description: 'Email, WhatsApp or in-app' }),
    cap('b', 'ACTION', { title: 'Update status' }),
    cap('c', 'ACTION', { title: 'Message summary', description: '' }),
    cap('d', 'ACTION', { title: 'Assign', ownerModule: 'tasks' }),
  ];
  it('ranks title prefix before word prefix before description', () => {
    assert.deepEqual(searchCapabilities(items, 'mess').map((c) => c.key), ['c', 'a']);
    assert.deepEqual(searchCapabilities(items, 'whatsapp').map((c) => c.key), ['a']);
    assert.deepEqual(searchCapabilities(items, 'tasks').map((c) => c.key), ['d']);
  });
  it('keeps the order for an empty query and drops non-matches', () => {
    assert.equal(searchCapabilities(items, '').length, 4);
    assert.equal(searchCapabilities(items, 'zzz').length, 0);
  });
});

describe('chargeability comes from the server billing mode only', () => {
  it('labels each mode', () => {
    assert.equal(chargeabilityOf(cap('x', 'ACTION')).tone, 'free');
    assert.equal(chargeabilityOf(cap('x', 'ACTION', { billing: { mode: 'RUN_METER', meterKey: 'automation_runs' } })).tone, 'included');
    assert.equal(chargeabilityOf(cap('x', 'ACTION', { billing: { mode: 'SERVICE_METERED', meterKey: 'ai_credits', owner: 'ai' } })).tone, 'metered');
    assert.equal(chargeabilityOf(cap('x', 'ACTION', { billing: { mode: 'PER_USE', meterKey: 'm' } })).label, 'Paid');
  });
  it('shows paid steps without a wallet contract as blocked (AUTO-BLK-001)', () => {
    const c = cap('x', 'ACTION', { billing: { mode: 'PER_USE', meterKey: 'm' }, availability: { state: 'UNAVAILABLE', reasons: ['BILLING_CONTRACT_MISSING'] } });
    const r = chargeabilityOf(c);
    assert.equal(r.tone, 'blocked');
    assert.match(r.detail, /AUTO-BLK-001/);
  });
});

describe('recents and favourites', () => {
  it('moves a recent to the front, unique, capped', () => {
    assert.deepEqual(pushRecent(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
    assert.equal(pushRecent(['a', 'b', 'c', 'd', 'e', 'f'], 'g').length, 6);
  });
  it('toggles favourites and parses storage defensively', () => {
    assert.deepEqual(toggleFavourite(['a'], 'b'), ['a', 'b']);
    assert.deepEqual(toggleFavourite(['a', 'b'], 'a'), ['b']);
    assert.deepEqual(parseIdList('not json'), []);
    assert.deepEqual(parseIdList('["a",3,"b"]'), ['a', 'b']);
  });
});

describe('node health', () => {
  const c = cap('notifications.action.send_message', 'ACTION', { inputs: [{ name: 'title', type: 'string', label: 'Title', required: true }, { name: 'body', type: 'text', label: 'Body', required: true }] });
  it('reports required inputs left empty', () => {
    assert.deepEqual(missingInputs({ kind: 'ACTION', config: { title: 'x' } }, c), ['Body']);
  });
  it('orders server errors over availability over completeness', () => {
    const n = { id: 'n', kind: 'ACTION' as const, config: {} };
    assert.equal(nodeHealth(n, c, [{ nodeId: 'n', severity: 'ERROR' }]), 'invalid');
    assert.equal(nodeHealth(n, { ...c, availability: { state: 'UNAVAILABLE', reasons: ['X'] } }, []), 'unavailable');
    assert.equal(nodeHealth(n, c, []), 'incomplete');
    assert.equal(nodeHealth({ ...n, config: { title: 'a', body: 'b' } }, c, [{ nodeId: 'n', severity: 'WARNING' }]), 'warning');
    assert.equal(nodeHealth({ ...n, config: { title: 'a', body: 'b' } }, c, []), 'valid');
  });
});

describe('clipboard and bulk edits', () => {
  it('copies selected steps with their internal connections, never the trigger', () => {
    const clip = copySelection(def(), ['trigger', 'cond-1', 'notify-1']);
    assert.ok(clip);
    assert.deepEqual(clip.nodes.map((n) => n.id), ['cond-1', 'notify-1']);
    assert.deepEqual(clip.edges.map((e) => e.id), ['e2']);
    assert.equal(copySelection(def(), ['trigger']), null);
  });
  it('pastes with fresh ids and an offset, keeping config', () => {
    const d = def();
    const clip = copySelection(d, ['cond-1', 'notify-1'])!;
    const r = pasteClipboard(d, clip);
    assert.equal(r.ids.length, 2);
    assert.ok(r.ids.every((id) => !d.nodes.some((n) => n.id === id)));
    const pasted = r.def.nodes.find((n) => n.id === r.ids[1])!;
    assert.deepEqual(pasted.config, { title: 'Hi' });
    assert.equal(pasted.x, 32);
    const newEdge = r.def.edges.find((e) => e.from === r.ids[0]);
    assert.equal(newEdge?.to, r.ids[1]);
    assert.equal(newEdge?.port, 'true');
  });
  it('round-trips through text and rejects foreign or trigger payloads', () => {
    const clip = copySelection(def(), ['notify-1'])!;
    assert.deepEqual(parseClipboard(JSON.stringify(clip)), clip);
    assert.equal(parseClipboard('{"kind":"other"}'), null);
    assert.equal(parseClipboard(JSON.stringify({ ...clip, nodes: [{ ...clip.nodes[0], kind: 'TRIGGER' }] })), null);
  });
  it('duplicates and removes many, keeping the trigger', () => {
    const d = def();
    const dup = duplicateNodes(d, ['status-1']);
    assert.equal(dup.def.nodes.length, 5);
    const r = removeNodes(d, ['trigger', 'cond-1']);
    assert.ok(r.nodes.some((n) => n.id === 'trigger'));
    assert.ok(!r.nodes.some((n) => n.id === 'cond-1'));
    assert.equal(r.edges.length, 0);
  });
  it('moves a group by one offset from where it started', () => {
    const d = def();
    const origin = new Map([['notify-1', { x: 0, y: 280 }], ['status-1', { x: 272, y: 280 }]]);
    const m = moveNodesFrom(d, origin, 16, -16);
    assert.deepEqual(m.nodes.filter((n) => origin.has(n.id)).map((n) => [n.x, n.y]), [[16, 264], [288, 264]]);
  });
});

describe('geometry', () => {
  it('snaps to the grid', () => {
    assert.equal(snap(23), 16);
    assert.equal(snap(25), 32);
  });
  it('box-selects overlapping steps', () => {
    assert.deepEqual(nodesInRect(def(), normRect({ x: 300, y: 300 }, { x: -10, y: 260 })), ['notify-1', 'status-1']);
  });
  it('aligns to a neighbour within tolerance, otherwise to the grid', () => {
    const r = alignTo(def(), new Set(['status-1']), 4, 500);
    assert.equal(r.x, 0);
    assert.ok(r.guides.some((g) => g.axis === 'x' && g.at === 0));
    const g = alignTo(def(), new Set(['status-1']), 700, 700);
    assert.deepEqual([g.x, g.y, g.guides.length], [704, 704, 0]);
  });
});

describe('splice into a connection', () => {
  it('puts a step between two steps on the same exit', () => {
    const d = def();
    d.nodes.push({ id: 'delay-1', kind: 'ACTION', capability: { key: 'flow.delay', version: 1 }, config: { seconds: 60 }, x: 600, y: 0 });
    const r = spliceIntoEdge(d, 'e2', 'delay-1');
    assert.ok('def' in r);
    const ins = r.def.edges.find((e) => e.to === 'delay-1');
    const out = r.def.edges.find((e) => e.from === 'delay-1');
    assert.deepEqual([ins?.from, ins?.port, out?.to, out?.port], ['cond-1', 'true', 'notify-1', 'next']);
    assert.ok(!r.def.edges.some((e) => e.id === 'e2'));
  });
  it('refuses a loop and the trigger', () => {
    const d = def();
    assert.ok('error' in spliceIntoEdge(d, 'e1', 'trigger'));
    d.edges.push({ id: 'e4', from: 'notify-1', to: 'status-1', port: 'next' });
    const r = spliceIntoEdge(d, 'e2', 'status-1');
    assert.ok('error' in r);
  });
});

describe('run state mapping', () => {
  it('maps live and simulated statuses', () => {
    assert.equal(runStateOfStep('SUCCEEDED'), 'completed');
    assert.equal(runStateOfStep('HELD'), 'waiting');
    assert.equal(runStateOfStep('CANCELLED'), 'skipped');
    assert.equal(runStateOfStep('???'), null);
    assert.equal(runStateOfSimulation('WOULD_RUN'), 'completed');
    assert.equal(runStateOfSimulation('NOT_REACHED'), 'skipped');
    assert.equal(runStateOfSimulation('WOULD_PAUSE'), 'waiting');
  });
});

describe('publish review grouping', () => {
  it('maps validator codes to areas', () => {
    assert.equal(issueArea({ code: 'ESTIMATE_EXCEEDS_BUDGET' }), 'Spending');
    assert.equal(issueArea({ code: 'CAPABILITY_NOT_PERMITTED' }), 'Permissions');
    assert.equal(issueArea({ code: 'CAPABILITY_UNAVAILABLE' }), 'Availability & limits');
    assert.equal(issueArea({ code: 'EDGE_PORT_INVALID' }), 'Connections');
    assert.equal(issueArea({ code: 'CONFIG_FIELD_REQUIRED', path: 'nodes[2].config.title' }), 'Fields');
    assert.equal(issueArea({ code: 'GRAPH_CYCLE' }), 'Graph');
  });
  it('groups in a stable order', () => {
    const g = groupIssues([{ code: 'ESTIMATE_EXCEEDS_BUDGET' }, { code: 'GRAPH_CYCLE' }, { code: 'CONFIG_FIELD_TYPE' }]);
    assert.deepEqual(g.map((x) => x.area), ['Graph', 'Fields', 'Spending']);
  });
});

describe('autosave gate', () => {
  const base = { ruleId: 'r', name: 'A', dirty: true, state: 'dirty' as const, readOnly: false };
  it('only writes a named, saved, changed rule with no conflict', () => {
    assert.equal(canAutosave(base), true);
    assert.equal(canAutosave({ ...base, ruleId: null }), false);
    assert.equal(canAutosave({ ...base, name: ' ' }), false);
    assert.equal(canAutosave({ ...base, state: 'conflict' }), false);
    assert.equal(canAutosave({ ...base, state: 'saving' }), false);
    assert.equal(canAutosave({ ...base, readOnly: true }), false);
  });
});

describe('semantic comparison ignores layout', () => {
  it('equal after moving, renaming and changing presentation; different after a config change', () => {
    const a = def();
    const moved = { ...a, presentation: { viewport: { x: 1, y: 2, zoom: 1 } }, nodes: a.nodes.map((n) => ({ ...n, x: (n.x ?? 0) + 50, name: 'Label' })) };
    assert.equal(semanticKey(a), semanticKey(moved));
    const changed = { ...a, nodes: a.nodes.map((n) => (n.id === 'notify-1' ? { ...n, config: { title: 'Bye' } } : n)) };
    assert.notEqual(semanticKey(a), semanticKey(changed));
  });
});
