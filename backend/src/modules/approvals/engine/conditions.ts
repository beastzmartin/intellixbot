import { Condition, ConditionGroup, isGroup } from './definition';

export type FactType = 'text' | 'number' | 'boolean' | 'date' | 'option' | 'options';
export interface FieldInfo {
  key: string;
  label: string;
  type: FactType;
  source?: string;
  options?: Array<{ value: string; label: string }>;
}
export type Facts = Record<string, unknown>;

export const OPERATORS: Record<FactType, string[]> = {
  text: ['equals', 'not_equals', 'contains', 'not_contains', 'any_of', 'none_of', 'empty', 'not_empty'],
  number: ['equals', 'not_equals', 'gt', 'lt', 'between', 'empty', 'not_empty'],
  boolean: ['is_true', 'is_false'],
  date: ['equals', 'before', 'after', 'between', 'empty', 'not_empty'],
  option: ['equals', 'not_equals', 'any_of', 'none_of', 'empty', 'not_empty'],
  options: ['contains', 'not_contains', 'any_of', 'none_of', 'empty', 'not_empty'],
};
const NO_VALUE = ['empty', 'not_empty', 'is_true', 'is_false'];
const LISTS = ['any_of', 'none_of'];

/** Fields every task has. Custom fields are added from the workspace. */
export const TASK_FIELDS: FieldInfo[] = [
  { key: 'priority', label: 'Priority', type: 'option', options: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'].map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() })) },
  { key: 'status', label: 'Status', type: 'option', source: 'statuses' },
  { key: 'department', label: 'Department', type: 'options', source: 'departments' },
  { key: 'project', label: 'Project', type: 'option', source: 'projects' },
  { key: 'creator', label: 'Task creator', type: 'option', source: 'members' },
  { key: 'assignee', label: 'Assignee', type: 'options', source: 'members' },
  { key: 'tags', label: 'Tags', type: 'options', source: 'labels' },
  { key: 'category', label: 'Category', type: 'option', source: 'categories' },
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'taskType', label: 'Task type', type: 'option', source: 'taskTypes' },
  { key: 'milestone', label: 'Milestone', type: 'option', source: 'milestones' },
  { key: 'dueDate', label: 'Due date', type: 'date' },
  { key: 'estimatedMinutes', label: 'Estimated duration (minutes)', type: 'number' },
  { key: 'timeSpentMinutes', label: 'Time spent (minutes)', type: 'number' },
  { key: 'isOverdue', label: 'Overdue', type: 'boolean' },
  { key: 'checklistComplete', label: 'Checklist completed', type: 'boolean' },
  { key: 'checklistPercent', label: 'Checklist progress (%)', type: 'number' },
  { key: 'hasAttachments', label: 'Has attachments', type: 'boolean' },
  { key: 'hasProof', label: 'Has completion proof', type: 'boolean' },
  { key: 'isRecurring', label: 'Recurring task', type: 'boolean' },
  { key: 'attempt', label: 'Submission attempt', type: 'number' },
  { key: 'designation', label: 'Employee designation', type: 'options', source: 'designations' },
];

const low = (v: unknown) => String(v ?? '').trim().toLowerCase();
const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
const num = (v: unknown) => (blank(v) ? NaN : Number(v));
const time = (v: unknown) => (blank(v) ? NaN : new Date(v as any).getTime());
const day = (v: unknown) => (blank(v) ? '' : new Date(v as any).toISOString().slice(0, 10));

