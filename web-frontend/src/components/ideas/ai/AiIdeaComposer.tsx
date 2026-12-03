'use client';

/**
 * Rough thoughts or a voice note → a structured idea the person edits, then continues to the normal idea form to
 * choose the space (Sketchpad, Open Floor, Team Room) and save. Nothing is created or shared from here.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, RotateCcw, Wand2 } from 'lucide-react';
import { AiError, AiLoading, AiMetaLine, AiNotice, LinesField, aiInputClass } from '@/components/ai/AiParts';
import { VoiceCapture } from '@/components/tasks/ai/VoiceCapture';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { AiResultMeta, IdeaAiContext, SimilarIdea, StructuredIdea, aiIdeasApi } from '@/lib/api/ai-ideas.api';
import type { IdeaPriority } from '@/lib/api/ideas.api';
import { EFFORT_LABELS, EFFORT_LEVELS, RELATION_LABELS, clean, composeDescription } from '@/lib/ideas/ai-ideas';
import { errorText } from '../IdeaShared';

export interface ComposedIdea {
  title: string;
  description: string;
  category: string;
  priority: IdeaPriority;
  tags: string[];
}

interface Props {
  open: boolean;
  workspaceId: string;
  onClose: () => void;
  onUse: (idea: ComposedIdea) => void;
  onOpenIdea?: (id: string) => void;
}

const PRIORITIES: IdeaPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export function AiIdeaComposer({ open, workspaceId, onClose, onUse, onOpenIdea }: Props) {
  const [ctx, setCtx] = useState<IdeaAiContext | null>(null);
  const [ctxError, setCtxError] = useState('');
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<StructuredIdea | null>(null);
  const [meta, setMeta] = useState<AiResultMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [similar, setSimilar] = useState<SimilarIdea[] | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setText('');
    setDraft(null);
    setMeta(null);
    setError('');
    setSimilar(null);
    setCtxError('');
    aiIdeasApi.context(workspaceId).then(setCtx).catch((e) => setCtxError(errorText(e)));
  }, [open, workspaceId]);

  const structure = async (regenerate = false) => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await aiIdeasApi.structure(workspaceId, { text: text.trim(), regenerate });
      setDraft(r.idea);
      setMeta(r.meta);
      setSimilar(null);
      // The free, word-based check: no AI call and only ideas this person can see
      aiIdeasApi
        .similar(workspaceId, { draft: { title: r.idea.title, description: r.idea.summary } })
        .then((s) => setSimilar(s.matches.slice(0, 3)))
        .catch(() => setSimilar([]));
    } catch (e) {
      setError(errorText(e, 'The idea could not be structured.'));
    } finally {
      setBusy(false);
    }
  };

  const set = <K extends keyof StructuredIdea>(key: K, value: StructuredIdea[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));
  const dirty = Boolean(text.trim() || draft);
  const close = () => {
    if (busy) return;
    if (dirty && !window.confirm('Discard this idea draft?')) return;
    onClose();
  };
  const use = () => {
    if (!draft || !draft.title.trim()) return;
    onUse({
      title: draft.title.trim().slice(0, 255),
      description: composeDescription({ ...draft, expectedBenefits: clean(draft.expectedBenefits), risks: clean(draft.risks), nextSteps: clean(draft.nextSteps), openQuestions: clean(draft.openQuestions) }),
      category: draft.category || 'GENERAL',
      priority: draft.priority,
      tags: clean(draft.tags).slice(0, 20),
    });
  };

  const f = ctx?.features;
  const canStructure = Boolean(f?.structure.available && ctx?.permissions.create);

  return (
    <Dialog isOpen={open} onClose={close} variant="side" ariaLabel="Capture an idea with AI" className="max-w-2xl">
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-2 border-b border-border px-5 py-3">
          {draft && (
            <button type="button" aria-label="Back to your notes" onClick={() => setDraft(null)} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-foreground">{draft ? 'Review the idea' : 'Capture an idea with AI'}</h2>
            <p className="text-xs text-muted-foreground">{draft ? 'Edit anything. You choose who can see it in the next step.' : 'Write or say it roughly. AI turns it into a structured idea.'}</p>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {ctxError && <AiError message={ctxError} />}
          {!ctx && !ctxError && <AiLoading label="Checking AI availability…" lines={2} />}
          {ctx && !canStructure && (
            <AiNotice tone="warning">{!ctx.permissions.create ? 'Your role cannot create ideas.' : f?.structure.reason || 'AI is not available here.'}</AiNotice>
          )}

          {ctx && canStructure && !draft && (
            <>
              <div>
                <label htmlFor="ai-idea-text" className="mb-1.5 block text-[13px] font-medium text-foreground">Your thoughts</label>
                <textarea
                  id="ai-idea-text"
                  ref={textRef}
                  autoFocus
                  rows={7}
                  value={text}
                  maxLength={ctx.limits.maxInputChars}
                  disabled={busy}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      void structure();
                    }
                  }}
                  placeholder="What is the problem, who has it, and what could we try? Half-finished sentences are fine."
                  className={aiInputClass}
                />
                <p className="mt-1 flex justify-between text-[11px] text-muted-foreground">
                  <span>English, Hindi and Hinglish all work. Ctrl + Enter to structure.</span>
                  <span className="tabular-nums">{text.length.toLocaleString()} / {ctx.limits.maxInputChars.toLocaleString()}</span>
                </p>
              </div>
              {f?.voice.available ? (
                <VoiceCapture
                  workspaceId={workspaceId}
                  maxSeconds={ctx.limits.maxAudioSeconds}
                  maxBytes={ctx.limits.maxAudioBytes}
                  disabled={busy}
                  transcribeWith={(blob, name, lang) => aiIdeasApi.transcribe(workspaceId, blob, name, lang)}
                  onTranscript={(t) => {
                    setText((cur) => (cur.trim() ? `${cur.trim()}\n${t}` : t));
                    setTimeout(() => textRef.current?.focus(), 0);
                  }}
                />
              ) : (
                <AiNotice>Voice notes: {f?.voice.reason || 'not available'}</AiNotice>
              )}
              {busy && <AiLoading label="Structuring your idea…" lines={4} />}
              {error && <AiError message={error} onRetry={() => structure()} busy={busy} />}
            </>
          )}

          {draft && (
            <div className="space-y-3">
              <div>
                <label htmlFor="ai-idea-title" className="mb-1 block text-xs font-medium text-muted-foreground">Title</label>
                <input id="ai-idea-title" className={`${aiInputClass} text-[15px] font-medium`} maxLength={255} value={draft.title} onChange={(e) => set('title', e.target.value)} />
              </div>
              <div>
                <label htmlFor="ai-idea-summary" className="mb-1 block text-xs font-medium text-muted-foreground">Summary</label>
                <textarea id="ai-idea-summary" rows={3} className={aiInputClass} value={draft.summary} onChange={(e) => set('summary', e.target.value)} />
              </div>
              <div>
                <label htmlFor="ai-idea-objective" className="mb-1 block text-xs font-medium text-muted-foreground">Objective</label>
                <input id="ai-idea-objective" className={aiInputClass} value={draft.objective} onChange={(e) => set('objective', e.target.value)} />
              </div>
              <LinesField id="ai-idea-benefits" label="Expected benefits" value={draft.expectedBenefits} onChange={(v) => set('expectedBenefits', v)} />
              <div>
                <label htmlFor="ai-idea-approach" className="mb-1 block text-xs font-medium text-muted-foreground">Implementation approach</label>
                <textarea id="ai-idea-approach" rows={3} className={aiInputClass} value={draft.implementationApproach} onChange={(e) => set('implementationApproach', e.target.value)} />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="ai-idea-category" className="mb-1 block text-xs font-medium text-muted-foreground">Category</label>
                  <input id="ai-idea-category" list="ai-idea-categories" maxLength={60} className={aiInputClass} value={draft.category} onChange={(e) => set('category', e.target.value)} />
                  <datalist id="ai-idea-categories">{ctx?.categories.map((c) => <option key={c} value={c} />)}</datalist>
                </div>
                <div>
                  <label htmlFor="ai-idea-priority" className="mb-1 block text-xs font-medium text-muted-foreground">Priority</label>
                  <select id="ai-idea-priority" className={aiInputClass} value={draft.priority} onChange={(e) => set('priority', e.target.value as IdeaPriority)}>
                    {PRIORITIES.map((p) => <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="ai-idea-effort" className="mb-1 block text-xs font-medium text-muted-foreground">Estimated effort</label>
                  <select
                    id="ai-idea-effort"
                    className={aiInputClass}
                    value={draft.estimatedEffort.level}
                    onChange={(e) => set('estimatedEffort', { ...draft.estimatedEffort, level: e.target.value as StructuredIdea['estimatedEffort']['level'], label: EFFORT_LABELS[e.target.value] })}
                  >
                    {EFFORT_LEVELS.map((l) => <option key={l} value={l}>{l} · {EFFORT_LABELS[l]}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="ai-idea-effort-why" className="mb-1 block text-xs font-medium text-muted-foreground">Why this effort</label>
                <input id="ai-idea-effort-why" className={aiInputClass} value={draft.estimatedEffort.rationale} onChange={(e) => set('estimatedEffort', { ...draft.estimatedEffort, rationale: e.target.value })} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <LinesField id="ai-idea-risks" label="Risks" value={draft.risks} onChange={(v) => set('risks', v)} />
                <LinesField id="ai-idea-steps" label="Suggested next steps" value={draft.nextSteps} onChange={(v) => set('nextSteps', v)} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <LinesField id="ai-idea-questions" label="Open questions" value={draft.openQuestions} onChange={(v) => set('openQuestions', v)} rows={2} />
                <LinesField id="ai-idea-tags" label="Tags" value={draft.tags} onChange={(v) => set('tags', v)} rows={2} />
              </div>

              {similar && similar.length > 0 && (
                <section aria-label="Similar ideas" className="rounded-lg border border-border bg-surface p-3">
                  <p className="mb-1.5 text-xs font-medium text-foreground">Similar ideas already on the board</p>
                  <ul className="space-y-1">
                    {similar.map((s) => (
                      <li key={s.id} className="flex items-center gap-2 text-[13px]">
                        {onOpenIdea ? (
                          <button type="button" onClick={() => onOpenIdea(s.id)} className="truncate text-left text-primary hover:underline">{s.title}</button>
                        ) : (
                          <span className="truncate">{s.title}</span>
                        )}
                        <span className="shrink-0 text-[11px] text-muted-foreground">{s.relation ? RELATION_LABELS[s.relation] : `${Math.round(s.score * 100)}% word match`}{s.stage ? ` · ${s.stage}` : ''}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">Check these before adding a duplicate. Matched by words only, among ideas you can see.</p>
                </section>
              )}
              {error && <AiError message={error} onRetry={() => structure(true)} busy={busy} />}
              <AiMetaLine meta={meta} />
            </div>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
          <Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
          {!draft && canStructure && (
            <Button type="button" onClick={() => structure()} loading={busy} disabled={!text.trim()}>
              {!busy && <Wand2 className="h-4 w-4" strokeWidth={1.5} />} Structure idea
            </Button>
          )}
          {draft && (
            <>
              <Button type="button" variant="secondary" onClick={() => structure(true)} loading={busy}>
                {!busy && <RotateCcw className="h-4 w-4" strokeWidth={1.5} />} Regenerate
              </Button>
              <Button type="button" onClick={use} disabled={!draft.title.trim() || busy}>
                Continue to idea form <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            </>
          )}
        </footer>
      </div>
    </Dialog>
  );
}
