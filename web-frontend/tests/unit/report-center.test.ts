import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  availablePresets, draftFromDrill, duration, emptyConfig, filterChips, formatCell, keepAllowedColumns, metricText, move, PERSONAL_PRESETS, QUICK_PERIODS, REPORT_PRESETS, reportFromView,
  setPrivateTasks, startConfig, stepError, withDefaults,
} from '../../src/lib/reports/center-helpers.ts';
import { canOpenRoute } from '../../src/lib/workspace/route-access.ts';

const type = (key: string, extra: object = {}): any => ({
  key, label: key, modes: [{ key: key === 'RECURRING' ? 'OCCURRENCES' : 'DEFAULT' }], bases: [{ key: 'CREATED' }, { key: 'DUE' }],
  defaultBasis: 'DUE', recommended: ['task_key', 'title'], requires: null, personal: false, ...extra,
});
const options: any = { currentUserId: 'me', formats: ['CSV'], settings: { defaultFormat: 'XLSX' }, visibilities: ['PRIVATE'] };

describe('Report pages', () => {
  const types = ['TASK', 'MY_TASKS', 'EMPLOYEE_SUMMARY', 'TIME_LOG'].map((k) => type(k));

  it('carries the filters of a page into its report', () => {
    const c = withDefaults({ scope: { projectIds: ['p'] }, filters: { priorities: ['HIGH'] }, period: { preset: 'THIS_MONTH', basis: 'DUE' } });
    const r = reportFromView('workload', c, types)!;
    assert.equal(r.type, 'EMPLOYEE_SUMMARY');
    assert.deepEqual([r.draft.scope!.projectIds, r.draft.filters!.priorities, r.draft.period!.preset], [['p'], ['HIGH'], 'THIS_MONTH']);
    assert.equal(reportFromView('approvals', c, types), null);
    assert.equal(reportFromView('time', c, types)!.draft.period!.basis, 'DUE');
  });

  it('turns a clicked figure into the same selection, or into nothing', () => {
    const c = withDefaults();
    assert.deepEqual(draftFromDrill('overview', c, { metric: 'OVERDUE' })!.filters!.statusKeys, ['OVERDUE']);
    assert.deepEqual(draftFromDrill('workload', c, { employeeId: 'e', metric: 'COMPLETED' })!.scope!.memberIds, ['e']);
    assert.equal(draftFromDrill('overview', withDefaults({ filters: { statusKeys: ['PENDING'] } }), { metric: 'OVERDUE' }), null);
    assert.equal(draftFromDrill('time', c, { employeeId: 'e' }), null);
    assert.equal(draftFromDrill('mine', c, { metric: 'PRIVATE' })!.scope!.includePrivateTasks, true);
  });

  it('says when a figure is not available', () => {
    assert.equal(metricText({ value: null, type: 'percent' }), 'Not available');
    assert.equal(metricText({ value: 0, type: 'percent' }), '0%');
    assert.equal(metricText({ value: 3600, type: 'duration' }), '1h');
  });

  it('prefers what was asked, then personal preferences, then workspace defaults', () => {
    const o: any = { currentUserId: 'me', formats: ['CSV', 'PDF'], visibilities: ['PRIVATE'], preferences: { format: 'PDF', period: 'TODAY' }, settings: { defaultFormat: 'CSV', defaultPeriod: 'THIS_MONTH', defaultBasis: 'CREATED', defaultVisibility: 'WORKSPACE', defaultColumns: ['status'], includeArchived: true, includeCancelled: false } };
    const c = startConfig(type('TASK'), {}, o);
    assert.deepEqual([c.output.format, c.period.preset, c.columns[0].key, c.filters.archived, c.filters.cancelled, c.sharing.visibility], ['PDF', 'THIS_MONTH', 'status', 'INCLUDE', 'EXCLUDE', 'PRIVATE']);
    assert.equal(startConfig(type('MY_TASKS', { personal: true }), {}, o).period.preset, 'TODAY');
    assert.equal(startConfig(type('TASK'), { period: { preset: 'YESTERDAY' }, output: { format: 'CSV' } }, o).period.preset, 'YESTERDAY');
  });
});

