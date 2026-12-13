'use client';

import React, { useMemo, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, ChevronDown, ChevronRight, Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { aiTasksApi, type AiTaskContext, type CreateResult, type DraftWarning, type TaskDraft } from '@/lib/api/ai-tasks.api';
import {
  blankDraft,
  clearFieldWarnings,
  deadlineLabel,
  draftsToCreate,
  hasBlockingIssue,
  localWarnings,
  mergeWarnings,
  namesSummary,
  newIdempotencyKey,
  priorityLabel,
  recurrenceLabel,
  withoutDraft,
} from '@/lib/tasks/ai-task-creator';
import { cn } from '@/lib/utils';
import { AiDraftEditor, WarningList } from '../ai/AiDraftEditor';

export interface AiBatch {
  instruction: string;
  drafts: TaskDraft[];
  warnings: DraftWarning[];
  requestId?: string;
  outputLanguage?: string;
}

const errorText = (err: unknown, fallback: string) => {
  const e = err as { message?: string; code?: string };
  if (e?.code === 'REQUEST_TIMEOUT') return 'The AI took too long to answer. Please try again.';
  if (e?.code === 'NETWORK_ERROR') return 'You seem to be offline. Check the connection and try again.';
  return e?.message || fallback;
};

/**
 * Shown inside the task composer when AI finds more than one task in what the person wrote.
 * Each task can be edited, left out, removed or partly regenerated; one button creates the chosen ones.
 * Creation goes through the AI create endpoint with an idempotency key, so a retry never duplicates.
 */
export function AiDraftReviewPanel({
  workspaceId,
  ctx,
  batch,
  onBack,
  onCreated,
  onFinish,
}: {
  workspaceId: string;
  ctx: AiTaskContext;
  batch: AiBatch;
  /** Back to the single-task form (the batch is discarded). */
  onBack: () => void;
  onCreated: (result: CreateResult) => void;
  /** Close the composer after the person has seen the result. */
  onFinish: () => void;
}) {
  const withLocal = (d: TaskDraft) => ({ ...d, warnings: mergeWarnings(d.warnings, localWarnings(d, ctx)) });
  const [drafts, setDrafts] = useState<TaskDraft[]>(() => batch.drafts.map(withLocal));
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busyRef, setBusyRef] = useState<string | null>(null);
  const [cardError, setCardError] = useState<Record<string, string>>({});
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [checking, setChecking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateResult | null>(null);

  const included = useMemo(() => draftsToCreate(drafts, excluded), [drafts, excluded]);
  const blocking = included.filter((d) => hasBlockingIssue(d.warnings));

  const update = (ref: string, next: TaskDraft, field?: string) =>
    setDrafts((all) => all.map((d) => (d.ref === ref ? withLocal(field ? clearFieldWarnings(next, field) : next) : d)));

  const assist = (d: TaskDraft) => async (action: Parameters<typeof aiTasksApi.assist>[1]['action'], input: { text?: string; targetLanguage?: string }) => {
    setCardError((e) => ({ ...e, [d.ref]: '' }));
    try {
      const r = await aiTasksApi.assist(workspaceId, { action, ...input });
      return r.text ?? null;
    } catch (err) {
      setCardError((e) => ({ ...e, [d.ref]: errorText(err, 'The AI action did not work.') }));
      return null;
    }
  };

  const suggest = (d: TaskDraft) => async (kind: 'checklist' | 'subtasks') => {
    setCardError((e) => ({ ...e, [d.ref]: '' }));
    try {
      const existing = kind === 'checklist' ? d.checklist : d.subtasks.map((s) => s.title);
      const r = await aiTasksApi.assist(workspaceId, { action: kind, title: d.title, description: d.description, existing });
      setDrafts((all) =>
        all.map((x) => {
          if (x.ref !== d.ref) return x;
          if (kind === 'checklist') return withLocal({ ...x, checklist: [...x.checklist, ...(r.items || [])].slice(0, 30) });
          return withLocal({ ...x, subtasks: [...x.subtasks, ...(r.subtasks || []).map((s) => ({ title: s.title, priority: s.priority, assigneeId: null, dueDate: null }))].slice(0, 15) });
        }),
      );
    } catch (err) {
      setCardError((e) => ({ ...e, [d.ref]: errorText(err, 'No suggestions came back.') }));
    }
  };

  const regenerate = (d: TaskDraft) => async (sections: Parameters<typeof aiTasksApi.regenerate>[1]['sections'], feedback: string) => {
    setBusyRef(d.ref);
    setCardError((e) => ({ ...e, [d.ref]: '' }));
    try {
      const r = await aiTasksApi.regenerate(workspaceId, {
        instruction: batch.instruction,
        draft: d,
        sections,
        ...(batch.outputLanguage ? { outputLanguage: batch.outputLanguage } : {}),
        ...(feedback.trim() ? { feedback: feedback.trim() } : {}),
      });
      setDrafts((all) => all.map((x) => (x.ref === d.ref ? withLocal(r.draft) : x)));
    } catch (err) {
      setCardError((e) => ({ ...e, [d.ref]: errorText(err, 'That part could not be regenerated. Your draft is unchanged.') }));
    } finally {
      setBusyRef(null);
    }
  };

  /** Server check, then create. A failed check marks the fields and opens the first task that needs changes. */
  const createAll = async (only?: string[]) => {
    setCreateError(null);
    const pool = only ? included.filter((d) => only.includes(d.ref)).map((d) => ({ ...d, dependsOn: d.dependsOn.filter((r) => only.includes(r)) })) : included;
    if (!pool.length) return;
    if (!only) {
      setChecking(true);
      try {
        const v = await aiTasksApi.validate(workspaceId, pool);
        const byRef = new Map(v.drafts.map((d) => [d.ref, d]));
        setDrafts((all) => all.map((d) => (byRef.has(d.ref) ? { ...d, warnings: byRef.get(d.ref)!.warnings } : d)));
        if (!v.ready) {
          const first = v.drafts.find((d) => hasBlockingIssue(d.warnings));
          if (first) setExpanded(first.ref);
          setCreateError('Some tasks need changes before they can be created. The fields are marked below.');
          return;
        }
      } catch (err) {
        setCreateError(errorText(err, 'The tasks could not be checked.'));
        return;
      } finally {
        setChecking(false);
      }
    }
    setCreating(true);
    try {
      // The same key on a retry returns tasks already created instead of creating them twice
      const r = await aiTasksApi.create(workspaceId, { drafts: pool, idempotencyKey, aiRequestId: batch.requestId });
      const merged: CreateResult =
        result && only
          ? {
              created: [...result.created, ...r.created.filter((c) => !result.created.some((x) => x.ref === c.ref))],
              failed: r.failed,
              createdCount: result.createdCount + r.created.filter((c) => !c.deduplicated).length,
            }
          : r;
      setResult(merged);
      if (r.created.length) {
        onCreated(merged);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('task:updated', { detail: { source: 'AI_TASK_CREATOR' } }));
      }
    } catch (err) {
      setCreateError(errorText(err, 'The tasks could not be created. Nothing was lost; try again.'));
    } finally {
      setCreating(false);
    }
  };

  if (result) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-3 overflow-y-auto p-5 sm:px-7" aria-live="polite">
          {result.created.length > 0 && (
            <div className="rounded-xl border border-border bg-surface p-4">
              <p className="text-[13px] font-medium text-foreground">{result.created.length === 1 ? '1 task created' : `${result.created.length} tasks created`}</p>
              <ul className="mt-2 space-y-1">
                {result.created.map((c) => (
                  <li key={c.ref} className="flex items-center gap-2 text-[13px]">
                    <Check className="h-3.5 w-3.5 text-success" strokeWidth={1.75} aria-hidden />
                    <span className="truncate text-foreground">{c.title}</span>
                    {c.approvalStatus && c.approvalStatus !== 'NONE' && c.approvalStatus !== 'APPROVED' && <span className="shrink-0 text-xs text-muted-foreground">waiting for approval</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.failed.length > 0 && (
            <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4">
              <p className="text-[13px] font-medium text-foreground">{result.failed.length === 1 ? '1 task was not created' : `${result.failed.length} tasks were not created`}</p>
              <ul className="mt-2 space-y-1 text-xs">
                {result.failed.map((f) => (
                  <li key={f.ref} className="text-muted-foreground">
                    <span className="text-foreground">{drafts.find((d) => d.ref === f.ref)?.title || f.ref}</span>: {f.message}
                  </li>
                ))}
              </ul>
              {createError && <p className="mt-2 text-xs text-destructive">{createError}</p>}
              <Button type="button" size="sm" className="mt-3 gap-1.5" onClick={() => createAll(result.failed.map((f) => f.ref))} loading={creating}>
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> Try again
              </Button>
            </div>
          )}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-card px-5 py-3 sm:px-7">
          <Button type="button" onClick={onFinish}>Done</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto p-5 sm:px-7">
        <div className="flex items-start gap-2">
          <button type="button" onClick={onBack} aria-label="Back to the task form" className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground">
            <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
          </button>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-foreground">AI found {drafts.length} tasks</p>
            <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">{batch.instruction}</p>
            {batch.warnings.length > 0 && <div className="mt-2"><WarningList warnings={batch.warnings} /></div>}
          </div>
        </div>

        {createError && (
          <p role="alert" className="flex items-start gap-1.5 text-[13px] text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} /> {createError}
          </p>
        )}

        {drafts.map((d) => {
          const open = expanded === d.ref;
          const off = excluded.has(d.ref);
          const errors = d.warnings.filter((w) => w.severity === 'error').length;
          const notes = d.warnings.filter((w) => w.severity === 'warning').length;
          return (
            <article key={d.ref} className={cn('rounded-xl border bg-surface', off ? 'border-border opacity-60' : errors ? 'border-destructive/50' : 'border-border')}>
              <div className="flex items-start gap-3 p-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-[var(--primary)]"
                  checked={!off}
                  aria-label={off ? `Include ${d.title || d.ref}` : `Leave out ${d.title || d.ref}`}
                  onChange={() => setExcluded((s) => { const n = new Set(s); if (n.has(d.ref)) n.delete(d.ref); else n.add(d.ref); return n; })}
                />
                <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : d.ref)} className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-[13px] font-medium text-foreground">{d.title || 'Untitled task'}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {namesSummary(d.assigneeIds, ctx.members)} · {deadlineLabel(d, ctx.defaultDueTime)} · {priorityLabel(d.priority)}
                    {d.projectId ? ` · ${ctx.projects.find((p) => p.id === d.projectId)?.name || 'Project'}` : ''}
                    {d.recurrence ? ` · ${recurrenceLabel(d.recurrence)}` : ''}
                    {d.checklist.length ? ` · ${d.checklist.length} checklist items` : ''}
                    {d.dependsOn.length ? ` · after ${d.dependsOn.join(', ')}` : ''}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  {busyRef === d.ref && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" strokeWidth={1.5} aria-label="Regenerating" />}
                  {errors > 0 && <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive">{errors} to fix</span>}
                  {!errors && notes > 0 && <span className="rounded-md bg-warning/10 px-1.5 py-0.5 text-[11px] font-medium text-warning">{notes} to check</span>}
                  {!errors && !notes && !off && <Check className="h-4 w-4 text-success" strokeWidth={1.75} aria-label="Ready" />}
                  <button type="button" aria-label={`Remove ${d.title || d.ref}`} onClick={() => setDrafts((all) => withoutDraft(all, d.ref).map(withLocal))} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                  <button type="button" aria-label={open ? 'Collapse' : 'Edit'} onClick={() => setExpanded(open ? null : d.ref)} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover">
                    {open ? <ChevronDown className="h-4 w-4" strokeWidth={1.5} /> : <ChevronRight className="h-4 w-4" strokeWidth={1.5} />}
                  </button>
                </div>
              </div>
              {open && (
                <div className="space-y-3 border-t border-border p-3">
                  <WarningList warnings={d.warnings} />
                  {cardError[d.ref] && <p role="alert" className="text-xs text-destructive">{cardError[d.ref]}</p>}
                  <AiDraftEditor
                    draft={d}
                    ctx={ctx}
                    others={drafts.filter((o) => o.ref !== d.ref)}
                    busy={busyRef === d.ref}
                    onChange={(next, field) => update(d.ref, next, field)}
                    onAssist={assist(d)}
                    onSuggest={suggest(d)}
                    onRegenerate={regenerate(d)}
                  />
                </div>
              )}
            </article>
          );
        })}

        {drafts.length < ctx.limits.maxTasks && (
          <button
            type="button"
            onClick={() => {
              const b = withLocal(blankDraft(drafts.map((d) => d.ref)));
              setDrafts((all) => [...all, b]);
              setExpanded(b.ref);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          >
            <Plus className="h-4 w-4" strokeWidth={1.5} /> Add another task
          </button>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-5 py-3 sm:px-7">
        <p className="text-xs text-muted-foreground">
          {included.length} of {drafts.length} selected{blocking.length ? ` · ${blocking.length} need changes` : ''} · created with the same rules as tasks added by hand
        </p>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={onBack}>Back to form</Button>
          <Button type="button" onClick={() => createAll()} loading={checking || creating} disabled={!included.length || blocking.length > 0 || Boolean(busyRef)}>
            Create {included.length} task{included.length === 1 ? '' : 's'}
          </Button>
        </div>
      </div>
    </div>
  );
}
