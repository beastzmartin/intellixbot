import { checkSchemaDefinition } from '../../src/modules/ai/core/json-schema';
import { featureKind, featureMatches } from '../../src/modules/ai/core/ai.constants';
import { featureStates } from '../../src/modules/ai/services/ai-admin.service';
import { strictestLimit } from '../../src/modules/ai/services/ai-engine.service';
import {
  featureLimits,
  featureRules,
  normalizePlatformConfig,
  normalizeWorkspaceConfig,
} from '../../src/modules/ai/services/ai-settings.service';
import {
  actionSchema,
  composeIdeaDescription,
  discussionDigest,
  discussionSchema,
  IDEA_AI_ACTIONS,
  IDEA_TEMPLATES,
  normaliseCategory,
  proposalSchema,
  rankSimilar,
  resolveAction,
  resolveDiscussion,
  resolveProposal,
  resolveStructuredIdea,
  similarSchema,
  structuredIdeaSchema,
  taskInstruction,
} from '../../src/modules/ideas/ai/idea-ai';
import {
  analysisSchema,
  buildConfig,
  BuilderCatalog,
  builderSchema,
  buildFacts,
  FactSheet,
  groundAnalysis,
  keyCatalog,
  numbersIn,
  previousPeriod,
  REPORT_TEMPLATES,
  toFileInsights,
  topicsFor,
  unverifiedNumbers,
} from '../../src/modules/reports/ai/report-ai';
import { parseReportConfig } from '../../src/modules/reports/center/report-config';
import { checkTemplate } from '../../src/modules/ai/prompts/prompt-templates';

const metric = (
  key: string,
  label: string,
  value: number | null,
  type: 'number' | 'percent' | 'duration' = 'number',
) => ({
  key,
  label,
  value,
  type,
});

describe('AI engine: feature switches and limits', () => {
  it('matches a feature by its exact key or its group', () => {
    expect(featureMatches('ideas', 'ideas.ai_voice')).toBe(true);
    expect(featureMatches('ideas.ai_voice', 'ideas.ai_voice')).toBe(true);
    expect(featureMatches('ideas', 'ideasx.ai_voice')).toBe(false);
    expect(featureMatches('ideas.ai', 'ideas.ai_voice')).toBe(false);
  });

  it('treats every *_voice feature as speech-to-text', () => {
    expect(featureKind('audio.transcribe')).toBe('TRANSCRIPTION');
    expect(featureKind('tasks.ai_voice')).toBe('TRANSCRIPTION');
    expect(featureKind('reports.ai_voice')).toBe('TRANSCRIPTION');
    expect(featureKind('reports.ai_summary')).toBe('TEXT');
  });

  it('keeps only valid rules and bounded limits', () => {
    expect(featureRules(['ideas', 'Bad Rule', 'reports.ai_analysis', 'ideas', 7])).toEqual([
      'ideas',
      'reports.ai_analysis',
    ]);
    expect(
      featureLimits({
        ideas: 5.4,
        'reports.ai_analysis': -3,
        'x y': 4,
        tasks: 'nope',
        big: 10_000_000,
      }),
    ).toEqual({
      ideas: 5,
      'reports.ai_analysis': 0,
      big: 100_000,
    });
    expect(normalizeWorkspaceConfig({}).disabledFeatures).toEqual([]);
    expect(
      normalizePlatformConfig({ featureDailyLimits: { ideas: 3 } }).featureDailyLimits,
    ).toEqual({ ideas: 3 });
  });

  it('applies the strictest daily limit among platform and workspace rules', () => {
    const platform = { featureDailyLimits: { ideas: 10 } };
    const workspace = { featureDailyLimits: { 'ideas.ai_assist': 4, reports: 2 } };
    expect(strictestLimit(platform, workspace, 'ideas.ai_assist')).toEqual({
      rule: 'ideas.ai_assist',
      limit: 4,
    });
    expect(strictestLimit(platform, workspace, 'ideas.ai_voice')).toEqual({
      rule: 'ideas',
      limit: 10,
    });
    expect(strictestLimit(platform, workspace, 'tasks.ai_draft')).toBeNull();
  });

  it('describes every switchable feature with where it is switched off', () => {
    const groups = featureStates(
      { disabledFeatures: ['reports.ai_analysis'], featureDailyLimits: {} },
      { disabledFeatures: ['ideas'], featureDailyLimits: { 'ideas.ai_assist': 2 } },
    );
    const ideas = groups.find((g) => g.key === 'ideas')!;
    expect(ideas.offByWorkspace).toBe(true);
    expect(ideas.features.every((f) => f.offByWorkspace)).toBe(true);
    expect(ideas.features.find((f) => f.key === 'ideas.ai_assist')!.dailyLimit).toBe(2);
    const reports = groups.find((g) => g.key === 'reports')!;
    expect(reports.offByPlatform).toBe(false);
    expect(reports.features.find((f) => f.key === 'reports.ai_analysis')!.offByPlatform).toBe(true);
  });
});

