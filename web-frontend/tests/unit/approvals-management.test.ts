import { describe, it } from 'node:test';
import assert from 'node:assert';
import { autoLayout, closesCircle, deadline, duration, emptyDefinition, emptyLevel, graphFromLevels, historyOf, move, patchCondition, ports, push, redo, toneOf, undo } from '../../src/lib/approvals/helpers.ts';

describe('Approval helpers', () => {
  it('describes deadlines', () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    assert.deepStrictEqual(deadline('2026-12-01T12:30:00Z', now), { text: 'due in 2 h 30 min', late: false, soon: true });
    assert.deepStrictEqual(deadline('2026-11-29T10:00:00Z', now), { text: '2 days overdue', late: true, soon: false });
    assert.strictEqual(deadline(null), null);
    assert.strictEqual(duration(45), '45 min');
    assert.strictEqual(duration(1500), '1 day 1 h');
  });
  it('changes one part of a nested condition', () => {
    const g = { op: 'AND' as const, items: [{ field: 'a', operator: 'equals', value: 1 }, { op: 'OR' as const, items: [{ field: 'b', operator: 'empty' }, { field: 'c', operator: 'empty' }] }] };
    const changed = patchCondition(g, [1, 0], { field: 'z', operator: 'empty' });
    assert.strictEqual((changed.items[1] as any).items[0].field, 'z');
    assert.strictEqual((g.items[1] as any).items[0].field, 'b');
    assert.strictEqual((patchCondition(g, [1, 1], null).items[1] as any).items.length, 1);
    assert.strictEqual(patchCondition(g, [0], null).items.length, 1);
  });
  it('moves entries and ignores impossible moves', () => {
    assert.deepStrictEqual(move([1, 2, 3], 0, 2), [2, 3, 1]);
    assert.deepStrictEqual(move([1, 2, 3], 2, 0), [3, 1, 2]);
    const l = [1];
    assert.strictEqual(move(l, 0, 5), l);
  });
  it('draws levels as a chain or in parallel', () => {
    const levels = [{ ...emptyLevel(1), id: 'a' }, { ...emptyLevel(2), id: 'b' }];
    const chain = graphFromLevels(levels, false);
    assert.deepStrictEqual(chain.edges.map((e) => `${e.from}>${e.to}`), ['start>a', 'a>b', 'b>end']);
    const xs = chain.nodes.map((n) => n.x!);
    assert.ok(xs.every((x, i) => i === 0 || x > xs[i - 1]));
    assert.ok(graphFromLevels(levels, true).nodes.some((n) => n.type === 'MERGE'));
  });
  it('refuses connections that close a circle', () => {
    const edges = [{ id: '1', from: 'a', to: 'b' }, { id: '2', from: 'b', to: 'c' }];
    assert.strictEqual(closesCircle(edges, 'c', 'a'), true);
    assert.strictEqual(closesCircle(edges, 'a', 'c'), false);
    assert.strictEqual(closesCircle(edges, 'a', 'a'), true);
  });
  it('arranges steps without overlaps and survives circles', () => {
    const nodes = ['a', 'b', 'c', 'd'].map((id) => ({ id, type: 'WAIT' }));
    const laid = autoLayout(nodes, [{ id: '1', from: 'a', to: 'b' }, { id: '2', from: 'a', to: 'c' }, { id: '3', from: 'b', to: 'd' }, { id: '4', from: 'c', to: 'd' }]);
    assert.strictEqual(new Set(laid.map((n) => `${n.x}:${n.y}`)).size, 4);
    assert.strictEqual(autoLayout(nodes, [{ id: '1', from: 'a', to: 'b' }, { id: '2', from: 'b', to: 'a' }]).length, 4);
  });
  it('knows the outlets of every step', () => {
    assert.deepStrictEqual(ports({ id: 'x', type: 'CONDITION' }).map((p) => p.id), ['yes', 'no']);
    assert.deepStrictEqual(ports({ id: 'x', type: 'BRANCH', config: { branches: [{ id: 'b1' }] } }).map((p) => p.id), ['b1', 'else']);
    assert.deepStrictEqual(ports({ id: 'x', type: 'APPROVAL' }).map((p) => p.id), ['approved', 'rejected']);
    assert.deepStrictEqual(ports({ id: 'x', type: 'END' }), []);
  });
  it('undoes and redoes', () => {
    let h = push(push(historyOf(1), 2), 3);
    h = undo(undo(h));
    assert.strictEqual(h.now, 1);
    h = redo(h);
    assert.strictEqual(h.now, 2);
    assert.strictEqual(push(h, 9).future.length, 0);
    assert.strictEqual(undo(historyOf('x')).now, 'x');
  });
  it('starts a new rule as an unpublished, safe definition', () => {
    const d = emptyDefinition();
    assert.strictEqual(d.trigger.type, 'COMPLETION');
    assert.strictEqual(d.allowSelf, false);
    assert.strictEqual(d.allowBulk, false);
    assert.strictEqual(d.levels.length, 1);
    assert.strictEqual(toneOf('REJECTED'), 'bad');
    assert.strictEqual(toneOf('SOMETHING'), 'neutral');
  });
});
