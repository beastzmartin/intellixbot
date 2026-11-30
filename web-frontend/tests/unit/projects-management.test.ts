import { describe, it } from 'node:test';
import assert from 'node:assert';

type ProgressMode = 'TASK_COUNT' | 'MILESTONE_BASED' | 'WEIGHTED';

interface TaskLike {
  id: string;
  parentTaskId?: string | null;
  taskGroupId?: string | null;
  milestoneId?: string | null;
  isArchived?: boolean;
  deletedAt?: string | null;
  weight?: number;
  status: { category: 'NOT_STARTED' | 'ACTIVE' | 'DONE' | 'CANCELLED' };
}

function calculateProjectProgress(
  tasks: TaskLike[],
  milestones: Array<{ progress: number }> = [],
  mode: ProgressMode = 'TASK_COUNT',
): number {
  const eligible = tasks.filter(
    (t) =>
      !t.parentTaskId &&
      !t.isArchived &&
      !t.deletedAt &&
      t.status.category !== 'CANCELLED',
  );

  if (mode === 'MILESTONE_BASED' && milestones.length > 0) {
    const sum = milestones.reduce((acc, m) => acc + (m.progress || 0), 0);
    return Math.round(sum / milestones.length);
  }

  if (eligible.length === 0) return 0;

  if (mode === 'WEIGHTED') {
    const totalWeight = eligible.reduce((acc, t) => acc + (t.weight ?? 1), 0);
    if (totalWeight <= 0) return 0;
    const doneWeight = eligible
      .filter((t) => t.status.category === 'DONE')
      .reduce((acc, t) => acc + (t.weight ?? 1), 0);
    return Math.round((doneWeight / totalWeight) * 100);
  }

  const doneCount = eligible.filter((t) => t.status.category === 'DONE').length;
  return Math.round((doneCount / eligible.length) * 100);
}

function validateProjectDates(input: {
  startDate?: string;
  dueDate?: string;
  estimatedCompletionDate?: string;
}): string | null {
  if (input.startDate && input.dueDate && new Date(input.dueDate) < new Date(input.startDate)) {
    return 'Due date cannot be earlier than start date.';
  }
  if (
    input.startDate &&
    input.estimatedCompletionDate &&
    new Date(input.estimatedCompletionDate) < new Date(input.startDate)
  ) {
    return 'Estimated completion date cannot be earlier than start date.';
  }
  return null;
}

function normalizeVisibility(v?: string): 'PUBLIC' | 'PRIVATE' | 'RESTRICTED' {
  if (v === 'PRIVATE') return 'PRIVATE';
  if (v === 'RESTRICTED') return 'RESTRICTED';
  return 'PUBLIC';
}

describe('Advanced Project Management Frontend Logic', () => {
  it('calculates default task-count project progress while excluding subtasks, archived, deleted, and cancelled tasks', () => {
    const progress = calculateProjectProgress([
      { id: 't1', status: { category: 'DONE' } },
      { id: 't2', status: { category: 'ACTIVE' } },
      { id: 'st1', parentTaskId: 't1', status: { category: 'ACTIVE' } }, // subtask ignored
      { id: 'c1', status: { category: 'CANCELLED' } }, // cancelled ignored
      { id: 'a1', isArchived: true, status: { category: 'ACTIVE' } }, // archived ignored
      { id: 'd1', deletedAt: '2026-11-20T00:00:00Z', status: { category: 'ACTIVE' } }, // deleted ignored
    ]);

    assert.strictEqual(progress, 50);
    assert.strictEqual(calculateProjectProgress([]), 0);
  });

  it('calculates weighted and milestone-based project progress modes accurately', () => {
    const tasks: TaskLike[] = [
      { id: 't1', weight: 3, status: { category: 'DONE' } },
      { id: 't2', weight: 1, status: { category: 'ACTIVE' } },
    ];
    assert.strictEqual(calculateProjectProgress(tasks, [], 'WEIGHTED'), 75);

    const milestoneProgress = calculateProjectProgress(
      tasks,
      [{ progress: 100 }, { progress: 50 }],
      'MILESTONE_BASED',
    );
    assert.strictEqual(milestoneProgress, 75);
  });

  it('validates project start, due, and estimated completion dates', () => {
    assert.strictEqual(
      validateProjectDates({ startDate: '2026-12-01', dueDate: '2026-12-10' }),
      null,
    );
    assert.match(
      validateProjectDates({ startDate: '2026-12-10', dueDate: '2026-12-01' }) ?? '',
      /earlier than start date/i,
    );
    assert.match(
      validateProjectDates({
        startDate: '2026-12-10',
        estimatedCompletionDate: '2026-12-05',
      }) ?? '',
      /Estimated completion date/i,
    );
  });

  it('normalizes legacy WORKSPACE visibility into PUBLIC while preserving PRIVATE and RESTRICTED', () => {
    assert.strictEqual(normalizeVisibility('WORKSPACE'), 'PUBLIC');
    assert.strictEqual(normalizeVisibility('PUBLIC'), 'PUBLIC');
    assert.strictEqual(normalizeVisibility('PRIVATE'), 'PRIVATE');
    assert.strictEqual(normalizeVisibility('RESTRICTED'), 'RESTRICTED');
  });

  it('groups tasks cleanly without modifying task workflow status', () => {
    const tasks: TaskLike[] = [
      { id: '1', taskGroupId: 'g-dev', status: { category: 'DONE' } },
      { id: '2', taskGroupId: 'g-dev', status: { category: 'ACTIVE' } },
      { id: '3', taskGroupId: null, status: { category: 'NOT_STARTED' } },
    ];
    const devGroup = tasks.filter((t) => t.taskGroupId === 'g-dev');
    const ungrouped = tasks.filter((t) => !t.taskGroupId);
    assert.strictEqual(devGroup.length, 2);
    assert.strictEqual(ungrouped.length, 1);
    assert.strictEqual(devGroup[0].status.category, 'DONE');
    assert.strictEqual(devGroup[1].status.category, 'ACTIVE');
  });
});
