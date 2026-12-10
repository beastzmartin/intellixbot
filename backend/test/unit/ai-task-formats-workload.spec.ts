import { validateEvidenceRules } from '../../src/modules/tasks/domain/evidence-rules';
import {
  DRAFT_TEMPLATE,
  cleanProof,
  proofToTaskFields,
  ambiguousDateWarnings,
  formatInstruction,
  renderCatalog,
  workloadWarnings,
  type DraftCatalog,
} from '../../src/modules/tasks/ai/ai-task-drafting';

const members = [
  { key: 'M1', id: 'u1', name: 'Asha Rao', detail: 'Technician, Field Ops', openTasks: 14 },
  { key: 'M2', id: 'u2', name: 'Ravi Kumar', detail: 'Technician, Field Ops', openTasks: 2 },
  { key: 'M3', id: 'u3', name: 'Meena Iyer', detail: 'Accountant, Finance', openTasks: 1 },
  { key: 'M4', id: 'u4', name: 'Karan Shah', detail: 'Technician, Field Ops', openTasks: 4 },
];

describe('AI task drafting — formats, workload hints and date ambiguity', () => {
  it('has a distinct instruction per format and the template exposes it', () => {
    const q = formatInstruction('quick');
    const d = formatInstruction('detailed');
    const sop = formatInstruction('sop');
    expect(new Set([q, d, sop]).size).toBe(3);
    expect(formatInstruction(undefined)).toBe(d);
    expect(sop).toMatch(/standard operating procedure/i);
    expect(DRAFT_TEMPLATE.optional).toContain('format');
    expect(DRAFT_TEMPLATE.user).toContain('{{format}}');
  });

  it('flags a busy assignee and suggests a less busy colleague from the same role first', () => {
    const w = workloadWarnings(['u1'], members);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ code: 'ASSIGNEE_BUSY', severity: 'info' });
    expect(w[0].message).toContain('14 open tasks');
    expect(w[0].message).toMatch(/Less busy: Ravi Kumar \(2\), Karan Shah \(4\)/);
  });

  it('stays quiet for normal workloads or when counts are unknown', () => {
    expect(workloadWarnings(['u4'], members)).toEqual([]);
    expect(workloadWarnings(['u1'], members.map((m) => ({ ...m, openTasks: null })))).toEqual([]);
  });

  it('warns on day/month-swappable dates only for drafts that carry a date', () => {
    const drafts = [
      { dueDate: '2026-06-05', startDate: null },
      { dueDate: null, startDate: null },
    ];
    const w = ambiguousDateWarnings('Submit GST file by 05/06 and call vendor', drafts);
    expect(w[0][0]).toMatchObject({ code: 'AMBIGUOUS_DATE', field: 'dueDate' });
    expect(w[1]).toEqual([]);
  });

  it('does not warn for unambiguous or non-date numbers', () => {
    const d = [{ dueDate: '2026-12-25', startDate: null }];
    expect(ambiguousDateWarnings('Deliver by 25/12', d)[0]).toEqual([]);
    expect(ambiguousDateWarnings('Order 3/3 cartons', d)[0]).toEqual([]);
    expect(ambiguousDateWarnings('Version 1.2.3 release, call 98765-43210', d)[0]).toEqual([]);
  });

  it('shows open-task counts in the catalogue', () => {
    const catalog = {
      selfId: 'u3', timezone: 'Asia/Kolkata', today: '2026-12-10', weekday: 'Thursday', defaultDueTime: '19:00',
      members, projects: [], departments: [], labels: [], customFields: [], canAssign: true, canCreateLabels: false,
    } as DraftCatalog;
    expect(renderCatalog(catalog)).toContain('M1 = Asha Rao — Technician, Field Ops [14 open tasks]');
  });

  it('maps proof flags to task proof settings and valid evidence rules', () => {
    expect(cleanProof({ photo: false })).toBeNull();
    expect(cleanProof('yes')).toBeNull();
    const f = proofToTaskFields(cleanProof({ beforeAfter: true, signature: true, approval: true, note: true }));
    expect(f).toMatchObject({
      requiresCompletionProof: true,
      completionProofTypes: ['PHOTO', 'COMMENT'],
      completionProofMode: 'ALL_SELECTED',
      completionProofMinAttachments: 0,
    });
    const { rules, issues } = validateEvidenceRules(f.completionEvidenceRules);
    expect(issues).toEqual([]);
    expect(rules?.photoSlots.map((x) => x.key)).toEqual(['before', 'after']);
    expect(rules?.signature?.required).toBe(true);
    expect(rules?.requireApproval).toBe(true);
    expect(rules?.location).toBeNull();

    const photoOnly = proofToTaskFields(cleanProof({ photo: true }));
    expect(photoOnly).toMatchObject({ completionProofTypes: ['PHOTO'], completionProofMinAttachments: 1 });
    expect(photoOnly.completionEvidenceRules).toBeUndefined();
    expect(proofToTaskFields(null)).toEqual({});
  });

  it('asks the model for proof only when the instruction requests it', () => {
    expect(DRAFT_TEMPLATE.system).toMatch(/Set "proof" only when the instruction asks for proof/);
  });
});
