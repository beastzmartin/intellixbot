'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, ChevronDown, ChevronRight, Loader2, Plus, RotateCcw, Trash2, Wand2 } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { aiTasksApi, type AiTaskContext, type CreateResult, type DraftWarning, type TaskDraft } from '@/lib/api/ai-tasks.api';
import {
  OUTPUT_LANGUAGES,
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
import { AiDraftEditor, WarningList } from './AiDraftEditor';
import { VoiceCapture } from './VoiceCapture';

export interface AiTaskCreatorDialogProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId?: string | null;
  defaultProjectId?: string | null;
  defaultDepartmentId?: string | null;
  initialInstruction?: string;
  onCreated?: (result: CreateResult) => void;
}

type Step = 'compose' | 'review' | 'confirm' | 'done';

const errorText = (err: unknown, fallback: string) => {
  const e = err as { message?: string; code?: string };
  if (e?.code === 'REQUEST_TIMEOUT') return 'The AI took too long to answer. Please try again.';
  if (e?.code === 'NETWORK_ERROR') return 'You seem to be offline. Check the connection and try again.';
  return e?.message || fallback;
};

const EXAMPLES = [
  'Ask Priya to prepare the Q1 sales deck by Friday 4 pm, high priority, with a checklist for data, slides and review',
  'Kal tak website ka homepage design complete karna hai, aur har Monday team ko progress update bhejna hai',
  'Plan the client onboarding: kickoff call next Tuesday, access setup after that, and a training session the week after',
];

/**
 * Intellix AI Task Creator. The person types or speaks what needs doing; the AI drafts complete tasks using only
 * this workspace's members, projects, departments, tags and fields; the person reviews, edits, regenerates parts,
 * and confirms. Creation goes through the normal task service, so approvals, notifications and audit apply.
 */