export function test(type: FactType, actual: unknown, operator: string, value: unknown, value2?: unknown): boolean {
  if (operator === 'empty') return blank(actual);
  if (operator === 'not_empty') return !blank(actual);
  if (operator === 'is_true') return actual === true || low(actual) === 'true';
  if (operator === 'is_false') return !(actual === true || low(actual) === 'true');
  const wanted = (Array.isArray(value) ? value : [value]).map(low);
  const given = (Array.isArray(actual) ? actual : [actual]).map(low);
  if (operator === 'any_of') return given.some((g) => g !== '' && wanted.includes(g));
  if (operator === 'none_of') return !given.some((g) => g !== '' && wanted.includes(g));
  if (type === 'number') {
    const [a, b, c] = [num(actual), num(value), num(value2)];
    if (operator === 'equals') return a === b;
    if (operator === 'not_equals') return a !== b;
    if (operator === 'gt') return a > b;
    if (operator === 'lt') return a < b;
    if (operator === 'between') return a >= b && a <= c;
    return false;
  }
  if (type === 'date') {
    const a = time(actual);
    if (operator === 'equals') return day(actual) !== '' && day(actual) === day(value);
    if (operator === 'before') return a < time(value);
    if (operator === 'after') return a > time(value);
    if (operator === 'between') return a >= time(value) && a <= time(value2);
    return false;
  }
  if (type === 'options') {
    if (operator === 'contains') return given.includes(wanted[0]);
    if (operator === 'not_contains') return !given.includes(wanted[0]);
    return false;
  }
  if (operator === 'equals') return given[0] === wanted[0];
  if (operator === 'not_equals') return given[0] !== wanted[0];
  if (operator === 'contains') return wanted[0] !== '' && given[0].includes(wanted[0]);
  if (operator === 'not_contains') return !given[0].includes(wanted[0]);
  return false;
}

export interface Trace {
  field: string;
  label: string;
  operator: string;
  expected: unknown;
  actual: unknown;
  passed: boolean;
}

/** Evaluates every condition, so the result can explain itself. Unknown fields never pass. */
export function evaluate(group: ConditionGroup | null | undefined, facts: Facts, fields: Map<string, FieldInfo>): { passed: boolean; trace: Trace[] } {
  if (!isGroup(group) || !group.items.length) return { passed: true, trace: [] };
  const trace: Trace[] = [];
  const run = (g: ConditionGroup): boolean => {
    const results = g.items.map((c) => {
      if (isGroup(c)) return run(c);
      const f = fields.get(c.field);
      const passed = f ? test(f.type, facts[c.field], c.operator, c.value, c.value2) : false;
      trace.push({ field: c.field, label: f?.label || c.field, operator: c.operator, expected: c.value2 !== undefined ? [c.value, c.value2] : c.value, actual: facts[c.field] ?? null, passed });
      return passed;
    });
    return g.op === 'OR' ? results.some(Boolean) : results.every(Boolean);
  };
  return { passed: run(group), trace };
}

/** Checks that field, operator and value belong together. */
export function conditionProblem(c: Condition, fields: Map<string, FieldInfo>): string | null {
  const f = fields.get(c.field);
  if (!f) return 'The field no longer exists.';
  if (!OPERATORS[f.type].includes(c.operator)) return `"${f.label}" cannot be compared this way.`;
  if (NO_VALUE.includes(c.operator)) return null;
  const values = c.operator === 'between' ? [c.value, c.value2] : LISTS.includes(c.operator) ? (Array.isArray(c.value) ? c.value : []) : [c.value];
  if (!values.length || values.some(blank)) return `Enter a value for "${f.label}".`;
  if (f.type === 'number' && values.some((v) => !Number.isFinite(num(v)))) return `"${f.label}" needs a number.`;
  if (f.type === 'date' && values.some((v) => Number.isNaN(time(v)))) return `"${f.label}" needs a date.`;
  if (c.operator === 'between' && !(f.type === 'date' ? time(c.value) <= time(c.value2) : num(c.value) <= num(c.value2))) return `The range of "${f.label}" ends before it starts.`;
  if (f.options && values.some((v) => !f.options!.some((o) => low(o.value) === low(v)))) return `"${f.label}" has no such option.`;
  return null;
}

export function eachCondition(group: ConditionGroup | null | undefined, fn: (c: Condition) => void) {
  for (const c of group?.items || []) isGroup(c) ? eachCondition(c, fn) : fn(c);
}
