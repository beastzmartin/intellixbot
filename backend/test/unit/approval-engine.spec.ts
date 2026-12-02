import { addMinutes } from '../../src/modules/approvals/engine/business-time';
import { conditionProblem, evaluate, FieldInfo, TASK_FIELDS, test as check } from '../../src/modules/approvals/engine/conditions';
import { combine, compile, Graph, normalizeDefinition, reaches, validateDefinition, validateGraph } from '../../src/modules/approvals/engine/definition';
import { levelOutcome } from '../../src/modules/approvals/engine/outcome';
import { TEMPLATES } from '../../src/modules/approvals/engine/templates';
import { legacyDefinition, legacyRule, stable } from '../../src/modules/approvals/services/approval-rules.service';
import { displayStatus, startOfDay } from '../../src/modules/approvals/services/approval-query.service';

const seats = (...s: string[]) => s.map((status) => ({ status }));
const fields = new Map<string, FieldInfo>([...TASK_FIELDS.map((f) => [f.key, f] as const), ['cf:amount', { key: 'cf:amount', label: 'Expense Amount', type: 'number' }]]);
const errors = (d: any) => validateDefinition(normalizeDefinition(d)).filter((i) => i.severity === 'ERROR').map((i) => i.message);
const level = (x: any = {}) => ({ id: 'a', name: 'A', approvers: [{ type: 'TASK_CREATOR' }], mode: 'ANY_ONE', fallback: [{ type: 'WORKSPACE_OWNER' }], ...x });

describe('Level outcome', () => {
  it.each([
    ['SINGLE', ['APPROVED'], {}, 'APPROVED'],
    ['SINGLE', ['PENDING'], {}, 'OPEN'],
    ['EVERYONE', ['APPROVED', 'PENDING'], {}, 'OPEN'],
    ['EVERYONE', ['APPROVED', 'APPROVED'], {}, 'APPROVED'],
    ['EVERYONE', ['APPROVED', 'REJECTED'], {}, 'REJECTED'],
    ['EVERYONE', [], {}, 'OPEN'],
    ['EVERYONE', ['APPROVED', 'REASSIGNED'], {}, 'APPROVED'],
    ['FIRST_RESPONSE', ['PENDING', 'REJECTED'], {}, 'REJECTED'],
    ['FIRST_RESPONSE', ['PENDING', 'APPROVED'], {}, 'APPROVED'],
    ['ANY_ONE', ['REJECTED', 'PENDING'], {}, 'REJECTED'],
    ['ANY_ONE', ['REJECTED', 'PENDING'], { rejectionPolicy: 'TOLERATE' }, 'OPEN'],
    ['ANY_ONE', ['REJECTED', 'REJECTED'], { rejectionPolicy: 'TOLERATE' }, 'REJECTED'],
    ['MIN_COUNT', ['APPROVED', 'PENDING', 'PENDING'], { minApprovals: 2 }, 'OPEN'],
    ['MIN_COUNT', ['APPROVED', 'APPROVED', 'REJECTED'], { minApprovals: 2, rejectionPolicy: 'TOLERATE' }, 'APPROVED'],
    ['MIN_COUNT', ['APPROVED', 'REJECTED', 'REJECTED'], { minApprovals: 2, rejectionPolicy: 'TOLERATE' }, 'REJECTED'],
    ['MAJORITY', ['APPROVED', 'APPROVED', 'PENDING'], {}, 'APPROVED'],
    ['MAJORITY', ['APPROVED', 'PENDING'], {}, 'OPEN'],
    ['MAJORITY', ['APPROVED', 'APPROVED', 'PENDING', 'PENDING'], {}, 'OPEN'],
  ])('%s %j %j is %s', (mode, s, o, out) => expect(levelOutcome(mode as any, seats(...s), o as any)).toBe(out));
});

