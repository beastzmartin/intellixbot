import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boardGroups, dropNeighbours, mentionedIds, monthGrid, moveCard, parseInline, parseMarkdown, readViewState,
} from '../../src/lib/ideas/helpers.ts';

test('saved view preferences fall back safely', () => {
  const state = readViewState({ view: 'list', space: 'NOPE', collapsed: ['a', 3], filters: { priority: 'HIGH', evil: 'x', tag: 5 } });
  assert.equal(state.view, 'list');
  assert.equal(state.space, 'ALL');
  assert.deepEqual(state.collapsed, ['a']);
  assert.deepEqual(state.filters, { priority: 'HIGH' });
  assert.equal(readViewState(null).view, 'kanban');
});

test('drop neighbours ignore the moving card', () => {
  assert.deepEqual(dropNeighbours(['a', 'b', 'c'], 'a', 0), { beforeIdeaId: 'b' });
  assert.deepEqual(dropNeighbours(['a', 'b', 'c'], 'a', 1), { afterIdeaId: 'b', beforeIdeaId: 'c' });
  assert.deepEqual(dropNeighbours(['a', 'b'], 'z', 9), { afterIdeaId: 'b' });
  assert.deepEqual(dropNeighbours([], 'z', 0), {});
});

test('optimistic moves update order and counts without mutating', () => {
  const columns = [
    { id: 's1', total: 2, items: [{ id: 'a', stageId: 's1' }, { id: 'b', stageId: 's1' }] },
    { id: 's2', total: 1, items: [{ id: 'c', stageId: 's2' }] },
  ];
  const next = moveCard(columns, 'a', 's2', { beforeIdeaId: 'c' });
  assert.deepEqual(next.map((c) => [c.total, c.items.map((i) => i.id).join()]), [[1, 'b'], [2, 'a,c']]);
  assert.equal(next[1].items[0].stageId, 's2');
  assert.equal(columns[0].items.length, 2);
  const same = moveCard(columns, 'a', 's1', { afterIdeaId: 'b' });
  assert.deepEqual([same[0].total, same[0].items.map((i) => i.id).join()], [2, 'b,a']);
});

test('swimlanes order priorities and put empty groups last', () => {
  const item = (priority: string, dept?: string) => ({
    priority, category: 'GENERAL', assignee: null, department: dept ? { id: dept, name: dept } : null,
  });
  const items = [item('LOW'), item('URGENT', 'Sales'), item('HIGH', 'Eng')];
  assert.deepEqual(boardGroups(items, 'priority').map((g) => g.key), ['URGENT', 'HIGH', 'LOW']);
  assert.deepEqual(boardGroups(items, 'department').map((g) => g.label), ['Eng', 'Sales', 'No department']);
});

test('markdown never produces unsafe links or markup', () => {
  assert.equal(parseInline('[x](javascript:alert(1))').some((p) => p.type === 'link'), false);
  assert.deepEqual(parseInline('[x](https://a.test)')[0], { type: 'link', text: 'x', href: 'https://a.test' });
  assert.equal(parseMarkdown('<img src=x onerror=alert(1)>')[0].type, 'paragraph');
  assert.deepEqual(parseMarkdown('## T\n- a\n- b\n\ntext').map((b) => b.type), ['heading', 'ul', 'paragraph']);
});

test('calendar grid starts on Monday and covers six weeks', () => {
  const days = monthGrid(2026, 11);
  assert.equal(days.length, 42);
  assert.equal(days[0].getDay(), 1);
});

test('mentions resolve only names written with @', () => {
  const members = [{ id: '1', displayName: 'Mia Person' }, { id: '2', displayName: 'Bob' }];
  assert.deepEqual(mentionedIds('hi @mia person and Bob', members), ['1']);
});
