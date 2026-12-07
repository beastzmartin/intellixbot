import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defToWb, normalizeIds, paletteFrom, studioOf, templateKeys, wbToDef } from '../../src/lib/automations/wb.ts';
import { sameLayoutAndSemantics } from '../../src/lib/automations/canvas.ts';
import type { Capability, WorkflowDefinition } from '../../src/lib/automations/studio.ts';

const cap = (key: string, kind: Capability['kind'], extra: Partial<Capability> = {}): Capability => ({
  id: `${key}@1`,
  kind,
  key,
  version: 1,
  title: key,
  description: `${key} description`,
  ownerModule: key.split('.')[0],
  inputs: [],
  outputs: [],
  billing: { mode: 'NONE' },
  availability: { state: 'AVAILABLE', reasons: [] },
  ...extra,
});

const caps = [
  cap('tasks.trigger.task_created', 'TRIGGER', { title: 'Task created' }),
  cap('core.condition.expression', 'CONDITION', { title: 'Conditions' }),
  cap('notifications.action.send_message', 'ACTION', { title: 'Send a message' }),
  cap('tasks.action.update_status', 'ACTION', { title: 'Change status' }),
  cap('ai.action.summarize', 'ACTION', { title: 'Summarize', availability: { state: 'UNAVAILABLE', reasons: ['MODULE_NOT_ENTITLED'] } }),
];
const capMap = new Map(caps.map((c) => [c.id, c]));

const def = (): WorkflowDefinition => ({
  schemaVersion: 1,
  scope: { type: 'PROJECT', id: 'p1' },
  policy: { onActionFailure: 'CONTINUE_INDEPENDENT', policyRefs: ['x'] },
  nodes: [
    { id: 'trigger', kind: 'TRIGGER', capability: { key: 'tasks.trigger.task_created', version: 1 }, config: {}, x: 0, y: 0 },
    { id: 'cond', kind: 'CONDITION', capability: { key: 'core.condition.expression', version: 1 }, config: { expression: { op: 'AND', items: [] } }, x: 0, y: 140 },
    { id: 'msg', kind: 'ACTION', capability: { key: 'notifications.action.send_message', version: 1 }, name: 'Tell the owner', config: { title: 'Hi' }, runtime: { maxAttempts: 2 }, x: 0, y: 280 },
    { id: 'st', kind: 'ACTION', capability: { key: 'tasks.action.update_status', version: 1 }, config: {}, x: 272, y: 280 },
  ],
  edges: [
    { id: 'e1', from: 'trigger', to: 'cond', port: 'next' },
    { id: 'e2', from: 'cond', to: 'msg', port: 'true' },
    { id: 'e3', from: 'cond', to: 'st', port: 'false' },
  ],
  presentation: { builder: 'WEB' },
});