describe('Conditions', () => {
  it('evaluates the nested example of the finance rule', () => {
    const g: any = { op: 'AND', items: [{ field: 'department', operator: 'any_of', value: ['fin'] }, { op: 'OR', items: [{ field: 'priority', operator: 'equals', value: 'HIGH' }, { field: 'priority', operator: 'equals', value: 'URGENT' }] }, { field: 'cf:amount', operator: 'gt', value: 10000 }] };
    expect(evaluate(g, { department: ['fin'], priority: 'URGENT', 'cf:amount': 10001 }, fields).passed).toBe(true);
    const r = evaluate(g, { department: ['fin'], priority: 'LOW', 'cf:amount': 10001 }, fields);
    expect(r.passed).toBe(false);
    expect(r.trace).toHaveLength(4);
  });
  it('compares by type', () => {
    expect(check('number', '9', 'lt', 10)).toBe(true);
    expect(check('number', null, 'lt', 10)).toBe(false);
    expect(check('number', 5, 'between', 5, 7)).toBe(true);
    expect(check('date', '2026-01-02T10:00:00Z', 'after', '2026-01-01')).toBe(true);
    expect(check('date', null, 'before', '2026-01-01')).toBe(false);
    expect(check('options', ['a'], 'none_of', ['b'])).toBe(true);
    expect(check('text', 'Quarterly Report', 'contains', 'report')).toBe(true);
    expect(check('boolean', undefined, 'is_false', null)).toBe(true);
    expect(check('text', '', 'empty', null)).toBe(true);
  });
  it('never passes on a field that does not exist, and rejects wrong values', () => {
    expect(evaluate({ op: 'OR', items: [{ field: 'cf:gone', operator: 'empty' }] }, {}, fields).passed).toBe(false);
    expect(conditionProblem({ field: 'priority', operator: 'gt', value: 1 }, fields)).toMatch(/cannot be compared/);
    expect(conditionProblem({ field: 'cf:amount', operator: 'gt', value: 'x' }, fields)).toMatch(/number/);
    expect(conditionProblem({ field: 'cf:amount', operator: 'between', value: 9, value2: 1 }, fields)).toMatch(/ends before/);
    expect(conditionProblem({ field: 'priority', operator: 'equals', value: 'SOON' }, fields)).toMatch(/no such option/);
  });
});

describe('Deadlines', () => {
  const cal = { timezone: 'Asia/Kolkata', workingDays: [1, 2, 3, 4, 5], holidays: ['2026-12-07'], start: '09:00', end: '18:00' };
  it('counts calendar minutes without a calendar', () => expect(addMinutes(new Date('2026-12-04T12:00:00Z'), 60).toISOString()).toBe('2026-12-04T13:00:00.000Z'));
  it('skips nights, weekends and holidays', () => {
    // Friday 17:00 local, two working hours: one on Friday, one on Tuesday because Monday is a holiday
    expect(addMinutes(new Date('2026-12-04T11:30:00Z'), 120, cal).toISOString()).toBe('2026-12-08T04:30:00.000Z');
  });
  it('starts at opening when activated at night', () => expect(addMinutes(new Date('2026-12-02T20:00:00Z'), 30, cal).toISOString()).toBe('2026-12-03T04:00:00.000Z'));
  it('finds the start of the day in a zone', () => expect(startOfDay('Asia/Kolkata', new Date('2026-12-01T20:00:00.500Z')).toISOString()).toBe('2026-12-01T18:30:00.000Z'));
});

