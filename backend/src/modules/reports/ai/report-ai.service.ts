import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AiEngineService } from '../../ai/services/ai-engine.service';
import { AiSettingsService } from '../../ai/services/ai-settings.service';
import { GeneratedReportsService } from '../center/generated-reports.service';
import { ReportAccessService } from '../center/report-access.service';
import { parseReportConfig, ReportConfig } from '../center/report-config';
import { Insight, InsightView, ReportInsightsService } from '../center/report-insights.service';
import { resolvePeriod } from '../center/report-period';
import { ReportActor } from '../center/report-scope.service';
import { ReportSummaryService } from '../center/report-summary.service';
import {
  AnalysisDepth,
  BUILDER_TEMPLATE,
  BuilderCatalog,
  buildConfig,
  builderSchema,
  keyCatalog,
  previousPeriod,
  renderBuilderCatalog,
  ViewData,
} from './report-ai';
import {
  AnalysisResult,
  REPORT_AI_FEATURES,
  ReportAiAnalysisService,
} from './report-ai-analysis.service';

/** Pages added to a detailed analysis when the person may open them. */
const DETAILED_VIEWS: InsightView[] = [
  'overview',
  'deadlines',
  'workload',
  'projects',
  'approvals',
];

function localToday(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * AI for the Report Center. Report requests become validated configurations; insights are written from the
 * Report Center's own figures for exactly what the person may see. The AI never queries the database.
 */
@Injectable()
export class ReportAiService {
  constructor(
    private readonly db: PrismaService,
    private readonly reports: GeneratedReportsService,
    private readonly insights: ReportInsightsService,
    private readonly access: ReportAccessService,
    private readonly summary: ReportSummaryService,
    private readonly analysis: ReportAiAnalysisService,
    private readonly ai: AiEngineService,
    private readonly aiSettings: AiSettingsService,
  ) {}

  private async internal(workspaceId: string, userId: string): Promise<ReportActor> {
    const a = await this.reports.actor(workspaceId, userId);
    if (a.audience === 'CLIENT')
      throw new ForbiddenException({
        code: 'REPORT_AI_DENIED',
        message: 'AI report features are not available in the client portal.',
      });
    return a;
  }

  async context(workspaceId: string, userId: string) {
    const a = await this.reports.actor(workspaceId, userId);
    const [features, platform, branding] = await Promise.all([
      this.ai.availability({ userId, workspaceId }, Object.values(REPORT_AI_FEATURES)),
      this.aiSettings.platformConfig(),
      this.summary.siteBranding(a.workspaceLabel),
    ]);
    const client = a.audience === 'CLIENT';
    const byName = Object.fromEntries(
      Object.entries(REPORT_AI_FEATURES).map(([name, key]) => [
        name,
        client
          ? { available: false, reason: 'Not available in the client portal.', dailyLimit: null }
          : features[key],
      ]),
    ) as Record<keyof typeof REPORT_AI_FEATURES, (typeof features)[string]>;
    return {
      available: Object.values(byName).some((f) => f.available),
      features: byName,
      views: client ? [] : this.insights.views(a),
      branding: { siteName: branding.siteName, siteLogoUrl: branding.siteLogoUrl },
      limits: {
        maxRequestChars: 2000,
        maxAudioBytes: platform.maxAudioBytes,
        maxAudioSeconds: platform.maxAudioSeconds,
      },
    };
  }

  async transcribe(workspaceId: string, userId: string, audio: Buffer, language?: string | null) {
    const a = await this.internal(workspaceId, userId);
    const projects = await this.db.project.findMany({
      where: { workspaceId, id: { in: a.activeProjectIds }, deletedAt: null },
      select: { name: true },
      take: 30,
    });
    const r = await this.ai.transcribe({
      actor: { userId, workspaceId },
      feature: REPORT_AI_FEATURES.voice,
      audio,
      language: language || null,
      vocabulary: [
        'report',
        'overdue',
        'workload',
        'department',
        ...projects.map((p) => p.name),
      ].join(', '),
    });
    return {
      text: r.text,
      language: r.language,
      durationSeconds: r.durationSeconds,
      meta: this.analysis.publicMeta(r.meta),
    };
  }

  // ---- builder -----------------------------------------------------------------------------------------------

  async build(workspaceId: string, userId: string, input: { request: string }) {
    const a = await this.internal(workspaceId, userId);
    await this.ai.assertAvailable({ userId, workspaceId }, REPORT_AI_FEATURES.builder);
    const [options, types] = await Promise.all([
      this.reports.filterOptions(a),
      this.reports.types(a),
    ]);
    const catalog: BuilderCatalog = {
      types: types.map((t) => ({ ...t, bases: t.bases.map((b) => b.key), requires: t.requires })),
      departments: (options.departments as Array<{ id: string; name: string }>).map((d) => ({
        id: d.id,
        name: d.name,
      })),
      members: (
        options.members as Array<{ id: unknown; name?: unknown; displayName?: unknown }>
      ).map((m) => ({
        id: String(m.id),
        name: String(m.name || m.displayName || 'Member'),
      })),
      projects: options.projects.map((p) => ({ id: p.id, name: p.name })),
      formats: options.formats,
      today: localToday(a.timezone),
      timezone: a.timezone,
      personal: a.isPersonalWorkspace,
    };
    const keyed = keyCatalog(catalog);
    const { data, meta } = await this.ai.structured<Record<string, unknown>>({
      actor: { userId, workspaceId },
      feature: REPORT_AI_FEATURES.builder,
      operation: 'EXTRACT',
      template: BUILDER_TEMPLATE.key,
      inputText: input.request,
      variables: {
        request: input.request,
        catalog: renderBuilderCatalog(catalog, keyed),
        today: catalog.today,
        timezone: catalog.timezone,
      },
      schema: builderSchema(catalog, keyed),
      schemaName: 'report_request',
      temperature: 0.1,
      maxOutputTokens: 1500,
      cache: false,
    });
    const type = catalog.types.find((t) => t.key === data.reportType) || catalog.types[0];
    let columns: string[] | null = null;
    try {
      columns = (
        await this.reports.columns(
          a,
          type.key as ReportConfig['reportType'],
          (type.modes[0]?.key || 'DEFAULT') as ReportConfig['mode'],
        )
      ).columns.map((c) => c.key);
    } catch {
      columns = null;
    }
    const built = buildConfig(data, catalog, keyed, () => columns);
    let config: ReportConfig | null = null;
    let preview: unknown = null;
    let problem: { message: string; field: string | null } | null = null;
    try {
      config = parseReportConfig(built.config);
      // The same preview the builder's review step shows, with the person's own access
      preview = await this.reports.preview(a, config);
    } catch (err: unknown) {
      const body = (
        err && typeof (err as { getResponse?: unknown }).getResponse === 'function'
          ? (err as { getResponse: () => unknown }).getResponse()
          : null
      ) as { message?: string; field?: string } | null;
      problem = {
        message:
          (body && typeof body === 'object' && body.message) ||
          'This configuration needs a change before it can run.',
        field: (body && typeof body === 'object' && body.field) || null,
      };
    }
    return {
      config: config ?? built.config,
      preview,
      problem,
      explanation: built.explanation,
      unmatched: built.unmatched,
      assumptions: built.assumptions,
      warnings: built.warnings,
      meta: this.analysis.publicMeta(meta),
    };
  }

  // ---- live insights for a report page ------------------------------------------------------------------------

  async analyze(
    workspaceId: string,
    userId: string,
    input: {
      view: InsightView;
      config: unknown;
      depth: AnalysisDepth;
      compare?: boolean;
      focus?: string | null;
      outputLanguage?: string | null;
      regenerate?: boolean;
    },
  ) {
    const a = await this.internal(workspaceId, userId);
    await this.ai.assertAvailable(
      { userId, workspaceId },
      input.depth === 'quick' ? REPORT_AI_FEATURES.summary : REPORT_AI_FEATURES.analysis,
    );
    const allowed = this.insights.views(a);
    if (!allowed.includes(input.view))
      throw new ForbiddenException({
        code: 'REPORT_VIEW_DENIED',
        message: 'You do not have access to this report.',
      });
    // Report pages send their filters; the page itself decides the report type
    const config = parseReportConfig({ reportType: 'TASK', ...((input.config as object) || {}) });
    const { weekStartsOn } = await this.reports.settings(a);
    const wanted =
      input.view === 'mine'
        ? ['mine' as InsightView]
        : [
            ...new Set<InsightView>([
              input.view,
              'overview',
              ...(input.depth === 'detailed' ? DETAILED_VIEWS : []),
            ]),
          ].filter((v) => allowed.includes(v));
    // One page at a time keeps the database load of an analysis close to opening those pages
    const views: ViewData[] = [];
    let first: Insight | null = null;
    for (const v of wanted) {
      const insight = await this.insights.view(
        a,
        v,
        config,
        { page: 1, pageSize: 8 },
        weekStartsOn,
      );
      first ??= insight;
      views.push({ view: v, insight });
    }

    let comparison: { available: boolean; previousLabel: string | null; reason: string | null } = {
      available: false,
      previousLabel: null,
      reason: null,
    };
    let previous: { metrics: Insight['metrics'] } | null = null;
    let current: { metrics: Insight['metrics'] } | null = null;
    if (input.compare) {
      const now = new Date();
      const period = resolvePeriod(config.period, a.timezone, weekStartsOn, now);
      const prev = previousPeriod(period.start, period.end, a.timezone);
      const base: InsightView = input.view === 'mine' ? 'mine' : 'overview';
      if (!prev) {
        comparison.reason =
          'Choose a period with a start and an end to compare with the one before it.';
      } else {
        const prevConfig = {
          ...config,
          period: {
            ...config.period,
            preset: 'CUSTOM',
            startDate: prev.startDate,
            endDate: prev.endDate,
            startTime: null,
            endTime: null,
          },
        };
        const before = await this.insights.view(
          a,
          base,
          prevConfig,
          { page: 1, pageSize: 1 },
          weekStartsOn,
        );
        previous = { metrics: before.metrics };
        current = { metrics: views.find((v) => v.view === base)?.insight.metrics ?? [] };
        comparison = { available: true, previousLabel: before.period.label, reason: null };
      }
    }

    const lines = await this.summary.describe(a, config);
    const context =
      `Report page: ${input.view}. Period: ${first?.period.label ?? ''} (${a.timezone}). ` +
      (comparison.available ? `Compared with: ${comparison.previousLabel}. ` : '') +
      `Scope and filters: ${lines.map((l) => `${l.label}: ${l.value}`).join('; ') || 'whole workspace within your access'}.`;
    const result = await this.analysis.run(a, {
      views,
      depth: input.depth,
      context,
      previous,
      current,
      focus: input.focus,
      outputLanguage: input.outputLanguage,
      regenerate: input.regenerate,
    });
    return {
      ...result,
      period: { label: first?.period.label ?? '', timezone: a.timezone },
      comparison,
      sources: views.map((v) => v.view),
    };
  }

  /**
   * Report Center figures for an AI lookup (Part 03): the same deterministic metrics, scope and permissions as the
   * report pages, never an AI call. The workspace-wide overview is used when the person may open it, otherwise
   * their own page. A metric with no data stays null (missing), which is not the same as zero.
   */
  async metricsFor(
    workspaceId: string,
    userId: string,
    input: {
      preset:
        'THIS_WEEK' | 'LAST_WEEK' | 'LAST_7_DAYS' | 'THIS_MONTH' | 'LAST_MONTH' | 'LAST_30_DAYS';
      compare: boolean;
    },
  ) {
    const a = await this.internal(workspaceId, userId);
    const allowed = this.insights.views(a);
    const view: InsightView | null = allowed.includes('overview')
      ? 'overview'
      : allowed.includes('mine')
        ? 'mine'
        : null;
    if (!view)
      throw new ForbiddenException({
        code: 'REPORT_VIEW_DENIED',
        message: 'You do not have access to reports.',
      });
    const config = parseReportConfig({ reportType: 'TASK', period: { preset: input.preset } });
    const { weekStartsOn } = await this.reports.settings(a);
    const current = await this.insights.view(
      a,
      view,
      config,
      { page: 1, pageSize: 1 },
      weekStartsOn,
    );
    const shape = (metrics: Insight['metrics']) =>
      metrics
        .slice(0, 20)
        .map((m) => ({ key: m.key, label: m.label, value: m.value, type: m.type }));
    let previous: { label: string; metrics: ReturnType<typeof shape> } | null = null;
    if (input.compare) {
      const period = resolvePeriod(config.period, a.timezone, weekStartsOn, new Date());
      const prev = previousPeriod(period.start, period.end, a.timezone);
      if (prev) {
        const before = await this.insights.view(
          a,
          view,
          {
            ...config,
            period: {
              ...config.period,
              preset: 'CUSTOM',
              startDate: prev.startDate,
              endDate: prev.endDate,
              startTime: null,
              endTime: null,
            },
          },
          { page: 1, pageSize: 1 },
          weekStartsOn,
        );
        previous = { label: before.period.label, metrics: shape(before.metrics) };
      }
    }
    return {
      scope: view === 'overview' ? 'workspace (within your access)' : 'your own work',
      period: current.period.label,
      timezone: a.timezone,
      metrics: shape(current.metrics),
      previous,
      note: 'A null value means no data, not zero.',
    };
  }

  // ---- saved (generated) reports ----------------------------------------------------------------------------

  private async completedReport(a: ReportActor, reportId: string) {
    const report = await this.access.load(a, reportId);
    if (report.status !== 'COMPLETED')
      throw new ConflictException({
        code: 'REPORT_NOT_READY',
        message: 'Insights can be written once the report has finished.',
      });
    return report;
  }

  async savedInsights(workspaceId: string, userId: string, reportId: string) {
    const a = await this.internal(workspaceId, userId);
    const report = await this.completedReport(a, reportId);
    const row = await this.db.generatedReport.findUnique({
      where: { id: report.id },
      select: { aiInsights: true },
    });
    return { insights: (row?.aiInsights as unknown as AnalysisResult | null) ?? null };
  }

  /** Writes insights from the report's stored snapshot (the figures in its file) and keeps them on the report. */
  async reportInsights(
    workspaceId: string,
    userId: string,
    reportId: string,
    input: { depth: AnalysisDepth; outputLanguage?: string | null; regenerate?: boolean },
  ) {
    const a = await this.internal(workspaceId, userId);
    await this.ai.assertAvailable(
      { userId, workspaceId },
      input.depth === 'quick' ? REPORT_AI_FEATURES.summary : REPORT_AI_FEATURES.analysis,
    );
    const report = await this.completedReport(a, reportId);
    const snapshot = report.summaryData as unknown as {
      metrics?: Insight['metrics'];
      charts?: Insight['charts'];
      groups?: Insight['table'];
    } | null;
    if (!snapshot)
      throw new BadRequestException({
        code: 'REPORT_NO_SNAPSHOT',
        message: 'This report has no statistics to analyse. Regenerate it first.',
      });
    const result = await this.forSnapshot(a, snapshot, {
      name: report.name,
      periodLabel: report.periodLabel || '',
      timezone: report.timezone || a.timezone,
      depth: input.depth,
      outputLanguage: input.outputLanguage,
      regenerate: input.regenerate,
    });
    await this.db.generatedReport.update({
      where: { id: report.id },
      data: { aiInsights: result as unknown as Prisma.InputJsonValue },
    });
    return { insights: result };
  }

  forSnapshot(
    a: ReportActor,
    snapshot: {
      metrics?: Insight['metrics'];
      charts?: Insight['charts'];
      groups?: Insight['table'] | null;
    },
    o: {
      name: string;
      periodLabel: string;
      timezone: string;
      depth: AnalysisDepth;
      outputLanguage?: string | null;
      regenerate?: boolean;
    },
  ) {
    return this.analysis.run(a, {
      views: [
        {
          view: 'report',
          insight: {
            metrics: snapshot.metrics || [],
            charts: snapshot.charts || [],
            table: snapshot.groups || undefined,
          },
        },
      ],
      depth: o.depth,
      context: `Saved report "${o.name}". Period: ${o.periodLabel} (${o.timezone}).`,
      outputLanguage: o.outputLanguage,
      regenerate: o.regenerate,
    });
  }
}
