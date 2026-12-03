import test from 'node:test';
import assert from 'node:assert/strict';
import { actionText, applyResult, composeDescription, composeProposal } from '../../src/lib/ideas/ai-ideas.ts';
import { plainText } from '../../src/lib/reports/ai-insights.ts';

const structured = {
  title: 'Refund portal',
  summary: 'Customers request refunds online.',
  objective: 'Faster refunds',
  expectedBenefits: ['Fewer calls', '  ', 'Happier customers'],
  category: 'GENERAL',
  implementationApproach: 'A form in the help centre.',
  estimatedEffort: { level: 'S' as const, label: '1–3 days', rationale: 'Simple form' },
  risks: [],
  nextSteps: ['Ask finance', '', 'Sketch the form'],
  priority: 'MEDIUM' as const,
  tags: [],
  openQuestions: [],
};

test('composes the idea description from the edited fields, skipping empty lines and sections', () => {
  const md = composeDescription(structured);
  assert.match(md, /^Customers request refunds online\./);
  assert.match(md, /## Expected benefits\n- Fewer calls\n- Happier customers/);
  assert.match(md, /## Estimated effort\nS \(1–3 days\): Simple form/);
  assert.match(md, /## Suggested next steps\n1\. Ask finance\n2\. Sketch the form/);
  assert.doesNotMatch(md, /## Risks/);
});

test('saving a result replaces or appends exactly as the confirmation says', () => {
  const idea = { title: 'Old', description: 'Body' };
  assert.deepEqual(applyResult('improve', { title: 'New', description: 'Better', changes: [] }, idea), { title: 'New', description: 'Better' });
  assert.deepEqual(applyResult('improve', { title: '  ', description: 'Better', changes: [] }, idea), { title: 'Old', description: 'Better' });
  assert.deepEqual(applyResult('expand', { description: 'Longer', additions: [] }, idea), { title: 'Old', description: 'Longer' });
  const added = applyResult('summarize', { summary: 'Short', keyPoints: ['A'] }, idea);
  assert.equal(added.title, 'Old');
  assert.equal(added.description, 'Body\n\n## Summary\nShort\n\n- A');
  assert.equal(applyResult('summarize', { summary: 'Short', keyPoints: [] }, { title: 'T', description: null }).description, '## Summary\nShort');
});

test('writes copyable text for plans and feasibility', () => {
  const plan = actionText('action_plan', {
    phases: [{ name: 'Pilot', goal: 'Try it', steps: [{ title: 'Pick a team', detail: '', ownerRole: 'Lead', duration: '1 week' }] }],
    milestones: ['Pilot done'],
    successMeasures: [],
  });
  assert.match(plan, /\*\*Pilot\*\* – Try it\n- Pick a team \(Lead\), 1 week/);
  assert.match(plan, /Milestones:\n- Pilot done/);
  const f = actionText('feasibility', {
    overall: 'HIGH',
    summary: 'Doable.',
    dimensions: [{ dimension: 'cost', rating: 'LOW', reasoning: 'Cheap' }],
    assumptions: [],
    blockers: ['Legal review'],
    openQuestions: [],
  });
  assert.match(f, /^Overall: high\. Doable\./);
  assert.match(f, /Blockers:\n- Legal review/);
});

test('proposal text keeps only filled items and names its idea', () => {
  const text = composeProposal(
    {
      name: 'P',
      summary: 'Build it.',
      objectives: ['Launch', ''],
      inScope: [],
      outOfScope: [],
      deliverables: [],
      milestones: [{ name: 'MVP', description: '', durationWeeks: 4 }, { name: ' ', description: '', durationWeeks: null }],
      risks: [{ risk: 'Fraud', mitigation: 'Review' }],
      successMetrics: [],
      departments: [],
      estimatedDuration: '',
    },
    'Refund portal',
  );
  assert.match(text, /_From the idea “Refund portal”\._/);
  assert.match(text, /## Objectives\n- Launch$/m);
  assert.match(text, /## Milestones\n1\. \*\*MVP\*\* \(4 wk\)$/m);
  assert.match(text, /## Risks\n- Fraud → Review/);
  assert.doesNotMatch(text, /Estimated duration/);
});

test('copied insights carry the figures each finding rests on', () => {
  const text = plainText({
    status: 'READY',
    message: null,
    depth: 'quick',
    limitedData: false,
    totalTasks: 40,
    factCount: 3,
    branding: { siteName: 'Acme Work', siteLogoUrl: null },
    generatedAt: '2026-12-03T00:00:00Z',
    meta: null,
    analysis: {
      headline: '6 tasks overdue',
      executiveSummary: 'Most work is on time.',
      summaryUnverified: [],
      sections: [{ topic: 'overdue', title: 'Overdue analysis', summary: 'Six are late.', unverified: [], evidence: [{ ref: 'F2', label: 'Overview › Overdue', value: 6, display: '6', kind: 'metric', source: 'overview' }] }],
      recommendations: [{ title: 'Chase', detail: 'Oldest first', priority: 'HIGH', unverified: [], evidence: [] }],
      dataGaps: [],
      dropped: 0,
    },
  });
  assert.match(text, /Overdue analysis\nSix are late\.\nBased on: Overview › Overdue = 6/);
  assert.match(text, /1\. Chase \(high\): Oldest first/);
  assert.match(text, /\(Acme Work\)/);
  assert.equal(plainText({ status: 'INSUFFICIENT_DATA', message: 'No data', analysis: null } as any), 'No data');
});