describe('definition ↔ Workflow Builder', () => {
  it('round-trips without changing anything the server sees or the layout', () => {
    const d = def();
    const wb = defToWb(d, capMap);
    const back = wbToDef(wb.nodes, wb.edges, d, capMap);
    assert.ok(sameLayoutAndSemantics(d, back));
    assert.deepEqual(back.scope, d.scope);
    assert.deepEqual(back.policy, d.policy);
    assert.equal(back.nodes.find((n) => n.id === 'msg')?.name, 'Tell the owner');
    assert.deepEqual(back.nodes.find((n) => n.id === 'msg')?.runtime, { maxAttempts: 2 });
  });
  it('maps ports to handles and labels branch edges', () => {
    const wb = defToWb(def(), capMap);
    const e2 = wb.edges.find((e) => e.id === 'e2');
    assert.equal(e2?.sourceHandle, 'true');
    assert.equal(e2?.data?.label, 'true');
    assert.equal(wb.edges.find((e) => e.id === 'e1')?.data?.label, undefined);
  });
  it('marks the trigger as the start node and not deletable', () => {
    const t = defToWb(def(), capMap).nodes.find((n) => n.id === 'trigger');
    assert.equal(t?.data.isStartNode, true);
    assert.equal(t?.deletable, false);
  });
  it('reads a palette drop (defaults only) as a new step', () => {
    const d = def();
    const wb = defToWb(d, capMap);
    const palette = paletteFrom(caps);
    const group = palette.find((g) => 'groupItems' in g && g.label === 'Tasks & projects') as { groupItems: Array<{ type: string; defaultPropertiesData: unknown }> };
    const item = group.groupItems.find((i) => i.type === 'tasks.action.update_status@1');
    assert.ok(item);
    const dropped = { id: 'new-1', type: 'node', position: { x: 10.4, y: 20.6 }, data: { type: item.type, icon: 'CheckSquare', properties: item.defaultPropertiesData } };
    const back = wbToDef([...wb.nodes, dropped as never], wb.edges, d, capMap);
    const n = back.nodes.find((x) => x.id === 'new-1');
    assert.deepEqual([n?.kind, n?.capability.key, n?.x, n?.y, n?.name], ['ACTION', 'tasks.action.update_status', 10, 21, undefined]);
  });
  it('a label typed on the canvas becomes the step name; the title alone does not', () => {
    const d = def();
    const wb = defToWb(d, capMap);
    const st = wb.nodes.find((n) => n.id === 'st')!;
    assert.equal(wbToDef(wb.nodes, wb.edges, d, capMap).nodes.find((n) => n.id === 'st')?.name, undefined);
    st.data.properties.label = 'Close it';
    assert.equal(wbToDef(wb.nodes, wb.edges, d, capMap).nodes.find((n) => n.id === 'st')?.name, 'Close it');
  });
  it('drops edges to missing nodes and treats SDK handle ids as the main exit', () => {
    const d = def();
    const wb = defToWb(d, capMap);
    const edges = [...wb.edges, { id: 'x', source: 'st', target: 'gone' }, { id: 'y', source: 'msg', target: 'st', sourceHandle: 'source' }];
    const back = wbToDef(wb.nodes, edges as never, d, capMap);
    assert.equal(back.edges.some((e) => e.id === 'x'), false);
    assert.equal(back.edges.find((e) => e.id === 'y')?.port, 'next');
  });
  it('ignores nodes without Studio data', () => {
    assert.equal(studioOf({ data: { type: 'x', icon: 'Acorn' as never, properties: {} } }), null);
  });
});

describe('palette', () => {
  it('lists available steps only, grouped, triggers marked as start nodes', () => {
    const palette = paletteFrom(caps);
    const all = palette.flatMap((g) => ('groupItems' in g ? g.groupItems : [g]));
    assert.ok(!all.some((i) => i.type === 'ai.action.summarize@1'));
    const trig = all.find((i) => i.type === 'tasks.trigger.task_created@1');
    assert.equal(trig?.isStartNode, true);
    assert.deepEqual(palette.map((g) => ('label' in g ? g.label : '')), ['Triggers', 'Logic', 'Tasks & projects', 'Messages']);
  });
  it('registers a template for every capability plus the fallback', () => {
    assert.equal(templateKeys(caps).length, caps.length + 1);
  });
});

describe('node ids', () => {
  it('renames SDK UUIDs to engine ids and rewires edges', () => {
    const wb = defToWb(def(), capMap);
    const uuid = '9c931825-6c84-4844-b1b4-e2427df27dc5';
    const st = wb.nodes.find((n) => n.id === 'st')!;
    const nodes = [...wb.nodes, { ...st, id: uuid }];
    const edges = [...wb.edges, { id: 'e9', source: 'msg', target: uuid }];
    const r = normalizeIds(nodes, edges as never)!;
    const renamed = r.nodes[r.nodes.length - 1].id;
    assert.match(renamed, /^update_status-\d+$/);
    assert.equal(r.edges.find((e) => e.id === 'e9')?.target, renamed);
    assert.equal(normalizeIds(wb.nodes, wb.edges), null);
  });
});