export function AiTaskCreatorDialog({ isOpen, onClose, workspaceId, defaultProjectId, defaultDepartmentId, initialInstruction, onCreated }: AiTaskCreatorDialogProps) {
  const [ctx, setCtx] = useState<AiTaskContext | null>(null);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const [ctxLoading, setCtxLoading] = useState(false);
  const [step, setStep] = useState<Step>('compose');
  const [instruction, setInstruction] = useState('');
  const [usedInstruction, setUsedInstruction] = useState('');
  const [outputLanguage, setOutputLanguage] = useState('');
  const [format, setFormat] = useState<'quick' | 'detailed' | 'sop'>('detailed');
  const [projectId, setProjectId] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<TaskDraft[]>([]);
  const [globalWarnings, setGlobalWarnings] = useState<DraftWarning[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busyRef, setBusyRef] = useState<string | null>(null);
  const [cardError, setCardError] = useState<Record<string, string>>({});
  const [aiRequestId, setAiRequestId] = useState<string | undefined>();
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [checking, setChecking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const loadContext = useCallback(async () => {
    if (!workspaceId) return;
    setCtxLoading(true);
    setCtxError(null);
    try {
      setCtx(await aiTasksApi.context(workspaceId));
    } catch (err) {
      setCtxError(errorText(err, 'AI task creation could not be loaded.'));
    } finally {
      setCtxLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmClose(false);
    setStep('compose');
    setInstruction(initialInstruction || '');
    setProjectId(defaultProjectId || '');
    setDrafts([]);
    setResult(null);
    setGenError(null);
    setCreateError(null);
    setGlobalWarnings([]);
    setExcluded(new Set());
    void loadContext();
  }, [isOpen, initialInstruction, defaultProjectId, loadContext]);

  const withLocal = useCallback((d: TaskDraft) => (ctx ? { ...d, warnings: mergeWarnings(d.warnings, localWarnings(d, ctx)) } : d), [ctx]);
  const included = useMemo(() => draftsToCreate(drafts, excluded), [drafts, excluded]);
  const blocking = included.filter((d) => hasBlockingIssue(d.warnings));

  const generate = async () => {
    if (!workspaceId || !instruction.trim()) return;
    setGenerating(true);
    setGenError(null);
    try {
      const r = await aiTasksApi.drafts(workspaceId, {
        instruction: instruction.trim(),
        ...(projectId ? { projectId } : {}),
        ...(defaultDepartmentId ? { departmentId: defaultDepartmentId } : {}),
        ...(outputLanguage ? { outputLanguage } : {}),
        format,
      });
      setDrafts(r.drafts.map(withLocal));
      setGlobalWarnings(r.warnings);
      setUsedInstruction(instruction.trim());
      setAiRequestId(r.meta.requestId);
      setIdempotencyKey(newIdempotencyKey());
      setExcluded(new Set());
      setExpanded(r.drafts.length === 1 ? r.drafts[0].ref : null);
      setStep('review');
    } catch (err) {
      setGenError(errorText(err, 'The tasks could not be drafted.'));
    } finally {
      setGenerating(false);
    }
  };

  const update = (ref: string, next: TaskDraft, field?: string) =>
    setDrafts((all) => all.map((d) => (d.ref === ref ? withLocal(field ? clearFieldWarnings(next, field) : next) : d)));

  const assist = (d: TaskDraft) => async (action: Parameters<typeof aiTasksApi.assist>[1]['action'], input: { text?: string; targetLanguage?: string }) => {
    if (!workspaceId) return null;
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
    if (!workspaceId) return;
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
    if (!workspaceId) return;
    setBusyRef(d.ref);
    setCardError((e) => ({ ...e, [d.ref]: '' }));
    try {
      const r = await aiTasksApi.regenerate(workspaceId, { instruction: usedInstruction, draft: d, sections, ...(outputLanguage ? { outputLanguage } : {}), ...(feedback.trim() ? { feedback: feedback.trim() } : {}) });
      setDrafts((all) => all.map((x) => (x.ref === d.ref ? withLocal(r.draft) : x)));
      if (r.warnings.length) setGlobalWarnings((w) => [...w, ...r.warnings]);
    } catch (err) {
      setCardError((e) => ({ ...e, [d.ref]: errorText(err, 'That part could not be regenerated. Your draft is unchanged.') }));
    } finally {
      setBusyRef(null);
    }
  };

  /** Server check before the confirmation screen; its warnings replace the local ones. */
  const review = async () => {
    if (!workspaceId || !included.length) return;
    setChecking(true);
    setCreateError(null);
    try {
      const r = await aiTasksApi.validate(workspaceId, included);
      const byRef = new Map(r.drafts.map((d) => [d.ref, d]));
      setDrafts((all) => all.map((d) => (byRef.has(d.ref) ? { ...d, warnings: byRef.get(d.ref)!.warnings } : d)));
      if (r.ready) setStep('confirm');
      else {
        const first = r.drafts.find((d) => hasBlockingIssue(d.warnings));
        if (first) setExpanded(first.ref);
        setCreateError('Some tasks need changes before they can be created. The fields are marked below.');
      }
    } catch (err) {
      setCreateError(errorText(err, 'The drafts could not be checked.'));
    } finally {
      setChecking(false);
    }
  };

  const create = async (only?: string[]) => {
    if (!workspaceId) return;
    setCreating(true);
    setCreateError(null);
    try {
      const payload = only ? included.filter((d) => only.includes(d.ref)).map((d) => ({ ...d, dependsOn: d.dependsOn.filter((r) => only.includes(r)) })) : included;
      // The same key on a retry returns tasks already created instead of creating them twice
      const r = await aiTasksApi.create(workspaceId, { drafts: payload, idempotencyKey, aiRequestId });
      const merged: CreateResult = result && only
        ? { created: [...result.created, ...r.created.filter((c) => !result.created.some((x) => x.ref === c.ref))], failed: r.failed, createdCount: result.createdCount + r.created.filter((c) => !c.deduplicated).length }
        : r;
      setResult(merged);
      setStep('done');
      if (r.created.length) {
        onCreated?.(merged);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('task:updated', { detail: { source: 'AI_TASK_CREATOR' } }));
      }
    } catch (err) {
      setCreateError(errorText(err, 'The tasks could not be created. Nothing was lost; try again.'));
      setStep('review');
    } finally {
      setCreating(false);
    }
  };

  const close = () => {
    // Work in progress is never thrown away silently
    if (creating) return;
    if (!confirmClose && (generating || ((step === 'review' || step === 'confirm') && drafts.length))) {
      setConfirmClose(true);
      return;
    }
    setConfirmClose(false);
    onClose();
  };

  const title = step === 'compose' ? 'Create tasks with AI' : step === 'done' ? 'Tasks created' : step === 'confirm' ? 'Confirm and create' : `Review ${drafts.length} draft${drafts.length === 1 ? '' : 's'}`;

  return (
    <Dialog isOpen={isOpen} onClose={close} variant="side" ariaLabel={title} className="max-w-4xl">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2">
          {(step === 'review' || step === 'confirm') && (
            <button type="button" aria-label={step === 'confirm' ? 'Back to drafts' : 'Back to instruction'} onClick={() => setStep(step === 'confirm' ? 'review' : 'compose')} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-foreground">{title}</h2>
            <p className="text-xs text-muted-foreground">
              {ctx ? `Dates in ${ctx.timezone.replace(/_/g, ' ')} · default due time ${ctx.defaultDueTime}` : 'Intellix AI'}
            </p>
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={close}>Close</Button>
      </div>

      {confirmClose && (
        <div role="alertdialog" aria-label="Discard drafts" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-warning/10 px-5 py-2.5">
          <p className="text-[13px] text-foreground">{generating ? 'The AI is still drafting. Close and stop waiting?' : 'Close and discard these drafts?'}</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" autoFocus onClick={() => setConfirmClose(false)}>Keep editing</Button>
            <Button type="button" size="sm" variant="destructive" onClick={close}>Discard</Button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {ctxLoading && !ctx && (
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground" aria-live="polite">
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> Loading your workspace…
          </div>
        )}
        {ctxError && (
          <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-[13px]">
            <p className="text-foreground">{ctxError}</p>
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={loadContext}>Try again</Button>
          </div>
        )}
        {ctx && !ctx.available && (
          <div role="status" className="rounded-xl border border-border bg-surface p-4 text-[13px]">
            <p className="font-medium text-foreground">AI task creation is not available</p>
            <p className="mt-1 text-muted-foreground">{ctx.reason} You can still create tasks the usual way.</p>
          </div>
        )}

        {ctx?.available && step === 'compose' && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div>
              <label htmlFor="ai-instruction" className="mb-1.5 block text-[13px] font-medium text-foreground">
                What needs to be done?
              </label>
              <textarea
                id="ai-instruction"
                ref={textRef}
                autoFocus
                rows={6}
                value={instruction}
                maxLength={ctx.limits.maxInputChars}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void generate();
                  }
                }}
                placeholder="Describe the work in your own words. Mention people, projects, deadlines and how often it repeats. Several tasks at once are fine."
                className="w-full rounded-xl border border-border bg-input px-3 py-2.5 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">English, Hindi and Hinglish all work. Ctrl + Enter to draft.</p>
            </div>

            {ctx.features?.voice?.available !== false && (
            <VoiceCapture
              workspaceId={workspaceId!}
              maxSeconds={ctx.limits.maxAudioSeconds}
              maxBytes={ctx.limits.maxAudioBytes}
              disabled={generating}
              onTranscript={(text) => {
                setInstruction((cur) => (cur.trim() ? `${cur.trim()}\n${text}` : text));
                setTimeout(() => textRef.current?.focus(), 0);
              }}
            />
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ai-project" className="mb-1 block text-xs font-medium text-muted-foreground">Project</label>
                <select id="ai-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-input px-2.5 text-[13px] text-foreground">
                  <option value="">Let AI choose from my words</option>
                  {ctx.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="ai-lang" className="mb-1 block text-xs font-medium text-muted-foreground">Write the tasks in</label>
                <select id="ai-lang" value={outputLanguage} onChange={(e) => setOutputLanguage(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-input px-2.5 text-[13px] text-foreground">
                  {OUTPUT_LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </div>
            </div>

            <fieldset className="flex flex-wrap items-center gap-2">
              <legend className="mb-1 block text-xs font-medium text-muted-foreground">Detail</legend>
              {([
                ['quick', 'Quick'],
                ['detailed', 'Detailed'],
                ['sop', 'Step-by-step (SOP)'],
              ] as const).map(([v, text]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={format === v}
                  onClick={() => setFormat(v)}
                  className={`rounded-lg border px-3 py-1.5 text-xs ${format === v ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
                >
                  {text}
                </button>
              ))}
            </fieldset>

            {!instruction.trim() && (
              <div>
                <p className="mb-1.5 text-xs text-muted-foreground">Try an example</p>
                <div className="space-y-1.5">
                  {EXAMPLES.map((ex) => (
                    <button key={ex} type="button" onClick={() => setInstruction(ex)} className="block w-full rounded-lg border border-border px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground">
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {genError && (
              <p role="alert" className="flex items-start gap-1.5 text-[13px] text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} /> {genError}
              </p>
            )}
            {generating && (
              <p className="flex items-center gap-2 text-[13px] text-muted-foreground" aria-live="polite">
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> Drafting tasks from your instruction. This can take up to a minute.
              </p>
            )}
          </div>
        )}

        {ctx?.available && step === 'review' && (
          <div className="space-y-3">
            <div className="rounded-xl border border-border bg-surface p-3">
              <p className="text-xs text-muted-foreground">From your instruction</p>
              <p className="mt-0.5 line-clamp-3 whitespace-pre-line text-[13px] text-foreground">{usedInstruction}</p>
              {globalWarnings.length > 0 && <div className="mt-2"><WarningList warnings={globalWarnings} /></div>}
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
                      className="mt-1"
                      checked={!off}
                      aria-label={off ? `Include ${d.title || d.ref}` : `Leave out ${d.title || d.ref}`}
                      onChange={() => setExcluded((s) => { const n = new Set(s); if (n.has(d.ref)) n.delete(d.ref); else n.add(d.ref); return n; })}
                    />
                    <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : d.ref)} className="min-w-0 flex-1 text-left">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-muted-foreground">{d.ref}</span>
                        <span className="truncate text-[13px] font-medium text-foreground">{d.title || 'Untitled task'}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {namesSummary(d.assigneeIds, ctx.members)} · {deadlineLabel(d, ctx.defaultDueTime)} · {priorityLabel(d.priority)}
                        {d.projectId ? ` · ${ctx.projects.find((p) => p.id === d.projectId)?.name || 'Project'}` : ''}
                        {d.recurrence ? ` · ${recurrenceLabel(d.recurrence)}` : ''}
                        {d.dependsOn.length ? ` · after ${d.dependsOn.join(', ')}` : ''}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-2">
                      {busyRef === d.ref && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" strokeWidth={1.5} aria-label="Regenerating" />}
                      {errors > 0 && <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive">{errors} to fix</span>}
                      {!errors && notes > 0 && <span className="rounded-md bg-warning/10 px-1.5 py-0.5 text-[11px] font-medium text-warning">{notes} to check</span>}
                      {!errors && !notes && !off && <Check className="h-4 w-4 text-success" strokeWidth={1.75} aria-label="Ready" />}
                      <button type="button" aria-label={`Delete draft ${d.title || d.ref}`} onClick={() => setDrafts((all) => withoutDraft(all, d.ref).map(withLocal))} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                      <button type="button" aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setExpanded(open ? null : d.ref)} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover">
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
              <button type="button" onClick={() => { const b = withLocal(blankDraft(drafts.map((d) => d.ref))); setDrafts((all) => [...all, b]); setExpanded(b.ref); }} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                <Plus className="h-4 w-4" strokeWidth={1.5} /> Add a task by hand
              </button>
            )}
          </div>
        )}

        {ctx?.available && step === 'confirm' && (
          <div className="mx-auto max-w-2xl space-y-3">
            <p className="text-[13px] text-muted-foreground">
              {included.length === 1 ? 'This task will be created' : `These ${included.length} tasks will be created`} and the assignees will be notified. Tasks that match an approval rule go for approval first.
            </p>
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
              {included.map((d) => (
                <li key={d.ref} className="p-3">
                  <p className="text-[13px] font-medium text-foreground">{d.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {namesSummary(d.assigneeIds, ctx.members, 4)} · {deadlineLabel(d, ctx.defaultDueTime)} · {priorityLabel(d.priority)}
                    {d.checklist.length ? ` · ${d.checklist.length} checklist items` : ''}
                    {d.subtasks.length ? ` · ${d.subtasks.length} subtasks` : ''}
                  </p>
                  <div className="mt-1"><WarningList warnings={d.warnings.filter((w) => w.severity !== 'error')} /></div>
                </li>
              ))}
            </ul>
            {createError && <p role="alert" className="text-[13px] text-destructive">{createError}</p>}
          </div>
        )}

        {step === 'done' && result && ctx && (
          <div className="mx-auto max-w-2xl space-y-3" aria-live="polite">
            {result.created.length > 0 && (
              <div className="rounded-xl border border-border bg-surface p-4">
                <p className="text-[13px] font-medium text-foreground">
                  {result.created.length === 1 ? '1 task created' : `${result.created.length} tasks created`}
                </p>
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
                <div className="mt-3 flex gap-2">
                  <Button type="button" size="sm" onClick={() => create(result.failed.map((f) => f.ref))} loading={creating}>
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> Try again
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => { setExcluded(new Set(drafts.filter((d) => !result.failed.some((f) => f.ref === d.ref)).map((d) => d.ref))); setStep('review'); }}>
                    Edit and retry
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {ctx?.available && step !== 'done' && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-5 py-3">
          <p className="text-xs text-muted-foreground">
            {step === 'compose'
              ? 'Nothing is created until you confirm.'
              : step === 'review'
                ? `${included.length} of ${drafts.length} selected${blocking.length ? ` · ${blocking.length} need changes` : ''}`
                : 'Created with the same rules as tasks you add by hand.'}
          </p>
          <div className="flex items-center gap-2">
            {step === 'compose' && (
              <Button type="button" onClick={generate} loading={generating} disabled={!instruction.trim()} className="gap-1.5">
                {!generating && <Wand2 className="h-4 w-4" strokeWidth={1.5} />}
                Draft tasks
              </Button>
            )}
            {step === 'review' && (
              <>
                <Button type="button" variant="ghost" onClick={() => setStep('compose')}>Edit instruction</Button>
                <Button type="button" onClick={review} loading={checking} disabled={!included.length || blocking.length > 0 || Boolean(busyRef)}>
                  Review {included.length} task{included.length === 1 ? '' : 's'}
                </Button>
              </>
            )}
            {step === 'confirm' && (
              <>
                <Button type="button" variant="ghost" onClick={() => setStep('review')}>Back</Button>
                <Button type="button" onClick={() => create()} loading={creating}>
                  Create {included.length} task{included.length === 1 ? '' : 's'}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      {step === 'done' && (
        <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-card px-5 py-3">
          <Button type="button" variant="outline" onClick={() => { setInstruction(''); setDrafts([]); setResult(null); setStep('compose'); }}>Create more</Button>
          <Button type="button" onClick={onClose}>Done</Button>
        </div>
      )}
    </Dialog>
  );
}
