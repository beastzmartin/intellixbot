'use client';

/**
 * "Ask for a report": a request in plain words or by voice becomes a report configuration, checked by the server
 * with the person's own access. The result opens in the normal report builder for review and generation.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, RotateCcw, Wand2 } from 'lucide-react';
import { AiError, AiLoading, AiMetaLine, AiNotice, aiInputClass } from '@/components/ai/AiParts';
import { errorText } from '@/components/ideas/IdeaShared';
import { VoiceCapture } from '@/components/tasks/ai/VoiceCapture';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { BuiltReport, ReportAiContext, aiReportsApi } from '@/lib/api/ai-reports.api';
import type { ReportConfig } from '@/lib/api/report-center.api';

const EXAMPLES = [
  'Overdue tasks by department for last month',
  'Everything Sales completed this quarter, grouped by person, as PDF',
  'Pichle hafte ke pending approvals',
];

export function AiReportRequest({
  open, workspaceId, onClose, onOpenBuilder,
}: { open: boolean; workspaceId: string; onClose: () => void; onOpenBuilder: (config: ReportConfig) => void }) {
  const [ctx, setCtx] = useState<ReportAiContext | null>(null);
  const [ctxError, setCtxError] = useState('');
  const [request, setRequest] = useState('');
  const [built, setBuilt] = useState<BuiltReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setRequest('');
    setBuilt(null);
    setError('');
    aiReportsApi.context(workspaceId).then(setCtx).catch((e) => setCtxError(errorText(e)));
  }, [open, workspaceId]);

  const build = async () => {
    if (!request.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      setBuilt(await aiReportsApi.build(workspaceId, request.trim()));
    } catch (e) {
      setError(errorText(e, 'The request could not be turned into a report.'));
    } finally {
      setBusy(false);
    }
  };

  const f = ctx?.features;
  const p = built?.preview;

  return (
    <Dialog isOpen={open} onClose={() => !busy && onClose()} title="Ask for a report" description="Say what you need. AI sets up the report; you review it in the builder before anything is generated." className="max-w-2xl">
      <div className="max-h-[70vh] space-y-4 overflow-y-auto p-6">
        {ctxError && <AiError message={ctxError} />}
        {!ctx && !ctxError && <AiLoading label="Checking AI availability…" lines={2} />}
        {ctx && !f?.builder.available && <AiNotice tone="warning">{f?.builder.reason}</AiNotice>}
        {ctx && f?.builder.available && (
          <>
            <div>
              <label htmlFor="ai-report-request" className="mb-1.5 block text-[13px] font-medium text-foreground">What should the report show?</label>
              <textarea
                id="ai-report-request"
                ref={ref}
                autoFocus
                rows={3}
                maxLength={ctx.limits.maxRequestChars}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void build();
                  }
                }}
                placeholder="Period, people, departments or projects, what to include, and how to group it"
                className={aiInputClass}
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {EXAMPLES.map((x) => (
                  <button key={x} type="button" onClick={() => setRequest(x)} className="rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-surface-hover hover:text-foreground">{x}</button>
                ))}
              </div>
            </div>
            {f.voice.available && (
              <VoiceCapture
                workspaceId={workspaceId}
                maxSeconds={Math.min(ctx.limits.maxAudioSeconds, 120)}
                maxBytes={ctx.limits.maxAudioBytes}
                disabled={busy}
                transcribeWith={(blob, name, lang) => aiReportsApi.transcribe(workspaceId, blob, name, lang)}
                onTranscript={(t) => {
                  setRequest((cur) => (cur.trim() ? `${cur.trim()} ${t}` : t));
                  setTimeout(() => ref.current?.focus(), 0);
                }}
              />
            )}
            {busy && <AiLoading label="Setting up the report…" />}
            {error && <AiError message={error} onRetry={build} busy={busy} />}

            {built && !busy && (
              <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
                {built.explanation && <p className="text-[13px] text-foreground">{built.explanation}</p>}
                {p ? (
                  <>
                    <dl className="grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-[10rem_1fr]">
                      {p.summary.map((l) => (
                        <React.Fragment key={l.label}>
                          <dt className="text-muted-foreground">{l.label}</dt>
                          <dd className="text-foreground">{l.value}</dd>
                        </React.Fragment>
                      ))}
                      <dt className="text-muted-foreground">Columns</dt>
                      <dd className="text-foreground">{p.columns.map((c) => c.label).join(', ')}</dd>
                    </dl>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      About {p.estimatedCount.toLocaleString()}{p.estimateCapped ? '+' : ''} records today · {p.period.label}
                    </p>
                  </>
                ) : (
                  built.problem && <AiNotice tone="warning">{built.problem.message}</AiNotice>
                )}
                {built.unmatched.length > 0 && <AiNotice tone="warning">Not found in this workspace (left out): {built.unmatched.join(', ')}.</AiNotice>}
                {built.warnings.map((w) => <AiNotice key={w} tone="warning">{w}</AiNotice>)}
                {built.assumptions.length > 0 && <AiNotice>Assumed: {built.assumptions.join('; ')}</AiNotice>}
                <AiMetaLine meta={built.meta} />
              </div>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-border px-6 py-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          {built && (
            <Button type="button" variant="secondary" onClick={build} loading={busy}>
              {!busy && <RotateCcw className="h-4 w-4" strokeWidth={1.5} />} Try again
            </Button>
          )}
          {!built ? (
            <Button type="button" onClick={build} loading={busy} disabled={!request.trim() || !f?.builder.available}>
              {!busy && <Wand2 className="h-4 w-4" strokeWidth={1.5} />} Set up report
            </Button>
          ) : (
            <Button type="button" onClick={() => onOpenBuilder(built.config)} disabled={busy}>
              Review in builder <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </Button>
          )}
      </div>
    </Dialog>
  );
}
