import { ambiguousMemberWarnings } from '../../src/modules/tasks/ai/ai-task-drafting';

const members = [
  { id: 'u1', name: 'Rahul Sharma', detail: 'Sales' },
  { id: 'u2', name: 'Rahul Das', detail: 'Field ops' },
  { id: 'u3', name: 'Priya Nath', detail: null },
];

describe('AI task drafting: ambiguous assignees from voice or text', () => {
  it('warns with every candidate when a first name matches several members', () => {
    const w = ambiguousMemberWarnings(['u1'], members);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ field: 'assigneeIds', code: 'AMBIGUOUS_ASSIGNEE', severity: 'warning' });
    expect(w[0].message).toContain('Rahul Das (Field ops)');
  });

  it('stays quiet for unique names and unknown ids', () => {
    expect(ambiguousMemberWarnings(['u3'], members)).toEqual([]);
    expect(ambiguousMemberWarnings(['nope'], members)).toEqual([]);
  });
});
