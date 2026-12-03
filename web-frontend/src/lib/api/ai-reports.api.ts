import { apiClient } from './client';
import type { FeatureState, AiResultMeta } from './ai-ideas.api';
import type { InsightView, ReportConfig, ReportPreview } from './report-center.api';

export type AnalysisDepth = 'quick' | 'detailed';
export type ReportAiFeature = 'builder' | 'voice' | 'summary' | 'analysis';

export interface ReportAiContext {
  available: boolean;
  features: Record<ReportAiFeature, FeatureState>;
  views: InsightView[];
  branding: { siteName: string; siteLogoUrl: string | null };
  limits: { maxRequestChars: number; maxAudioBytes: number; maxAudioSeconds: number };
}

export interface Fact {
  ref: string;
  label: string;
  value: number;
  display: string;
  kind: 'metric' | 'chart' | 'row' | 'change';
  source: string;
}

export interface Finding {
  topic: string;
  title: string;
  summary: string;
  evidence: Fact[];
  unverified: number[];
}

export interface Recommendation {
  title: string;
  detail: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  evidence: Fact[];
  unverified: number[];
}

export interface GroundedAnalysis {
  headline: string;
  executiveSummary: string;
  summaryUnverified: number[];
  sections: Finding[];
  recommendations: Recommendation[];
  dataGaps: string[];
  dropped: number;
}

export interface AnalysisResult {
  status: 'READY' | 'INSUFFICIENT_DATA' | 'FAILED';
  message: string | null;
  depth: AnalysisDepth;
  limitedData: boolean;
  totalTasks: number | null;
  factCount: number;
  analysis: GroundedAnalysis | null;
  branding: { siteName: string; siteLogoUrl: string | null };
  generatedAt: string;
  meta: AiResultMeta | null;
}

export interface LiveAnalysis extends AnalysisResult {
  period: { label: string; timezone: string };
  comparison: { available: boolean; previousLabel: string | null; reason: string | null };
  sources: InsightView[];
}

export interface BuiltReport {
  config: ReportConfig;
  preview: ReportPreview | null;
  problem: { message: string; field: string | null } | null;
  explanation: string;
  unmatched: string[];
  assumptions: string[];
  warnings: string[];
  meta: AiResultMeta;
}

const base = (ws: string) => `/workspaces/${ws}/ai/reports`;
const AI_TIMEOUT = 150_000;
const post = <T>(path: string, body: unknown) => apiClient<T>(path, { method: 'POST', body: JSON.stringify(body), timeoutMs: AI_TIMEOUT });

export const aiReportsApi = {
  context: (ws: string) => apiClient<ReportAiContext>(`${base(ws)}/context`),
  transcribe: (ws: string, audio: Blob, fileName: string, language?: string) => {
    const form = new FormData();
    form.append('file', audio, fileName);
    if (language) form.append('language', language);
    return apiClient<{ text: string }>(`${base(ws)}/transcribe/upload`, { method: 'POST', body: form, timeoutMs: 400_000 });
  },
  build: (ws: string, request: string) => post<BuiltReport>(`${base(ws)}/build`, { request }),
  analyze: (
    ws: string,
    body: { view: InsightView; config: ReportConfig; depth: AnalysisDepth; compare?: boolean; focus?: string; regenerate?: boolean },
  ) => post<LiveAnalysis>(`${base(ws)}/analyze`, body),
  saved: (ws: string, reportId: string) => apiClient<{ insights: AnalysisResult | null }>(`${base(ws)}/generated/${reportId}/insights`),
  write: (ws: string, reportId: string, body: { depth: AnalysisDepth; regenerate?: boolean }) =>
    post<{ insights: AnalysisResult }>(`${base(ws)}/generated/${reportId}/insights`, body),
};
