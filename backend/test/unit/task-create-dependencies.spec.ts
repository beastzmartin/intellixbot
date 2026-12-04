import { BadRequestException } from '@nestjs/common';
import {
  createWouldCloseCycle,
  normalizeCreateDependencies,
  type DependencyEdge,
} from '../../src/modules/tasks/services/task-create-dependencies.helper';

function graph(edges: DependencyEdge[]) {
  return async (from: string[]) => edges.filter((e) => from.includes(e.predecessorTaskId));
}

describe('task-create dependency validation', () => {
  it('defaults direction, drops blanks and exact duplicates', () => {
    const out = normalizeCreateDependencies([
      { taskId: 'a' },
      { taskId: ' a ', direction: 'BLOCKED_BY', lagHours: 4 },
      { taskId: '' },
    ]);
    expect(out).toEqual([{ taskId: 'a', direction: 'BLOCKED_BY', lagHours: 4 }]);
  });

  it('rejects one task as both blocker and blocked', () => {
    expect(() =>
      normalizeCreateDependencies([
        { taskId: 'a', direction: 'BLOCKED_BY' },
        { taskId: 'a', direction: 'BLOCKING' },
      ]),
    ).toThrow(BadRequestException);
  });

  it('finds no cycle when only one side is set', async () => {
    const deps = normalizeCreateDependencies([{ taskId: 'a' }, { taskId: 'b' }]);
    await expect(createWouldCloseCycle(deps, graph([{ predecessorTaskId: 'a', successorTaskId: 'b' }]))).resolves.toBe(false);
  });

  it('detects a loop through existing blocking edges', async () => {
    // new is blocked by A, new blocks C, and C -> B -> A already exists.
    const deps = normalizeCreateDependencies([
      { taskId: 'A', direction: 'BLOCKED_BY' },
      { taskId: 'C', direction: 'BLOCKING' },
    ]);
    const edges = [
      { predecessorTaskId: 'C', successorTaskId: 'B', dependencyType: 'BLOCKS' },
      { predecessorTaskId: 'B', successorTaskId: 'A', dependencyType: 'FINISH_TO_START' },
    ];
    await expect(createWouldCloseCycle(deps, graph(edges))).resolves.toBe(true);
  });

  it('ignores RELATED_TO links when looking for loops', async () => {
    const deps = normalizeCreateDependencies([
      { taskId: 'A', direction: 'BLOCKED_BY' },
      { taskId: 'C', direction: 'BLOCKING' },
    ]);
    const edges = [{ predecessorTaskId: 'C', successorTaskId: 'A', dependencyType: 'RELATED_TO' }];
    await expect(createWouldCloseCycle(deps, graph(edges))).resolves.toBe(false);
  });

  it('terminates on pre-existing cycles that do not involve the new task', async () => {
    const deps = normalizeCreateDependencies([
      { taskId: 'A', direction: 'BLOCKED_BY' },
      { taskId: 'X', direction: 'BLOCKING' },
    ]);
    const edges = [
      { predecessorTaskId: 'X', successorTaskId: 'Y' },
      { predecessorTaskId: 'Y', successorTaskId: 'X' },
    ];
    await expect(createWouldCloseCycle(deps, graph(edges))).resolves.toBe(false);
  });
});