describe('AI Ideas: building blocks', () => {
  it('declares valid prompt templates and schemas', () => {
    for (const t of IDEA_TEMPLATES) expect(checkTemplate(t)).toEqual([]);
    expect(checkSchemaDefinition(structuredIdeaSchema(['GENERAL']))).toEqual([]);
    for (const a of IDEA_AI_ACTIONS) expect(checkSchemaDefinition(actionSchema(a))).toEqual([]);
    expect(checkSchemaDefinition(discussionSchema(['C1', 'C2']))).toEqual([]);
    expect(checkSchemaDefinition(discussionSchema([]))).toEqual([]);
    expect(checkSchemaDefinition(similarSchema(['I1']))).toEqual([]);
    expect(checkSchemaDefinition(proposalSchema(['D1']))).toEqual([]);
  });

  it('cleans a structured idea and composes the Markdown description', () => {
    const idea = resolveStructuredIdea(
      {
        title: '  Self-service refund portal ',
        summary: 'Customers request refunds online.',
        objective: 'Cut refund handling time',
        expectedBenefits: ['Faster refunds', '', 'Fewer calls'],
        category: 'customer experience',
        implementationApproach: 'Build a form on the help centre.',
        estimatedEffort: { level: 'HUGE', rationale: 'Unknown' },
        risks: ['Fraud'],
        nextSteps: ['Talk to finance', 'Sketch the form'],
        priority: 'CRITICAL',
        tags: ['#Refunds', 'refunds', 'support'],
        openQuestions: ['Who approves refunds?'],
      },
      ['GENERAL', 'CUSTOMER_EXPERIENCE'],
    );
    expect(idea.title).toBe('Self-service refund portal');
    expect(idea.category).toBe('CUSTOMER_EXPERIENCE');
    expect(idea.estimatedEffort.level).toBe('M');
    expect(idea.priority).toBe('MEDIUM');
    expect(idea.tags).toEqual(['refunds', 'support']);
    expect(idea.expectedBenefits).toEqual(['Faster refunds', 'Fewer calls']);
    const md = composeIdeaDescription(idea);
    expect(md).toContain('## Objective\nCut refund handling time');
    expect(md).toContain('## Suggested next steps\n1. Talk to finance\n2. Sketch the form');
    expect(md).toContain('M (1–2 weeks): Unknown');
    expect(normaliseCategory('  ', [])).toBe('GENERAL');
    expect(normaliseCategory('Ops / Finance!', ['GENERAL'])).toBe('OPS_FINANCE');
  });

  it('bounds action results and removes duplicate feasibility dimensions', () => {
    const r = resolveAction('feasibility', {
      overall: 'MAYBE',
      summary: 'ok',
      dimensions: [
        { dimension: 'cost', rating: 'LOW', reasoning: 'a' },
        { dimension: 'cost', rating: 'HIGH', reasoning: 'b' },
        { dimension: 'time', rating: 'HIGH', reasoning: 'c' },
      ],
      assumptions: [],
      blockers: ['x'],
      openQuestions: [],
    }) as any;
    expect(r.overall).toBe('MEDIUM');
    expect(r.dimensions.map((d: any) => d.dimension)).toEqual(['cost', 'time']);
    const alt = resolveAction('alternatives', {
      alternatives: [{ title: '' }, { title: 'B', description: 'd' }],
    }) as any;
    expect(alt.alternatives).toHaveLength(1);
  });

  it('counts discussion figures itself and maps comment keys back to ids', () => {
    const at = (d: number) => new Date(Date.UTC(2026, 10, d));
    const items = [
      {
        id: 'c2',
        kind: 'SUGGESTION' as const,
        authorName: 'Bo',
        body: 'Add a deadline',
        createdAt: at(2),
        parentId: null,
        suggestionStatus: 'ACCEPTED',
      },
      {
        id: 'c1',
        kind: 'COMMENT' as const,
        authorName: 'Ana',
        body: 'Love it',
        createdAt: at(1),
        parentId: null,
        suggestionStatus: null,
      },
      {
        id: 'c3',
        kind: 'COMMENT' as const,
        authorName: 'Bo',
        body: 'Agree with Ana',
        createdAt: at(3),
        parentId: 'c1',
        suggestionStatus: null,
      },
      {
        id: 'c4',
        kind: 'SUGGESTION' as const,
        authorName: 'Cy',
        body: 'Pilot first',
        createdAt: at(4),
        parentId: null,
        suggestionStatus: null,
      },
    ];
    const d = discussionDigest(items, 7, [{ emoji: '👍' }, { emoji: '👍' }, { emoji: '🚀' }]);
    expect(d.counts).toEqual({
      votes: 7,
      comments: 2,
      suggestions: { total: 2, open: 1, accepted: 1, declined: 0 },
      reactions: [
        { emoji: '👍', count: 2 },
        { emoji: '🚀', count: 1 },
      ],
      participants: 3,
      analysed: 4,
    });
    expect(d.lines.split('\n')[0]).toMatch(/^\[C1\] Ana \(comment, 2026-11-01\): Love it$/);
    expect(d.lines).toContain('[C3] Bo (comment, reply to C1, 2026-11-03)');
    const s = resolveDiscussion(
      {
        summary: 'Positive',
        sentiment: 'POSITIVE',
        themes: [{ text: 'Support', refs: ['C1', 'C3', 'C99'] }],
        agreements: [],
        concerns: [{ text: '', refs: ['C2'] }],
        openQuestions: [],
        suggestionHighlights: [{ text: 'Pilot', refs: ['C4'] }],
      },
      d.keys,
    );
    expect(s.themes[0].commentIds).toEqual(['c1', 'c3']);
    expect(s.concerns).toEqual([]);
    expect(s.suggestionHighlights[0].commentIds).toEqual(['c4']);
  });

  it('ranks similar ideas from words only and ignores unrelated ones', () => {
    const ranked = rankSimilar(
      { title: 'Customer feedback portal', description: 'Collect customer feedback in one portal' },
      [
        {
          id: 'a',
          title: 'Feedback portal for customers',
          description: 'A portal where customers leave feedback',
        },
        { id: 'b', title: 'Office plants', description: 'More plants in the office' },
        { id: 'c', title: 'Customer survey', description: 'Quarterly survey of customers' },
      ],
    );
    expect(ranked.map((r) => r.id)).toEqual(['a', 'c']);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
    expect(
      rankSimilar({ title: 'the and of' }, [{ id: 'x', title: 'x', description: null }]),
    ).toEqual([]);
  });

  it('maps proposal departments through their keys only', () => {
    const p = resolveProposal(
      {
        name: 'Refund portal',
        departments: ['D2', 'D9', 'D2'],
        milestones: [{ name: 'MVP', durationWeeks: 300 }],
      },
      new Map([
        ['D1', { id: 'd1', name: 'Ops' }],
        ['D2', { id: 'd2', name: 'Finance' }],
      ]),
    );
    expect(p.departments).toEqual([{ id: 'd2', name: 'Finance' }]);
    expect(p.milestones[0].durationWeeks).toBeNull();
    expect(taskInstruction({ title: 'Refund portal', description: 'Details' })).toContain(
      'Idea: Refund portal\n\nDetails',
    );
  });
});

