import { toStrictSchema, validateJson } from '../../src/modules/ai/core/json-schema';
import {
  DraftCatalog,
  ResolvedDraft,
  composeDescription,
  creationOrder,
  draftSchema,
  mergeSections,
  recurrenceDto,
  renderCatalog,
  resolveModelOutput,
} from '../../src/modules/tasks/ai/ai-task-drafting';

const ME = '11111111-1111-4111-8111-111111111111';
const MO = '22222222-2222-4222-8222-222222222222';
const catalog = (over: Partial<DraftCatalog> = {}): DraftCatalog => ({
  selfId: ME,
  timezone: 'Asia/Kolkata',
  today: '2026-12-03',
  weekday: 'Thursday',
  defaultDueTime: '19:00',
  members: [
    { key: 'M1', id: ME, name: 'Ana Alpha', detail: null },
    { key: 'M2', id: MO, name: 'Mo Member', detail: 'Designer, Marketing' },
  ],
  projects: [{ key: 'P1', id: 'p-1', name: 'Website' }],
  departments: [{ key: 'D1', id: 'd-1', name: 'Marketing' }],
  labels: [{ key: 'L1', id: 'l-1', name: 'Design' }],
  customFields: [
    {
      key: 'F1',
      id: 'f-1',
      name: 'Channel',
      fieldType: 'SINGLE_SELECT',
      isRequired: false,
      config: {},
      options: [{ key: 'web', label: 'Web' }],
    },
    {
      key: 'F2',
      id: 'f-2',
      name: 'Cost centre',
      fieldType: 'TEXT',
      isRequired: true,
      config: {},
      options: [],
    },
  ],
  canAssign: true,
  canCreateLabels: true,
  ...over,
});
const task = (over: Record<string, unknown> = {}) => ({
  ref: 'T1',
  title: 'Design the page',
  description: 'Do it',
  priority: 'HIGH',
  taskType: 'TASK',
  ...over,
});
const draft = (over: Partial<ResolvedDraft> = {}): ResolvedDraft => ({
  ref: 'T1',
  title: 'A',
  description: '',
  objectives: [],
  deliverables: [],
  acceptanceCriteria: [],
  assigneeIds: [],
  projectId: null,
  departmentId: null,
  priority: 'MEDIUM',
  taskType: 'TASK',
  startDate: null,
  dueDate: null,
  dueTime: null,
  estimatedMinutes: null,
  labelIds: [],
  newTags: [],
  checklist: [],
  subtasks: [],
  dependsOn: [],
  recurrence: null,
  customFieldValues: [],
  warnings: [],
  ...over,
});

describe('AI task drafting: schema the model fills', () => {
  it('restricts entity fields to catalogue keys', () => {
    const s = draftSchema(catalog(), 3);
    const t = s.properties!.tasks.items!;
    expect(s.properties!.tasks.maxItems).toBe(3);
    expect(t.properties!.assignees.items!.enum).toEqual(['M1', 'M2']);
    expect(t.properties!.project.enum).toEqual(['P1']);
    expect(t.properties!.customFields.items!.properties!.field.enum).toEqual(['F1', 'F2']);
    // Valid in strict form for OpenRouter, and an invented member is refused
    const strict = toStrictSchema(s);
    expect(validateJson({ tasks: [task({ assignees: ['M9'] })] }, s).join()).toMatch(
      /assignees\[0\]: must be one of/,
    );
    expect(strict.properties!.tasks.items!.required).toContain('project');
  });

  it('only offers yourself when you may not assign others, and no new tags without permission', () => {
    const s = draftSchema(catalog({ canAssign: false, canCreateLabels: false }), 1);
    const t = s.properties!.tasks.items!;
    expect(t.properties!.assignees.items!.enum).toEqual(['M1']);
    expect(t.properties!.newTags).toBeUndefined();
  });

  it('works for an empty workspace without invalid empty enums', () => {
    const s = draftSchema(
      catalog({ members: [], projects: [], departments: [], labels: [], customFields: [] }),
      1,
    );
    const t = s.properties!.tasks.items!;
    expect(t.properties!.assignees.maxItems).toBe(0);
    expect(t.properties!.project).toBeUndefined();
    expect(validateJson({ tasks: [task()] }, s)).toEqual([]);
  });

  it('renders the catalogue with the person marked and option keys spelled out', () => {
    const text = renderCatalog(catalog());
    expect(text).toContain('M1 = Ana Alpha (you)');
    expect(text).toContain('M2 = Mo Member — Designer, Marketing');
    expect(text).toContain('F1 = Channel: one of web=Web');
    expect(text).toContain('F2 = Cost centre (required)');
  });
});

