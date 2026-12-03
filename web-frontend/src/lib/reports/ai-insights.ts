import type { AnalysisResult } from '../api/ai-reports.api';

/** The insights as plain text, for copying into a message or document. */
export function plainText(r: AnalysisResult): string {
  const a = r.analysis;
  if (!a) return r.message || '';
  return [
    a.headline,
    a.executiveSummary,
    ...a.sections.map((s) => `${s.title}\n${s.summary}\nBased on: ${s.evidence.map((f) => `${f.label} = ${f.display}`).join('; ')}`),
    a.recommendations.length
      ? `Recommendations\n${a.recommendations.map((x, i) => `${i + 1}. ${x.title} (${x.priority.toLowerCase()}): ${x.detail}`).join('\n')}`
      : '',
    a.dataGaps.length ? `Data gaps: ${a.dataGaps.join(' ')}` : '',
    `Written by AI from report figures (${r.branding.siteName}).`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