describe('Definitions', () => {
  it('accepts every template that needs nothing else', () => {
    for (const t of TEMPLATES.filter((x) => !x.needs)) expect([t.key, errors(t.definition)]).toEqual([t.key, []]);
  });
  it('rejects incomplete rules', () => {
    expect(errors({})).toContain('Add at least one approval level.');
    expect(errors({ levels: [level({ approvers: [] })] })).toContain('Choose at least one approver.');
    expect(errors({ levels: [level({ mode: 'MIN_COUNT' })] })).toContain('Enter how many approvals are needed.');
    expect(errors({ levels: [level({ autoApprove: { op: 'AND', items: [] } })] })[0]).toMatch(/mandatory level cannot approve itself/);
    expect(errors({ method: 'AUTOMATIC', levels: [] })[0]).toMatch(/never covers every task/);
    expect(errors({ method: 'AUTOMATIC', levels: [level()] }).join()).toMatch(/cannot have approval levels/);
    expect(errors({ levels: Array.from({ length: 16 }, (_, i) => level({ id: `l${i}` })) })).toContain('Use at most 15 levels.');
    expect(errors({ levels: [level()], actions: { rejected: [{ type: 'COMPLETE_TASK' }] } }).join()).toMatch(/only be completed after final approval/);
  });
  it('runs levels as a chain or in parallel', () => {
    const d = (chain: string) => compile(normalizeDefinition({ chain, levels: [level({ id: 'a' }), level({ id: 'b' })] }));
    expect(d('SEQUENTIAL').edges.map((e) => `${e.from}>${e.to}`)).toEqual(['start>a', 'a>b', 'b>end']);
    expect(d('PARALLEL').edges.map((e) => `${e.from}>${e.to}`)).toEqual(['start>a', 'a>merge', 'start>b', 'b>merge', 'merge>end']);
    expect(validateGraph(d('PARALLEL')).filter((i) => i.severity === 'ERROR')).toEqual([]);
    expect(reaches(d('PARALLEL'), 'a', 'merge')).toBe(true);
  });
  const g = (nodes: any[], edges: Array<[string, string, string?]>): Graph => ({ nodes, edges: edges.map(([from, to, port], i) => ({ id: `${i}`, from, to, port })) });
  const msgs = (x: Graph) => validateGraph(x).filter((i) => i.severity === 'ERROR').map((i) => i.message).join('|');
  const S = { id: 's', type: 'START' };
  const E = { id: 'e', type: 'END' };
  const A = { id: 'a', type: 'APPROVAL', name: 'A', config: level() };
  it('finds broken graphs', () => {
    expect(msgs(g([S, A, E], [['s', 'a'], ['a', 'e', 'approved']]))).toBe('');
    expect(msgs(g([S, E], [['s', 'e']]))).toMatch(/without any approval/);
    expect(msgs(g([S, A, E, { id: 'x', type: 'END' }], [['s', 'a'], ['a', 'e', 'approved']]))).toMatch(/never be reached/);
    expect(msgs(g([S, A, E], [['s', 'a'], ['a', 'a', 'approved']]))).toMatch(/loop/);
    expect(msgs(g([S, A, E], [['s', 'a']]))).toMatch(/Connect this step/);
    expect(msgs(g([S, { id: 'c', type: 'CONDITION', config: { conditions: { op: 'AND', items: [{ field: 'x', operator: 'empty' }] } } }, A, E], [['s', 'c'], ['c', 'a', 'yes'], ['a', 'e', 'approved']]))).toMatch(/"no" path/);
    expect(msgs(g([S, { id: 'c', type: 'COMPLETE_TASK' }, A, E], [['s', 'c'], ['c', 'a'], ['a', 'e', 'approved']]))).toMatch(/completed here without any approval/);
    // The rejected path is still without an approval
    expect(msgs(g([S, A, E, { id: 'e2', type: 'END' }], [['s', 'a'], ['a', 'e', 'approved'], ['a', 'e2', 'rejected']]))).toMatch(/without any approval/);
    expect(msgs(g([S, A, E, { id: 'e2', type: 'END', config: { outcome: 'REJECTED' } }], [['s', 'a'], ['a', 'e', 'approved'], ['a', 'e2', 'rejected']]))).toBe('');
  });
  it('combines only compatible rules', () => {
    const d = (x: any) => normalizeDefinition({ cumulative: true, levels: [level()], ...x });
    const ok = combine([{ name: 'A', def: d({}) }, { name: 'B', def: d({ requirements: { proof: true } }) }]) as any;
    expect(ok.def.levels.map((l: any) => l.id)).toEqual(['r1-a', 'r2-a']);
    expect(ok.def.requirements.proof).toBe(true);
    expect(combine([{ name: 'A', def: d({}) }, { name: 'B', def: d({ cumulative: false }) }])).toEqual({ conflict: expect.stringContaining('not marked') });
    expect(combine([{ name: 'A', def: d({}) }, { name: 'B', def: d({ rejection: { mode: 'CANCEL_TASK' } }) }])).toEqual({ conflict: expect.stringContaining('rejection') });
  });
  it('takes earlier workflows and rules over', () => {
    const d = legacyDefinition({ stages: JSON.stringify([{ name: 'Lead', approverType: 'SPECIFIC_USER', approverId: 'u1', policy: 'ALL' }]), conditions: JSON.stringify([{ field: 'priority', operator: 'EQUALS', value: 'HIGH' }]), deadlineHours: 24, resubmissionMode: 'FIRST_STAGE', autoCompleteAction: true });
    expect(d.levels[0]).toMatchObject({ mode: 'EVERYONE', deadlineMinutes: 1440, approvers: [{ type: 'MEMBER', userIds: ['u1'] }] });
    expect(d.resubmission.mode).toBe('RESTART');
    expect(errors(d)).toEqual([]);
    const r = legacyRule({ name: 'R', matchConditions: JSON.stringify({ departmentIds: ['d1'], priorities: ['HIGH'] }), approverConfig: JSON.stringify({ approverType: 'DEPARTMENT_HEAD' }), autoCompleteOnApprove: true }, null);
    expect(r.scope.include[0]).toMatchObject({ type: 'DEPARTMENTS', ids: ['d1'] });
    expect(r.levels[0].approvers[0].type).toBe('DEPARTMENT_HEAD');
  });
  it('compares definitions by content and names the state of a request', () => {
    expect(stable({ b: 1, a: [2] })).toBe(stable({ a: [2], b: 1, c: undefined }));
    expect(displayStatus({ status: 'IN_REVIEW', blockedAt: new Date() })).toBe('BLOCKED');
    expect(displayStatus({ status: 'PENDING', dueAt: new Date(0) })).toBe('OVERDUE');
    expect(displayStatus({ status: 'CHANGES_REQUESTED', changeKind: 'INVALIDATED' })).toBe('INVALIDATED');
  });
});
