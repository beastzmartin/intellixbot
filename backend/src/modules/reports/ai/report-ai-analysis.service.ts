import { Injectable } from '@nestjs/common';
import { describeTarget } from '../../ai/core/language';
import { AiActor, AiEngineService, AiResultMeta } from '../../ai/services/ai-engine.service';
import { AiPromptsService } from '../../ai/services/ai-prompts.service';
import { ReportActor } from '../center/report-scope.service';
import { ReportSummaryService } from '../center/report-summary.service';
import {
  analysisSchema as analysisSchemaFor,
  ANALYSIS_TEMPLATE,
  AnalysisDepth,
  buildFacts,
  groundAnalysis,
  GroundedAnalysis,
  MIN_TASKS_FOR_TRENDS,
  REPORT_TEMPLATES,
  topicsFor,
  totalTasks,
  ViewData,
} from './report-ai';
import type { Metric } from '../center/report-insights.service';

export const REPORT_AI_FEATURES = {
  builder: 'reports.ai_builder',
  voice: 'reports.ai_voice',
  summary: 'reports.ai_summary',
  analysis: 'reports.ai_analysis',
} as const;

export interface AnalysisResult {
  status: 'READY' | 'INSUFFICIENT_DATA';
  message: string | null;
  depth: AnalysisDepth;
  limitedData: boolean;
  totalTasks: number | null;
  factCount: number;
  analysis: GroundedAnalysis | null;
  branding: { siteName: string; siteLogoUrl: string | null };
  generatedAt: string;
  meta: {
    requestId: string;
    model: string;
    cached: boolean;
    fallbackUsed: boolean;
    latencyMs: number;
    /** Provider cost: internal to the platform, never returned to workspaces. */
    costUsd?: number;
  } | null;
}

/**
 * The one place report insights are written: a numbered fact sheet from deterministic figures, one AI call
 * (economical "summary" feature for quick insights, "analysis" for detailed ones; each feature can have its own
 * model in AI settings), and grounding of every finding in those facts. Shared by live report pages, saved
 * reports and report generation (PDF and Excel files).
 */
@Injectable()
export class ReportAiAnalysisService {
  constructor(
    private readonly ai: AiEngineService,
    private readonly summary: ReportSummaryService,
    prompts: AiPromptsService,
  ) {
    for (const t of REPORT_TEMPLATES) if (!prompts.has(t.key)) prompts.register(t);
  }

  publicMeta(m: AiResultMeta) {
    return {
      requestId: m.requestId,
      model: m.model,
      cached: m.cached,
      fallbackUsed: m.fallbackUsed,
      latencyMs: m.latencyMs,
    };
  }

  async run(
    a: ReportActor,
    input: {
      views: ViewData[];
      depth: AnalysisDepth;
      context: string;
      previous?: { metrics: Metric[] } | null;
      current?: { metrics: Metric[] } | null;
      focus?: string | null;
      outputLanguage?: string | null;
      regenerate?: boolean;
    },
  ): Promise<AnalysisResult> {
    const branding = await this.summary.siteBranding(a.workspaceLabel);
    const total = totalTasks(input.views);
    const sheet = buildFacts(input.views, input.depth, input.previous, input.current);
    const base = {
      depth: input.depth,
      totalTasks: total,
      factCount: sheet.facts.length,
      branding: { siteName: branding.siteName, siteLogoUrl: branding.siteLogoUrl },
      generatedAt: new Date().toISOString(),
    };
    if (!sheet.facts.length || total === 0) {
      // Nothing to analyse: say so plainly and spend nothing
      return {
        ...base,
        status: 'INSUFFICIENT_DATA',
        message:
          'There is no data for this period and scope yet, so there is nothing to analyse. Widen the period or filters.',
        limitedData: true,
        analysis: null,
        meta: null,
      };
    }
    const topics = topicsFor(
      input.views.map((v) => v.view),
      Boolean(input.previous && input.current),
    );
    const limited = total !== null && total < MIN_TASKS_FOR_TRENDS;
    const actor: AiActor = { userId: a.userId, workspaceId: a.workspaceId };
    const { data, meta } = await this.ai.structured({
      actor,
      feature: input.depth === 'quick' ? REPORT_AI_FEATURES.summary : REPORT_AI_FEATURES.analysis,
      operation: 'SUMMARIZE',
      template: ANALYSIS_TEMPLATE.key,
      inputText: sheet.text(),
      variables: {
        facts: sheet.text(),
        context: `${input.context}${limited ? ` Only ${total} task(s) are in scope: say that trends cannot be judged reliably.` : ''}`,
        depth:
          input.depth === 'quick'
            ? 'Quick summary: a one-line headline, an executive summary of two or three sentences, up to 3 findings and up to 3 recommendations.'
            : 'Detailed analysis: headline, executive summary, findings for each topic the facts support (completion trends, overdue, workload, project health, approvals, comparison), and up to 5 recommendations.',
        focus: (input.focus || '').slice(0, 300),
        siteName: branding.siteName,
        languageInstruction: input.outputLanguage
          ? `Write the answer in ${describeTarget(input.outputLanguage)}.`
          : 'Write in clear, plain English.',
      },
      schema: analysisSchemaFor(sheet.refs(), topics, input.depth),
      schemaName: 'report_insights',
      temperature: input.regenerate ? 0.6 : 0.2,
      maxOutputTokens: input.depth === 'quick' ? 1500 : 3500,
      // Same facts and settings give the same answer from the workspace cache, unless asked again
      cache: !input.regenerate,
    });
    return {
      ...base,
      status: 'READY',
      message: null,
      limitedData: limited,
      analysis: groundAnalysis(data, sheet, topics),
      meta: this.publicMeta(meta),
    };
  }
}
