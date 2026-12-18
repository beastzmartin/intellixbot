'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Send, ShieldCheck, Sparkles, Wrench } from 'lucide-react';
import { AiError, AiLoading, AiMetaLine, AiNotice, aiInputClass } from '@/components/ai/AiParts';
import { StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { aiBillingApi, type AiBillingOverview } from '@/lib/api/ai-billing.api';
import {
  SUGGESTED_ASK_PROMPTS,
  aiWorkspaceApi,
  formatWorkspaceAiError,
  type WorkspaceAskResponse,
} from '@/lib/api/ai-workspace.api';
import { cn } from '@/lib/utils';

interface Exchange {
  id: string;
  question: string;
  response: WorkspaceAskResponse;
  askedAt: string;
}

const LOOKUP_LABEL: Record<string, string> = {
  list_my_tasks: 'My tasks',
  upcoming_deadlines: 'Upcoming deadlines',
  find_task_status: 'Task search',
  my_attendance: 'My attendance',
  project_progress: 'Project progress',
  report_metrics: 'Report metrics',
};

export interface WorkspaceAiAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  workspaceName?: string | null;
}

export function WorkspaceAiAssistantDrawer({
  open,
  onClose,
  workspaceId,
  workspaceName,
}: WorkspaceAiAssistantDrawerProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [billing, setBilling] = useState<AiBillingOverview | null>(null);
  const inFlightRef = useRef(false);

  // Reset history cleanly on workspace change to preserve strict workspace isolation
  useEffect(() => {
    setExchanges([]);
    setQuestion('');
    setError(null);
    setBilling(null);
  }, [workspaceId]);

  useEffect(() => {
    if (!open || !workspaceId) return;
    let alive = true;
    aiBillingApi
      .overview(workspaceId)
      .then((res) => alive && setBilling(res))
      .catch(() => alive && setBilling(null));
    return () => {
      alive = false;
    };
  }, [open, workspaceId]);

  const askFeatureState = useMemo(() => {
    if (!billing?.features) return null;
    for (const group of billing.features) {
      const match = group.features.find(
        (f) => f.key === 'assistant.ask' || f.key === 'assistant' || f.label.toLowerCase().includes('ask'),
      );
      if (match) return match;
    }
    return null;
  }, [billing]);

  const isDisabledByPolicy = askFeatureState ? !askFeatureState.available : false;
  const remainingCreditsExhausted =
    billing &&
    !billing.billing.unlimited &&
    billing.billing.mode !== 'PLATFORM_INCLUDED' &&
    billing.credits.balanceUsd <= 0 &&
    billing.credits.includedUsd <= 0 &&
    billing.credits.trialUsd <= 0;

  const submitQuestion = async (rawPrompt: string) => {
    const q = rawPrompt.trim();
    if (!q || inFlightRef.current || asking) return;
    if (q.length > 2000) {
      setError('Keep questions under 2,000 characters.');
      return;
    }
    inFlightRef.current = true;
    setAsking(true);
    setError(null);
    try {
      const res = await aiWorkspaceApi.ask(workspaceId, q);
      setExchanges((prev) => [
        ...prev,
        {
          id: res.meta.requestId || String(Date.now()),
          question: q,
          response: res,
          askedAt: new Date().toLocaleTimeString(),
        },
      ]);
      setQuestion('');
    } catch (err) {
      setError(formatWorkspaceAiError(err));
    } finally {
      inFlightRef.current = false;
      setAsking(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="side"
      title="Workspace AI Assistant"
      description={workspaceName ? `Scoped strictly to ${workspaceName}` : 'Permission-aware read-only lookups'}
    >
      <div className="flex h-full flex-col justify-between gap-4 p-5">
        <div className="space-y-4">
          <div className={cn(premiumCard, 'space-y-2 p-3.5 text-xs')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <ShieldCheck className="h-4 w-4 text-primary-ink" aria-hidden />
                Permission-scoped read-only assistant
              </span>
              {billing && (
                <span className="tabular-nums text-muted-foreground">
                  {billing.requestsRemaining !== null
                    ? `${billing.requestsRemaining} AI requests left`
                    : billing.billing.modeLabel}
                </span>
              )}
            </div>
            <AiNotice>
              Answers use only live read-only lookups run with your own permissions (tasks, your attendance, visible projects, report metrics). It cannot view confidential HR records of others or alter data.
            </AiNotice>
            {isDisabledByPolicy && askFeatureState?.reason && (
              <p role="alert" className="rounded-lg bg-warning/10 p-2 text-warning-ink">
                {askFeatureState.reason}
              </p>
            )}
            {remainingCreditsExhausted && (
              <p role="alert" className="rounded-lg bg-warning/10 p-2 text-warning-ink">
                AI workspace wallet balance appears empty. Requests may be declined until credits are added.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Suggested prompts</p>
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTED_ASK_PROMPTS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={asking || isDisabledByPolicy}
                  onClick={() => void submitQuestion(item.question)}
                  className="rounded-full border border-border bg-background px-2.5 py-1 text-xs text-foreground transition-colors hover:border-primary/40 hover:bg-muted disabled:opacity-50"
                >
                  <Sparkles className="mr-1 inline h-3 w-3 text-primary-ink" aria-hidden />
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {error && <AiError message={error} onRetry={question.trim() ? () => void submitQuestion(question) : undefined} busy={asking} />}

          {asking && <AiLoading label="Running authorized workspace lookups and drafting answer…" lines={4} />}

          <div className="space-y-3" aria-live="polite">
            {exchanges.map((ex) => (
              <article key={ex.id} className={cn(premiumCard, 'space-y-2.5 p-4')}>
                <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2">
                  <p className="text-xs font-semibold text-foreground">{ex.question}</p>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{ex.askedAt}</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusPill tone="info">Advisory answer</StatusPill>
                  {ex.response.lookups.map((lk, idx) => (
                    <span
                      key={`${lk.name}:${idx}`}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      <Wrench className="h-3 w-3" aria-hidden />
                      {LOOKUP_LABEL[lk.name] || lk.name}: {lk.status.toLowerCase()}
                    </span>
                  ))}
                </div>

                <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                  {ex.response.answer}
                </p>

                <AiMetaLine
                  meta={{
                    requestId: ex.response.meta.requestId,
                    model: ex.response.meta.model,
                    fallbackUsed: ex.response.meta.fallbackUsed,
                    cached: false,
                    latencyMs: ex.response.meta.latencyMs,
                  }}
                  note={`${ex.response.meta.latencyMs} ms`}
                />
              </article>
            ))}
          </div>
        </div>

        <form onSubmit={handleFormSubmit} className="sticky bottom-0 space-y-2 border-t border-border bg-surface pt-3">
          <label htmlFor="ws-ai-question" className="block text-xs font-medium text-foreground">
            Ask about your tasks, projects, attendance or reports
          </label>
          <textarea
            id="ws-ai-question"
            rows={3}
            maxLength={2000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Which tasks on my plates are overdue?"
            className={aiInputClass}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">{question.length}/2000</span>
            <Button
              type="submit"
              size="sm"
              loading={asking}
              disabled={asking || !question.trim() || isDisabledByPolicy}
            >
              <Send className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Ask assistant
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