describe('AI Reports: grounding', () => {
  const overview = {
    metrics: [
      metric('total', 'Total tasks', 40),
      metric('completed', 'Completed', 30),
      metric('overdue', 'Overdue', 6),
      metric('completionRate', 'Completion rate', 75, 'percent'),
      metric('avgCompletion', 'Average completion time', 7200, 'duration'),
    ],
    charts: [
      {
        key: 'trend',
        title: 'Created and completed',
        kind: 'line' as const,
        format: 'number' as const,
        series: ['Created', 'Completed'],
        points: [{ key: '1', label: '1 Dec', value: 4, value2: 3 }],
      },
    ],
  };

  it('declares valid templates and schemas', () => {
    for (const t of REPORT_TEMPLATES) expect(checkTemplate(t)).toEqual([]);
    expect(
      checkSchemaDefinition(
        analysisSchema(['F1', 'F2'], topicsFor(['overview'], true), 'detailed'),
      ),
    ).toEqual([]);
  });

  it('numbers facts, formats them and computes changes itself', () => {
    const sheet = buildFacts(
      [{ view: 'overview', insight: overview }],
      'quick',
      {
        metrics: [
          metric('total', 'Total tasks', 32),
          metric('completionRate', 'Completion rate', 70, 'percent'),
        ],
      },
      { metrics: overview.metrics },
    );
    const text = sheet.text();
    expect(text).toContain('F1 Overview › Total tasks = 40');
    expect(text).toContain('Overview › Completion rate = 75%');
    expect(text).toContain('Overview › Average completion time = 2 h');
    expect(text).toContain('Change › Total tasks (now vs previous) = +8 (+25%)');
    expect(text).toContain('Change › Completion rate (now vs previous) = +5 percentage points');
    expect(text).toContain('Created and completed › 1 Dec › Created = 4');
  });

  it('keeps findings with evidence, drops the rest and flags invented numbers', () => {
    const sheet = new FactSheet();
    sheet.addMetric('overview', metric('total', 'Total tasks', 40) as any);
    sheet.addMetric('overview', metric('overdue', 'Overdue', 6) as any);
    sheet.addMetric('overview', metric('completionRate', 'Completion rate', 75, 'percent') as any);
    const g = groundAnalysis(
      {
        headline: '6 of 40 tasks are overdue',
        executiveSummary: 'Completion is 75% but 987 tasks slipped in 2026.',
        sections: [
          {
            topic: 'overdue',
            summary: 'Six tasks (6) are overdue, 15% of the total.',
            evidence: ['F2', 'F1'],
          },
          { topic: 'workload', summary: 'Unsupported claim', evidence: ['F77'] },
          { topic: 'made_up', summary: 'Other', evidence: ['F3'] },
        ],
        recommendations: [
          {
            title: 'Chase overdue work',
            detail: 'Start with the 6 overdue tasks',
            priority: 'HIGH',
            evidence: ['F2'],
          },
          { title: 'No evidence', detail: 'x', priority: 'LOW', evidence: [] },
        ],
        dataGaps: ['No time data'],
      },
      sheet,
      ['overdue', 'other'],
    );
    expect(g.summaryUnverified).toEqual([987]);
    expect(g.sections.map((s) => s.topic)).toEqual(['overdue', 'other']);
    expect(g.sections[0].evidence.map((f) => f.value)).toEqual([6, 40]);
    expect(g.sections[0].unverified).toEqual([15]);
    expect(g.recommendations).toHaveLength(1);
    expect(g.dropped).toBe(2);
    const file = toFileInsights({
      status: 'READY',
      limitedData: true,
      analysis: g,
      branding: { siteName: 'Acme Work' },
    })!;
    expect(file.siteName).toBe('Acme Work');
    expect(file.executiveSummary).toContain('[Unverified figures: 987]');
    expect(file.findings[0].evidence).toEqual([
      'Overview › Overdue = 6',
      'Overview › Total tasks = 40',
    ]);
    expect(file.note).toContain('very little data');
    expect(
      toFileInsights({
        status: 'INSUFFICIENT_DATA',
        limitedData: true,
        analysis: null,
        branding: { siteName: 'x' },
      }),
    ).toBeNull();
  });

  it('reads numbers but not dates, times, years or quarter names', () => {
    expect(
      numbersIn('On 2026-11-30 at 10:30 in Q3 2025 we closed 1,250 tasks, 12.5% more'),
    ).toEqual([1250, 12.5]);
    expect(unverifiedNumbers('the top 3 people', [])).toEqual([]);
  });

  it('works out the previous period of the same length in local dates', () => {
    // 1–30 Nov 2026 in Kolkata (UTC+5:30), end exclusive
    const start = new Date('2026-10-31T18:30:00Z');
    const end = new Date('2026-11-30T18:30:00Z');
    expect(previousPeriod(start, end, 'Asia/Kolkata')).toEqual({
      startDate: '2026-10-02',
      endDate: '2026-10-31',
    });
    expect(previousPeriod(null, end, 'Asia/Kolkata')).toBeNull();
  });

  it('turns a request answer into a configuration the Report Center accepts', () => {
    const catalog: BuilderCatalog = {
      types: [
        {
          key: 'TASK',
          label: 'Task Report',
          description: 'One row per task',
          defaultBasis: 'CREATED',
          bases: ['CREATED', 'DUE', 'COMPLETED'],
          recommended: ['task_key', 'title', 'status'],
          requires: null,
          modes: [{ key: 'DEFAULT' }],
        },
      ],
      departments: [{ id: 'dep-1', name: 'Sales' }],
      members: [{ id: 'user-1', name: 'Ana' }],
      projects: [{ id: 'proj-1', name: 'Roadmap' }],
      formats: ['XLSX', 'PDF'],
      today: '2026-12-03',
      timezone: 'Asia/Kolkata',
      personal: false,
    };
    const k = keyCatalog(catalog);
    expect(checkSchemaDefinition(builderSchema(catalog, k))).toEqual([]);
    const built = buildConfig(
      {
        reportType: 'TASK',
        name: 'Overdue in Sales',
        period: {
          preset: 'CUSTOM',
          basis: 'APPROVAL_DECIDED',
          startDate: '2026-11-01',
          endDate: '2026-11-30',
        },
        departments: ['D1', 'D7'],
        members: [],
        projects: ['P1'],
        relation: 'ASSIGNED_TO',
        statusKeys: ['OVERDUE', 'NOT_A_STATUS'],
        priorities: [],
        kinds: [],
        titleSearch: '',
        extraColumns: ['due_at', 'secret_column'],
        groupBy: 'DEPARTMENT',
        format: 'CSV',
        unmatched: ['Rahul'],
        assumptions: [],
        explanation: 'Overdue tasks in Sales',
      },
      catalog,
      k,
      () => ['task_key', 'title', 'status', 'due_at'],
    );
    const config = parseReportConfig(built.config);
    expect(config.scope.departmentIds).toEqual(['dep-1']);
    expect(config.scope.projectIds).toEqual(['proj-1']);
    expect(config.filters.statusKeys).toEqual(['OVERDUE']);
    expect(config.period).toMatchObject({
      preset: 'CUSTOM',
      basis: 'CREATED',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
    expect(config.columns.map((c) => c.key)).toEqual(['task_key', 'title', 'status', 'due_at']);
    expect(config.output).toMatchObject({
      format: 'XLSX',
      groupBy: 'DEPARTMENT',
      name: 'Overdue in Sales',
      aiInsights: false,
    });
    expect(config.sharing.visibility).toBe('PRIVATE');
    expect(built.unmatched).toEqual(['Rahul']);
    expect(built.warnings.join(' ')).toMatch(/secret_column/);
    expect(built.warnings.join(' ')).toMatch(/cannot be filtered by that date/);
  });
});
