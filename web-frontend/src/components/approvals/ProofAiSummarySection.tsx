'use client';

import React, { useState } from 'react';
import { AlertTriangle, FileCheck2, FileWarning, Sparkles } from 'lucide-react';
import { AiError, AiLoading, AiMetaLine, AiNotice } from '@/components/ai/AiParts';
import { StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { tasksApi, type TaskProofAiSummaryResult } from '@/lib/api/tasks.api';
import { formatWorkspaceAiError } from '@/lib/api/ai-workspace.api';
import { cn } from '@/lib/utils';

export interface ProofAiSummarySectionProps {
  workspaceId: string;
  taskId: string;
  proofId?: string;
  className?: string;
}

export function ProofAiSummarySection({
  workspaceId,
  taskId,
  proofId,
  className,
}: ProofAiSummarySectionProps) {
  const [result, setResult] = useState<TaskProofAiSummaryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSummary = async () => {
    if (loading || !workspaceId || !taskId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await tasksApi.summarizeCompletionProof(workspaceId, taskId, proofId);
      setResult(data);
    } catch (err) {
      setError(formatWorkspaceAiError(err, 'Proof evidence summary could not be generated.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={cn(premiumCard, 'space-y-3 border-info/25 bg-info/[0.03] p-3.5 text-xs', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary-ink" aria-hidden />
            AI Advisory Proof Review Aid
            <StatusPill tone="warning">Unverified · Human approval required</StatusPill>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Summarizes submitted notes and image/text evidence to help human review. AI observations never approve tasks or satisfy mandatory proof rules.
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" loading={loading} disabled={loading} onClick={() => void runSummary()}>
          <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          {result ? 'Refresh AI summary' : 'Summarize evidence'}
        </Button>
      </div>

      {loading && <AiLoading label="Inspecting submitted proof evidence…" lines={3} />}
      {error && <AiError message={error} onRetry={() => void runSummary()} busy={loading} />}

      {result && (
        <div className="space-y-3 border-t border-border/70 pt-3">
          <AiNotice tone="warning">{result.notice}</AiNotice>

          {/* Source evidence coverage disclosure */}
          <div className="flex flex-wrap gap-2">
            {result.analysedFiles.map((f) => (
              <span
                key={f.attachmentId}
                className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] text-success-ink"
              >
                <FileCheck2 className="h-3 w-3" aria-hidden />
                Analysed: {f.fileName}
              </span>
            ))}
            {result.notAnalysed.map((f, idx) => (
              <span
                key={`${f.fileName}:${idx}`}
                className="inline-flex items-center gap-1 rounded-md border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] text-warning-ink"
              >
                <FileWarning className="h-3 w-3" aria-hidden />
                Skipped: {f.fileName} ({f.reason})
              </span>
            ))}
          </div>

          {result.status === 'NO_ANALYSABLE_EVIDENCE' || !result.summary ? (
            <p className="rounded-lg border border-border bg-background/60 p-2.5 text-muted-foreground">
              No notes, links, images, or text attachments in this proof submission could be analysed automatically. Inspect the raw attachments above directly.
            </p>
          ) : (
            <div className="space-y-2.5 rounded-xl border border-border bg-background/70 p-3">
              <div>
                <p className="font-semibold text-foreground">AI overview (advisory observation)</p>
                <p className="mt-0.5 whitespace-pre-wrap text-foreground">{result.summary.overview}</p>
              </div>

              {result.summary.relevantObservations.length > 0 && (
                <div>
                  <p className="font-medium text-muted-foreground">Observations matched against task</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-foreground">
                    {result.summary.relevantObservations.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}

              {result.summary.visibleElements.length > 0 && (
                <div>
                  <p className="font-medium text-muted-foreground">Visible elements</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-foreground">
                    {result.summary.visibleElements.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}

              {result.summary.visibleText.length > 0 && (
                <div>
                  <p className="font-medium text-muted-foreground">Visible text / numbers read</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 font-mono text-[11px] text-foreground">
                    {result.summary.visibleText.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}

              {result.summary.potentialInconsistencies.length > 0 && (
                <div className="rounded-lg border border-warning/30 bg-warning/10 p-2 text-warning-ink">
                  <p className="flex items-center gap-1 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Potential inconsistencies to verify
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {result.summary.potentialInconsistencies.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}

              {result.summary.missingOrUnclear.length > 0 && (
                <div>
                  <p className="font-medium text-muted-foreground">Missing or unclear evidence</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-foreground">
                    {result.summary.missingOrUnclear.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}

              {result.summary.questionsForReviewer.length > 0 && (
                <div>
                  <p className="font-medium text-muted-foreground">Questions for human reviewer</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-foreground">
                    {result.summary.questionsForReviewer.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}

          {result.meta && (
            <AiMetaLine
              meta={{
                requestId: result.meta.requestId,
                model: result.meta.model,
                cached: result.meta.cached,
                fallbackUsed: false,
                latencyMs: result.meta.latencyMs,
              }}
              note={`Proof v${result.proof.version} · ${result.meta.latencyMs} ms`}
            />
          )}
        </div>
      )}
    </div>
  );
}
