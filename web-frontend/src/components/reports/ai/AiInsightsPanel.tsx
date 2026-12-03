'use client';

/**
 * AI insights for a report page or a saved report. Every figure shown comes from the Report Center; the AI only
 * writes the words, and each finding lists the figures it rests on. Numbers in the text that match no figure are
 * flagged. Nothing runs until the person asks, so opening a report costs nothing.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, ClipboardCopy, RotateCcw, Wand2 } from 'lucide-react';
import { AiError, AiLoading, AiMetaLine, AiNotice, aiInputClass } from '@/components/ai/AiParts';
import { Button } from '@/components/ui/Button';
import { errorText } from '@/components/ideas/IdeaShared';
import { AnalysisDepth, AnalysisResult, Fact, LiveAnalysis, ReportAiContext, aiReportsApi } from '@/lib/api/ai-reports.api';
import type { InsightView, ReportConfig } from '@/lib/api/report-center.api';
import { cn } from '@/lib/utils';
import { plainText } from '@/lib/reports/ai-insights';

type Source = { kind: 'live'; view: InsightView; config: ReportConfig } | { kind: 'saved'; reportId: string };

const PRIORITY_TONE: Record<string, string> = {
  HIGH: 'bg-destructive/10 text-destructive',
  MEDIUM: 'bg-warning/10 text-warning',
  LOW: 'bg-muted text-muted-foreground',
};

function Evidence({ facts }: { facts: Fact[] }) {
  return (
    <ul aria-label="Figures this is based on" className="mt-1.5 flex flex-wrap gap-1">
      {facts.map((f) => (
        <li key={f.ref} title={f.label} className="max-w-full truncate rounded-md border border-border bg-background px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
          {f.label.split(' › ').slice(-2).join(' › ')} <span className="font-medium text-foreground">{f.display}</span>
        </li>
      ))}
    </ul>
  );
}

function Unverified({ numbers }: { numbers: number[] }) {
  if (!numbers.length) return null;
  return (
    <p className="mt-1 text-[11px] text-warning">
      Not found in the report’s figures: {numbers.join(', ')}. Check these before relying on them.
    </p>
  );
}

export function AiInsightsPanel({ workspaceId, source, compact }: { workspaceId: string; source: Source; compact?: boolean }) {
  const [ctx, setCtx] = useState<ReportAiContext | null>(null);
  const [depth, setDepth] = useState<AnalysisDepth>('quick');
  const [compare, setCompare] = useState(false);
  const [focus, setFocus] = useState('');
  const [result, setResult] = useState<AnalysisResult | LiveAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(!compact);
  const [copied, setCopied] = useState(false);
  const basis = useRef('');
  const key = useMemo(() => JSON.stringify(source), [source]);

  useEffect(() => {
    aiReportsApi.context(workspaceId).then(setCtx).catch(() => setCtx(null));
  }, [workspaceId]);
  useEffect(() => {
    if (source.kind !== 'saved') return;
    aiReportsApi.saved(workspaceId, source.reportId).then((r) => setResult(r.insights)).catch(() => undefined);
  }, [workspaceId, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const feature = depth === 'quick' ? ctx?.features.summary : ctx?.features.analysis;
  const stale = source.kind === 'live' && result && basis.current && basis.current !== key;

  const run = async (regenerate = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setOpen(true);
    try {
      if (source.kind === 'live') {
        basis.current = key;
        setResult(await aiReportsApi.analyze(workspaceId, { view: source.view, config: source.config, depth, compare, focus: focus.trim() || undefined, regenerate }));
      } else {
        setResult((await aiReportsApi.write(workspaceId, source.reportId, { depth, regenerate })).insights);
      }
    } catch (e) {
      setError(errorText(e, 'Insights could not be written.'));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!result) return;
    await navigator.clipboard?.writeText(plainText(result)).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!ctx) return null;
  if (!ctx.features.summary.available && !ctx.features.analysis.available) {
    return compact ? null : <AiNotice>AI insights: {ctx.features.summary.reason}</AiNotice>;
  }
  const live = result && 'comparison' in result ? (result as LiveAnalysis) : null;
  const a = result?.analysis;

  return (
    <section aria-label="AI insights" className="rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <Wand2 className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
          <span className="text-[13px] font-semibold text-foreground">AI insights</span>
          <span className="truncate text-xs text-muted-foreground">by {ctx.branding.siteName} · figures from the report, words from AI</span>
          {open ? <ChevronUp className="ml-auto h-4 w-4 text-muted-foreground" /> : <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground" />}
        </button>
      </div>
      {open && (
        <div className="space-y-3 border-t border-border px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div role="radiogroup" aria-label="Depth" className="inline-flex rounded-lg border border-border p-0.5">
              {(['quick', 'detailed'] as AnalysisDepth[]).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={depth === d} onClick={() => setDepth(d)}
                  className={cn('rounded-md px-2.5 py-1 text-xs font-medium', depth === d ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  {d === 'quick' ? 'Quick summary' : 'Detailed analysis'}
                </button>
              ))}
            </div>
            {source.kind === 'live' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-foreground">
                <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Compare with previous period
              </label>
            )}
            {source.kind === 'live' && depth === 'detailed' && (
              <input className={cn(aiInputClass, 'h-8 w-56 py-1 text-xs')} maxLength={300} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Optional focus, e.g. Sales delays" aria-label="Focus" />
            )}
            <div className="ml-auto flex gap-2">
              {result?.analysis && (
                <Button type="button" size="sm" variant="ghost" onClick={copy}>
                  {copied ? <Check className="h-3.5 w-3.5" strokeWidth={1.5} /> : <ClipboardCopy className="h-3.5 w-3.5" strokeWidth={1.5} />} {copied ? 'Copied' : 'Copy'}
                </Button>
              )}
              <Button type="button" size="sm" variant={result ? 'secondary' : 'primary'} onClick={() => run(Boolean(result))} loading={busy} disabled={!feature?.available}
                title={feature?.available ? undefined : feature?.reason || undefined}>
                {!busy && (result ? <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> : <Wand2 className="h-3.5 w-3.5" strokeWidth={1.5} />)}
                {result ? 'Regenerate' : 'Generate insights'}
              </Button>
            </div>
          </div>
          {feature && !feature.available && <AiNotice tone="warning">{feature.reason}</AiNotice>}
          {!result && !busy && !error && (
            <p className="text-xs text-muted-foreground">
              Writes an executive summary, findings on completion, overdue work, workload, project health and approvals, and recommendations, using only this report’s figures and your access.
            </p>
          )}
          {busy && <AiLoading label={depth === 'quick' ? 'Reading the figures…' : 'Analysing the figures across report pages…'} lines={depth === 'quick' ? 3 : 5} />}
          {error && <AiError message={error} onRetry={() => run(Boolean(result))} busy={busy} />}
          {stale && !busy && <AiNotice tone="warning">The filters changed after these insights were written. Regenerate to match what is on the page.</AiNotice>}

          {result && !busy && result.status === 'FAILED' && <AiNotice tone="warning">AI insights were not added when this report was generated: {result.message}</AiNotice>}
          {result && !busy && result.status === 'INSUFFICIENT_DATA' && <AiNotice>{result.message}</AiNotice>}
          {result && !busy && a && (
            <div className="space-y-3">
              <div>
                {a.headline && <p className="text-[15px] font-semibold text-foreground">{a.headline}</p>}
                <p className="mt-1 text-[13px] leading-relaxed text-foreground">{a.executiveSummary}</p>
                <Unverified numbers={a.summaryUnverified} />
              </div>
              {live?.comparison.available && <p className="text-xs text-muted-foreground">Compared with {live.comparison.previousLabel}. Changes are calculated by the report.</p>}
              {live && !live.comparison.available && live.comparison.reason && <AiNotice>{live.comparison.reason}</AiNotice>}
              {result.limitedData && <AiNotice tone="warning">There is very little data in this scope, so trends may not be reliable.</AiNotice>}

              {a.sections.length > 0 && (
                <div className="grid gap-2 lg:grid-cols-2">
                  {a.sections.map((s, i) => (
                    <article key={i} className="rounded-lg border border-border bg-background p-3">
                      <h4 className="text-xs font-semibold text-muted-foreground">{s.title}</h4>
                      <p className="mt-0.5 text-[13px] text-foreground">{s.summary}</p>
                      <Evidence facts={s.evidence} />
                      <Unverified numbers={s.unverified} />
                    </article>
                  ))}
                </div>
              )}
              {a.recommendations.length > 0 && (
                <div>
                  <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">Recommendations</h4>
                  <ol className="space-y-2">
                    {a.recommendations.map((r, i) => (
                      <li key={i} className="rounded-lg border border-border bg-background p-3">
                        <div className="flex items-start gap-2">
                          <span className="text-[13px] font-medium text-foreground">{i + 1}. {r.title}</span>
                          <span className={cn('ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium', PRIORITY_TONE[r.priority])}>{r.priority.toLowerCase()}</span>
                        </div>
                        {r.detail && <p className="text-[13px] text-foreground">{r.detail}</p>}
                        <Evidence facts={r.evidence} />
                        <Unverified numbers={r.unverified} />
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {a.dataGaps.length > 0 && <AiNotice>Data gaps: {a.dataGaps.join(' ')}</AiNotice>}
              {a.dropped > 0 && <p className="text-[11px] text-muted-foreground">{a.dropped} finding{a.dropped === 1 ? ' was' : 's were'} left out because {a.dropped === 1 ? 'it' : 'they'} cited no figures.</p>}
              <AiMetaLine meta={result.meta} note={`${result.factCount} figures read${result.generatedAt ? ` · ${new Date(result.generatedAt).toLocaleString()}` : ''}`} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