describe('AI task drafting: resolving the answer', () => {
  it('maps keys to records and reports what is missing', () => {
    const { drafts, warnings } = resolveModelOutput(
      {
        tasks: [
          task({
            assignees: ['M2', 'M2', 'M7'],
            project: 'P1',
            department: 'D1',
            tags: ['L1'],
            newTags: ['design', 'Launch'],
            dueDate: '2026-12-04',
            checklist: ['A', 'a', 'B'],
            customFields: [
              { field: 'F1', value: 'web' },
              { field: 'F1', value: 'print' },
            ],
          }),
        ],
        unmatched: ['Rahul', 'rahul'],
      },
      catalog(),
    );
    const d = drafts[0];
    expect(d).toMatchObject({
      assigneeIds: [MO],
      projectId: 'p-1',
      departmentId: 'd-1',
      labelIds: ['l-1'],
      newTags: ['Launch'],
      checklist: ['A', 'B'],
      dueDate: '2026-12-04',
      customFieldValues: [{ customFieldId: 'f-1', value: 'web' }],
    });
    expect(d.warnings.find((w) => w.code === 'MISSING_REQUIRED_FIELD')).toMatchObject({
      severity: 'error',
      field: 'customField:f-2',
    });
    expect(warnings).toHaveLength(1);
  });

  it('drops assignees you may not assign, invalid dates and bad custom values with warnings', () => {
    const { drafts } = resolveModelOutput(
      {
        tasks: [
          task({
            assignees: ['M1', 'M2'],
            dueDate: '2026-02-30',
            startDate: '2026-12-10',
            customFields: [{ field: 'F1', value: 'radio' }],
            recurrence: { type: 'WEEKLY', daysOfWeek: ['MON', 'XYZ'] },
          }),
        ],
      },
      catalog({ canAssign: false }),
    );
    const d = drafts[0];
    expect(d.assigneeIds).toEqual([ME]);
    expect(d.dueDate).toBeNull();
    expect(d.recurrence).toMatchObject({ type: 'WEEKLY', daysOfWeek: ['MON'], interval: 1 });
    const codes = d.warnings.map((w) => w.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'ASSIGN_NOT_ALLOWED',
        'INVALID_DATE',
        'CUSTOM_FIELD_INVALID',
        'MISSING_DUE_DATE',
      ]),
    );
    // A recurring task without a deadline cannot be created
    expect(d.warnings.find((w) => w.code === 'MISSING_DUE_DATE')!.severity).toBe('error');
  });

  it('flags past deadlines and starts after the deadline', () => {
    const { drafts } = resolveModelOutput(
      { tasks: [task({ dueDate: '2026-11-01', startDate: '2026-11-05' })] },
      catalog(),
    );
    expect(drafts[0].warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['DUE_IN_PAST', 'START_AFTER_DUE']),
    );
  });

  it('removes dependencies on unknown tasks and breaks loops', () => {
    const { drafts } = resolveModelOutput(
      {
        tasks: [
          task({ ref: 'T1', dependsOn: ['T2'] }),
          task({ ref: 'T2', dependsOn: ['T1', 'T3'] }),
          task({ ref: 'T2', dependsOn: ['T2'] }),
        ],
      },
      catalog(),
    );
    expect(drafts.map((d) => d.ref)).toEqual(['T1', 'T2', 'T3']);
    expect(drafts[0].dependsOn).toEqual(['T2']);
    expect(drafts[1].dependsOn).toEqual(['T3']);
    expect(drafts[1].warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['DEPENDENCY_CYCLE']),
    );
    expect(creationOrder(drafts).map((d) => d.ref)).toEqual(['T3', 'T2', 'T1']);
  });
});

describe('AI task drafting: review and creation helpers', () => {
  it('writes objectives, deliverables and acceptance criteria into the description', () => {
    expect(
      composeDescription({
        description: 'Build it.',
        objectives: ['Faster'],
        deliverables: [],
        acceptanceCriteria: ['Loads in 2 s'],
      }),
    ).toBe('Build it.\n\n**Objectives**\n- Faster\n\n**Acceptance criteria**\n- [ ] Loads in 2 s');
  });

  it('regenerates only the chosen sections', () => {
    const current = draft({
      title: 'Mine',
      checklist: ['old'],
      assigneeIds: [ME],
      dueDate: '2026-12-05',
    });
    const fresh = draft({
      title: 'New',
      checklist: ['new 1', 'new 2'],
      assigneeIds: [MO],
      dueDate: '2026-12-09',
    });
    const merged = mergeSections(current, fresh, ['checklist']);
    expect(merged).toMatchObject({
      title: 'Mine',
      checklist: ['new 1', 'new 2'],
      assigneeIds: [ME],
      dueDate: '2026-12-05',
    });
    expect(mergeSections(current, fresh, ['people', 'schedule'])).toMatchObject({
      title: 'Mine',
      assigneeIds: [MO],
      dueDate: '2026-12-09',
    });
  });

  it('builds the recurrence the task service accepts', () => {
    expect(
      recurrenceDto(
        {
          type: 'WEEKLY',
          interval: 2,
          daysOfWeek: ['MON', 'THU'],
          dayOfMonth: null,
          endDate: null,
          count: 6,
        },
        { dueDate: '2026-12-07', startDate: null },
        'Asia/Kolkata',
        '2026-12-03',
      ),
    ).toEqual({
      recurrenceType: 'WEEKLY',
      frequency: 2,
      daysOfWeek: 'MON,THU',
      endMode: 'COUNT',
      maxOccurrences: 6,
      behavior: 'SCHEDULE_BASED',
      timezone: 'Asia/Kolkata',
      startsAt: '2026-12-07T00:00:00.000Z',
    });
  });
});