describe('Report center helpers', () => {
  it('starts every preset from the same configuration', () => {
    assert.equal(QUICK_PERIODS.length, 15);
    for (const p of [...REPORT_PRESETS, ...PERSONAL_PRESETS]) {
      const c = startConfig(type(p.type), p.draft, options);
      assert.deepEqual(Object.keys(c).sort(), Object.keys(emptyConfig()).sort(), p.key);
      assert.ok(!c.scope.memberIds.includes('@me'));
      assert.ok(c.columns.length > 0);
      assert.equal(c.output.format, 'CSV');
    }
    assert.deepEqual(startConfig(type('TIME_LOG'), { scope: { memberIds: ['@me'] } }, options).scope.memberIds, ['me']);
    assert.deepEqual(availablePresets(REPORT_PRESETS, [type('TIME_LOG')]).map((p) => p.key), ['time']);
  });

  it('forces private reports when private tasks are included', () => {
    const c = withDefaults({ sharing: { visibility: 'RESTRICTED', userIds: ['a'], roleIds: ['b'] } });
    assert.deepEqual(setPrivateTasks(c, true).sharing, { visibility: 'PRIVATE', userIds: [], roleIds: [] });
    assert.equal(setPrivateTasks(c, false).sharing.visibility, 'RESTRICTED');
  });

  it('validates steps', () => {
    const c = withDefaults({ columns: [] });
    assert.match(stepError(4, c)!, /column/);
    assert.match(stepError(3, withDefaults({ period: { preset: 'CUSTOM' } }))!, /Choose/);
    const p = { preset: 'CUSTOM', startDate: '2026-01-02', endDate: '2026-01-02' };
    assert.equal(stepError(3, withDefaults({ period: p })), null);
    assert.match(stepError(3, withDefaults({ period: { ...p, startTime: '10:00', endTime: '09:00' } }))!, /after/);
    assert.match(stepError(5, withDefaults({ sharing: { visibility: 'RESTRICTED' } }))!, /person/);
    assert.match(stepError(5, withDefaults({ sharing: { visibility: 'DEPARTMENT' } }))!, /departments/);
  });

  it('reorders and keeps only allowed columns', () => {
    assert.deepEqual(move([1, 2, 3], 0, 2), [2, 3, 1]);
    assert.deepEqual(move([1, 2], 0, 5), [1, 2]);
    const allowed: any = [{ key: 'a' }, { key: 'b' }];
    assert.deepEqual(keepAllowedColumns([{ key: 'x', label: null }, { key: 'b', label: 'B!' }], allowed, ['a']), [{ key: 'b', label: 'B!' }]);
    assert.deepEqual(keepAllowedColumns([{ key: 'x', label: null }], allowed, ['a', 'z']), [{ key: 'a', label: null }]);
  });

  it('formats cells in the report time zone and leaves missing data empty', () => {
    assert.equal(formatCell(null, 'number', 'UTC'), '');
    assert.equal(formatCell(0, 'duration', 'UTC'), '0s');
    assert.equal(duration(5400), '1h 30m');
    assert.equal(duration(-60), '-1m');
    assert.match(formatCell('2026-01-31T18:30:00Z', 'date', 'Asia/Kolkata'), /Feb|2/);
  });

  it('gives each active filter its own chip that clears only itself', () => {
    const c = withDefaults({ filters: { priorities: ['HIGH'], titleSearch: 'x', archived: 'ONLY', completion: { min: 10, max: null } } });
    const chips = filterChips(c);
    assert.equal(chips.length, 4);
    const after = chips.find((x) => x.label.startsWith('Priority'))!.clear(c);
    assert.deepEqual([after.filters.priorities, after.filters.titleSearch], [[], 'x']);
  });

  it('opens the center for personal reporting, but not live analytics', () => {
    const own = (k: string) => k === 'reports.view_own';
    assert.equal(canOpenRoute('/reports', own), true);
    assert.equal(canOpenRoute('/reports/analytics', own), false);
    assert.equal(canOpenRoute('/reports', () => false), false);
  });

  it('supports custom field filter chips, due-date chips, and full 15 periods', () => {
    const c = withDefaults({
      filters: {
        hasDueDate: 'NO',
        cancelled: 'EXCLUDE',
        customFields: [{ fieldId: 'cf1', operator: 'CONTAINS', value: 'bug' }],
      },
    });
    const chips = filterChips(c);
    assert.equal(chips.length, 3);
    assert.ok(chips.some((x) => x.label.startsWith('Custom fields: 1')));
    assert.ok(chips.some((x) => x.label === 'Due date: No'));
    assert.ok(chips.some((x) => x.label === 'Without cancelled'));
    const cleared = chips.find((x) => x.label.startsWith('Custom fields'))!.clear(c);
    assert.equal(cleared.filters.customFields.length, 0);
    assert.equal(cleared.filters.hasDueDate, 'NO');
    assert.ok(QUICK_PERIODS.some(([k]) => k === 'LAST_14_DAYS'));
    assert.ok(QUICK_PERIODS.some(([k]) => k === 'LAST_YEAR'));
  });
});
