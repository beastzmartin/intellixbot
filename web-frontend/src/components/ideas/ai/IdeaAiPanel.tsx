'use client';

/**
 * The AI tab of an idea. Everything here is a suggestion until the person acts on it: keeping a result writes it
 * through the normal idea update (with the same permission as editing), tasks are created by the AI Task Creator
 * after the person confirms its drafts, and a project is created through the normal project form.
 */
import React, { useEffect, useState } from 'react';
import { Check, ClipboardCopy, FolderPlus, ListChecks, MessagesSquare, RotateCcw, Search, Wand2 } from 'lucide-react';
import { AiError, AiLoading, AiMetaLine, AiNotice, LinesField, aiInputClass } from '@/components/ai/AiParts';
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import { Button } from '@/components/ui/Button';
import {
  ActionResponse,
  ActionResults,
  DiscussionSummary,
  IdeaAiAction,
  IdeaAiContext,
  ProjectProposal,
  SimilarIdea,
  AiResultMeta,
  aiIdeasApi,
} from '@/lib/api/ai-ideas.api';
import { Idea, ideasApi } from '@/lib/api/ideas.api';
import { ACTION_HINTS, ACTION_LABELS, RELATION_LABELS, actionText, applyResult, composeProposal } from '@/lib/ideas/ai-ideas';
import { cn } from '@/lib/utils';
import { Markdown, errorText } from '../IdeaShared';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

interface Props {
  workspaceId: string;
  idea: Idea;
  onChanged: () => void;
  onOpenIdea?: (id: string) => void;
}

const RATING_TONE: Record<string, string> = { HIGH: 'text-success', MEDIUM: 'text-warning', LOW: 'text-destructive' };
const SENTIMENT: Record<string, string> = { POSITIVE: 'Mostly positive', MIXED: 'Mixed', NEGATIVE: 'Mostly critical', NEUTRAL: 'Neutral' };

function Section({ title, icon: Icon, children, aside }: { title: string; icon: typeof Wand2; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
        <h3 className="flex-1 text-[13px] font-semibold text-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Bullets({ items }: { items: string[] }) {
  if (!items.length) return null;
  return <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-foreground">{items.map((i, n) => <li key={n}>{i}</li>)}</ul>;
}

function Result({ action, result }: { action: IdeaAiAction; result: ActionResults[IdeaAiAction] }) {
  const r = result as any;
  switch (action) {
    case 'improve':
      return (
        <div className="space-y-2">
          <p className="text-[14px] font-medium">{r.title}</p>
          <div className="text-[13px] text-foreground"><Markdown source={r.description} /></div>
          {r.changes.length > 0 && <div><p className="text-xs text-muted-foreground">What changed</p><Bullets items={r.changes} /></div>}
        </div>
      );
    case 'expand':
      return (
        <div className="space-y-2">
          <div className="text-[13px] text-foreground"><Markdown source={r.description} /></div>
          {r.additions.length > 0 && <div><p className="text-xs text-muted-foreground">What was added</p><Bullets items={r.additions} /></div>}
        </div>
      );
    case 'summarize':
      return <div className="space-y-2"><p className="text-[13px]">{r.summary}</p><Bullets items={r.keyPoints} /></div>;
    case 'alternatives':
      return (
        <ol className="space-y-2">
          {r.alternatives.map((a: any, i: number) => (
            <li key={i} className="rounded-lg border border-border p-2.5">
              <p className="text-[13px] font-medium">{i + 1}. {a.title}</p>
              <p className="text-[13px] text-foreground">{a.description}</p>
              <p className="mt-1 text-xs text-muted-foreground">Trade-offs: {a.tradeoffs}</p>
              <p className="text-xs text-muted-foreground">Better when: {a.betterWhen}</p>
            </li>
          ))}
        </ol>
      );
    case 'feasibility':
      return (
        <div className="space-y-2">
          <p className="text-[13px]"><span className={cn('font-semibold', RATING_TONE[r.overall])}>Overall {r.overall.toLowerCase()}</span> · {r.summary}</p>
          <dl className="grid gap-1.5 sm:grid-cols-2">
            {r.dimensions.map((d: any) => (
              <div key={d.dimension} className="rounded-lg border border-border p-2">
                <dt className="flex justify-between text-xs"><span className="capitalize text-muted-foreground">{d.dimension}</span><span className={cn('font-medium', RATING_TONE[d.rating])}>{d.rating.toLowerCase()}</span></dt>
                <dd className="text-xs text-foreground">{d.reasoning}</dd>
              </div>
            ))}
          </dl>
          {r.blockers.length > 0 && <div><p className="text-xs text-muted-foreground">Blockers</p><Bullets items={r.blockers} /></div>}
          {r.assumptions.length > 0 && <div><p className="text-xs text-muted-foreground">Assumptions</p><Bullets items={r.assumptions} /></div>}
          {r.openQuestions.length > 0 && <div><p className="text-xs text-muted-foreground">Answer first</p><Bullets items={r.openQuestions} /></div>}
        </div>
      );
    case 'action_plan':
      return (
        <div className="space-y-3">
          {r.phases.map((p: any, i: number) => (
            <div key={i}>
              <p className="text-[13px] font-medium">{p.name}</p>
              <p className="text-xs text-muted-foreground">{p.goal}</p>
              <ul className="mt-1 space-y-1">
                {p.steps.map((s: any, j: number) => (
                  <li key={j} className="text-[13px]">
                    <span className="text-foreground">{s.title}</span>
                    <span className="text-xs text-muted-foreground">{s.ownerRole ? ` · ${s.ownerRole}` : ''}{s.duration ? ` · ${s.duration}` : ''}</span>
                    {s.detail && <p className="text-xs text-muted-foreground">{s.detail}</p>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {r.milestones.length > 0 && <div><p className="text-xs text-muted-foreground">Milestones</p><Bullets items={r.milestones} /></div>}
          {r.successMeasures.length > 0 && <div><p className="text-xs text-muted-foreground">Success measures</p><Bullets items={r.successMeasures} /></div>}
        </div>
      );
    default:
      return null;
  }
}

function Points({ label, points }: { label: string; points: Array<{ text: string; commentIds: string[] }> }) {
  if (!points.length) return null;
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <ul className="space-y-0.5">
        {points.map((p, i) => (
          <li key={i} className="text-[13px] text-foreground">
            {p.text}
            {p.commentIds.length > 0 && <span className="ml-1 text-[11px] text-muted-foreground">({p.commentIds.length} {p.commentIds.length === 1 ? 'comment' : 'comments'})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function IdeaAiPanel({ workspaceId, idea, onChanged, onOpenIdea }: Props) {
  const [ctx, setCtx] = useState<IdeaAiContext | null>(null);
  const [ctxError, setCtxError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  // Actions
  const [note, setNote] = useState('');
  const [current, setCurrent] = useState<(ActionResponse & { basis: string }) | null>(null);
  const [actionError, setActionError] = useState<{ action: IdeaAiAction; message: string } | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);
  const [copied, setCopied] = useState(false);

  // Discussion and similar
  const [discussion, setDiscussion] = useState<DiscussionSummary | null>(null);
  const [discussionError, setDiscussionError] = useState('');
  const [similar, setSimilar] = useState<{ matches: SimilarIdea[]; explained: boolean; meta: AiResultMeta | null } | null>(null);
  const [similarError, setSimilarError] = useState('');

  // Turning it into work
  const [plan, setPlan] = useState<{ instruction: string; projectId: string | null; departmentId: string | null; requiresShareConfirmation: boolean } | null>(null);
  const [shareOk, setShareOk] = useState(false);
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [workError, setWorkError] = useState('');
  const [workNotice, setWorkNotice] = useState('');
  /** Tasks made from this idea's plan are linked back to it, whether one was assigned from the form or several created from the AI list. */
  const linkCreated = async (ids: string[]) => {
    if (!ids.length || !plan) return;
    try {
      await aiIdeasApi.linkTasks(workspaceId, idea.id, { taskIds: ids, confirmShare: plan.requiresShareConfirmation ? shareOk : undefined });
      setWorkNotice(`${ids.length} ${ids.length === 1 ? 'task' : 'tasks'} created and linked to this idea.`);
      onChanged();
    } catch (e) {
      setWorkError(`The tasks were created, but the idea could not be linked: ${errorText(e)}`);
    }
  };
  const [proposal, setProposal] = useState<{ proposal: ProjectProposal; canCreateProject: boolean; meta: AiResultMeta } | null>(null);
  const [projectOpen, setProjectOpen] = useState(false);

  useEffect(() => {
    setCtx(null);
    setCtxError('');
    setCurrent(null);
    setDiscussion(null);
    setSimilar(null);
    setProposal(null);
    setPlan(null);
    setWorkNotice('');
    aiIdeasApi.context(workspaceId).then(setCtx).catch((e) => setCtxError(errorText(e)));
  }, [workspaceId, idea.id]);

  const run = async <T,>(key: string, fn: () => Promise<T>, onError: (m: string) => void): Promise<T | null> => {
    setBusy(key);
    try {
      return await fn();
    } catch (e) {
      onError(errorText(e));
      return null;
    } finally {
      setBusy(null);
    }
  };

  const act = async (action: IdeaAiAction, regenerate = false) => {
    setActionError(null);
    setConfirmApply(false);
    setCopied(false);
    const r = await run(`action:${action}`, () => aiIdeasApi.action(workspaceId, { action, ideaId: idea.id, note: note.trim() || undefined, regenerate }), (message) =>
      setActionError({ action, message }),
    );
    if (r) setCurrent({ ...r, basis: `${idea.title}\n${idea.description || ''}` });
  };

  const keep = async () => {
    if (!current) return;
    const next = applyResult(current.action, current.result, idea);
    const ok = await run('apply', () => ideasApi.update(workspaceId, idea.id, { title: next.title, description: next.description }), (m) =>
      setActionError({ action: current.action, message: m }),
    );
    if (ok) {
      setConfirmApply(false);
      setCurrent(null);
      onChanged();
    }
  };

  const copy = async () => {
    if (!current) return;
    await navigator.clipboard?.writeText(actionText(current.action, current.result)).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const summarise = async (regenerate = false) => {
    setDiscussionError('');
    const r = await run('discussion', () => aiIdeasApi.discussion(workspaceId, idea.id, { regenerate }), setDiscussionError);
    if (r) setDiscussion(r);
  };

  const findSimilar = async (explain: boolean) => {
    setSimilarError('');
    const r = await run(explain ? 'similar:explain' : 'similar', () => aiIdeasApi.similar(workspaceId, { ideaId: idea.id, explain }), setSimilarError);
    if (r) setSimilar(r);
  };

  const startTasks = async () => {
    setWorkError('');
    setWorkNotice('');
    const r = await run('plan', () => aiIdeasApi.taskPlan(workspaceId, idea.id), setWorkError);
    if (!r) return;
    setPlan(r);
    setShareOk(!r.requiresShareConfirmation);
    if (!r.requiresShareConfirmation) setCreatorOpen(true);
  };

  const draftProposal = async (regenerate = false) => {
    setWorkError('');
    const r = await run('proposal', () => aiIdeasApi.proposal(workspaceId, idea.id, { regenerate }), setWorkError);
    if (r) setProposal({ proposal: r.proposal, canCreateProject: r.canCreateProject, meta: r.meta });
  };
  const setP = <K extends keyof ProjectProposal>(key: K, value: ProjectProposal[K]) =>
    setProposal((p) => (p ? { ...p, proposal: { ...p.proposal, [key]: value } } : p));

  if (ctxError) return <AiError message={ctxError} />;
  if (!ctx) return <AiLoading label="Checking AI availability…" lines={2} />;
  if (!ctx.available) return <AiNotice tone="warning">{ctx.reason || 'AI is not available here.'}</AiNotice>;

  const f = ctx.features;
  const live = !idea.archivedAt;
  const approved = idea.reviewStatus === 'APPROVED' || (!idea.requiresApproval && idea.reviewStatus === 'NONE');
  const canPlanTasks = live && !idea.linkedTaskId && idea.capabilities.promote && approved;
  const stale = Boolean(current && current.basis !== `${idea.title}\n${idea.description || ''}`);

  return (
    <div className="space-y-4">
      <Section title="Develop this idea" icon={Wand2}>
        {f.assist.available ? (
          <>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {ctx.actions.map((a) => (
                <button
                  key={a}
                  type="button"
                  title={ACTION_HINTS[a]}
                  disabled={Boolean(busy)}
                  onClick={() => act(a)}
                  className={cn(
                    'rounded-lg border px-2.5 py-2 text-left text-[13px] transition-colors disabled:opacity-60',
                    current?.action === a ? 'border-primary bg-primary/5 text-foreground' : 'border-border hover:bg-surface-hover',
                  )}
                >
                  <span className="block font-medium">{ACTION_LABELS[a]}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{ACTION_HINTS[a]}</span>
                </button>
              ))}
            </div>
            <input className={aiInputClass} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional: anything the AI should focus on" aria-label="Focus for the AI" />
            {busy?.startsWith('action:') && <AiLoading label={`${ACTION_LABELS[busy.slice(7) as IdeaAiAction]}…`} lines={4} />}
            {actionError && <AiError message={actionError.message} onRetry={() => act(actionError.action)} busy={busy === `action:${actionError.action}`} />}
            {current && !busy?.startsWith('action:') && (
              <div className="space-y-3 rounded-lg border border-border bg-background p-3">
                <Result action={current.action} result={current.result} />
                {stale && <AiNotice tone="warning">The idea changed after this was written. Regenerate to work from the latest version.</AiNotice>}
                <AiMetaLine meta={current.meta} />
                {confirmApply ? (
                  <div className="space-y-2 rounded-lg border border-border p-2.5">
                    <p className="text-[13px]">
                      {current.action === 'improve'
                        ? 'Replace the title and description with this version?'
                        : current.action === 'expand'
                          ? 'Replace the description with this expanded version?'
                          : `Add this ${ACTION_LABELS[current.action].toLowerCase()} as a new section at the end of the description?`}
                    </p>
                    <p className="text-xs text-muted-foreground">Everyone who can see this idea will see the change. It is recorded in the idea’s activity.</p>
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmApply(false)}>Cancel</Button>
                      <Button type="button" size="sm" onClick={keep} loading={busy === 'apply'}>Save to idea</Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={copy}>
                      {copied ? <Check className="h-3.5 w-3.5" strokeWidth={1.5} /> : <ClipboardCopy className="h-3.5 w-3.5" strokeWidth={1.5} />} {copied ? 'Copied' : 'Copy'}
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => act(current.action, true)} disabled={Boolean(busy)}>
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> Regenerate
                    </Button>
                    {current.canApply && <Button type="button" size="sm" onClick={() => setConfirmApply(true)}>Keep in idea…</Button>}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <AiNotice>{f.assist.reason}</AiNotice>
        )}
      </Section>

      <Section
        title="Discussion summary"
        icon={MessagesSquare}
        aside={f.discussion.available && (
          <Button type="button" size="sm" variant={discussion ? 'ghost' : 'secondary'} onClick={() => summarise(Boolean(discussion))} loading={busy === 'discussion'}>
            {discussion ? 'Regenerate' : 'Summarise'}
          </Button>
        )}
      >
        {!f.discussion.available && <AiNotice>{f.discussion.reason}</AiNotice>}
        {f.discussion.available && !discussion && busy !== 'discussion' && !discussionError && (
          <p className="text-xs text-muted-foreground">Summarises comments, suggestions, votes and reactions. Counts are exact; the summary cites the comments it rests on.</p>
        )}
        {busy === 'discussion' && <AiLoading label="Reading the discussion…" />}
        {discussionError && <AiError message={discussionError} onRetry={() => summarise()} />}
        {discussion && busy !== 'discussion' && (
          <div className="space-y-2">
            <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              {[
                ['Votes', discussion.counts.votes],
                ['Comments', discussion.counts.comments],
                ['Suggestions', discussion.counts.suggestions.total],
                ['People', discussion.counts.participants],
              ].map(([label, value]) => (
                <div key={label as string} className="rounded-lg border border-border py-1.5">
                  <dd className="text-[15px] font-semibold tabular-nums">{value}</dd>
                  <dt className="text-[11px] text-muted-foreground">{label}</dt>
                </div>
              ))}
            </dl>
            {discussion.counts.suggestions.total > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                Suggestions: {discussion.counts.suggestions.open} open · {discussion.counts.suggestions.accepted} accepted · {discussion.counts.suggestions.declined} declined
              </p>
            )}
            {discussion.summary ? (
              <>
                <p className="text-[13px]"><span className="text-xs text-muted-foreground">{SENTIMENT[discussion.summary.sentiment]} · </span>{discussion.summary.summary}</p>
                <Points label="Themes" points={discussion.summary.themes} />
                <Points label="Agreement" points={discussion.summary.agreements} />
                <Points label="Concerns" points={discussion.summary.concerns} />
                <Points label="Open questions" points={discussion.summary.openQuestions} />
                <Points label="Suggestions worth a look" points={discussion.summary.suggestionHighlights} />
                {discussion.insufficient && <AiNotice>Only a few comments so far, so this summary may change a lot.</AiNotice>}
                <AiMetaLine meta={discussion.meta} note={discussion.counts.analysed < discussion.counts.comments + discussion.counts.suggestions.total ? `Newest ${discussion.counts.analysed} read` : undefined} />
              </>
            ) : (
              <p className="text-xs text-muted-foreground">No comments or suggestions yet, so there is nothing to summarise.</p>
            )}
          </div>
        )}
      </Section>

      <Section
        title="Similar ideas"
        icon={Search}
        aside={
          <div className="flex gap-1">
            <Button type="button" size="sm" variant="ghost" onClick={() => findSimilar(false)} loading={busy === 'similar'}>Find</Button>
            {f.similar.available && <Button type="button" size="sm" variant="secondary" onClick={() => findSimilar(true)} loading={busy === 'similar:explain'}>Explain with AI</Button>}
          </div>
        }
      >
        {!similar && !similarError && busy !== 'similar' && busy !== 'similar:explain' && (
          <p className="text-xs text-muted-foreground">Finds ideas with the same words among the ideas you can see. “Explain with AI” confirms real overlaps and says how they relate.</p>
        )}
        {(busy === 'similar' || busy === 'similar:explain') && <AiLoading label="Comparing ideas…" lines={2} />}
        {similarError && <AiError message={similarError} onRetry={() => findSimilar(false)} />}
        {similar && !busy?.startsWith('similar') && (
          similar.matches.length ? (
            <ul className="divide-y divide-border">
              {similar.matches.map((m) => (
                <li key={m.id} className="py-2">
                  <div className="flex items-center gap-2">
                    {onOpenIdea ? (
                      <button type="button" onClick={() => onOpenIdea(m.id)} className="min-w-0 truncate text-left text-[13px] font-medium text-primary hover:underline">{m.title}</button>
                    ) : (
                      <span className="min-w-0 truncate text-[13px] font-medium">{m.title}</span>
                    )}
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      {m.relation ? RELATION_LABELS[m.relation] : `${Math.round(m.score * 100)}% word match`}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {[m.stage, m.converted ? 'already a task' : null, m.archived ? 'archived' : null, `${m.votes} votes`].filter(Boolean).join(' · ')}
                  </p>
                  {m.reason && <p className="text-xs text-foreground">{m.reason}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No similar ideas among the ones you can see.</p>
          )
        )}
        {similar?.explained && <AiMetaLine meta={similar.meta} />}
      </Section>

      <Section title="Turn into work" icon={ListChecks}>
        {workError && <AiError message={workError} />}
        {workNotice && <p role="status" className="text-[13px] text-success">{workNotice}</p>}
        {idea.linkedTaskId ? (
          <p className="text-xs text-muted-foreground">This idea is already linked to a task.</p>
        ) : !approved ? (
          <AiNotice>This idea needs approval before it can become tasks.</AiNotice>
        ) : !idea.capabilities.promote ? (
          <AiNotice>Your role cannot turn ideas into tasks.</AiNotice>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">The AI Task Creator drafts tasks from this idea. You review and edit every draft; nothing is created until you confirm.</p>
            {plan?.requiresShareConfirmation && !creatorOpen && (
              <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-2.5">
                <label className="flex items-start gap-2 text-[13px]">
                  <input type="checkbox" className="mt-0.5" checked={shareOk} onChange={(e) => setShareOk(e.target.checked)} />
                  <span>This idea is in your Sketchpad. I understand its details will be visible to everyone who can see the new tasks.</span>
                </label>
                <div className="flex justify-end"><Button type="button" size="sm" disabled={!shareOk} onClick={() => setCreatorOpen(true)}>Continue</Button></div>
              </div>
            )}
            <Button type="button" size="sm" onClick={startTasks} loading={busy === 'plan'} disabled={!canPlanTasks}>
              <Wand2 className="h-3.5 w-3.5" strokeWidth={1.5} /> Plan tasks with AI
            </Button>
          </div>
        )}

        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center gap-2">
            <p className="flex-1 text-xs text-muted-foreground">A project proposal you can edit, then create as a project.</p>
            {f.proposal.available ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => draftProposal(Boolean(proposal))} loading={busy === 'proposal'}>
                <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.5} /> {proposal ? 'Regenerate' : 'Draft proposal'}
              </Button>
            ) : (
              <span className="text-[11px] text-muted-foreground">{f.proposal.reason}</span>
            )}
          </div>
          {busy === 'proposal' && <AiLoading label="Drafting the proposal…" lines={4} />}
          {proposal && busy !== 'proposal' && (
            <div className="space-y-2">
              <input className={`${aiInputClass} font-medium`} maxLength={80} aria-label="Project name" value={proposal.proposal.name} onChange={(e) => setP('name', e.target.value)} />
              <textarea className={aiInputClass} rows={3} aria-label="Project summary" value={proposal.proposal.summary} onChange={(e) => setP('summary', e.target.value)} />
              <div className="grid gap-2 sm:grid-cols-2">
                <LinesField id="prop-objectives" label="Objectives" value={proposal.proposal.objectives} onChange={(v) => setP('objectives', v)} />
                <LinesField id="prop-deliverables" label="Deliverables" value={proposal.proposal.deliverables} onChange={(v) => setP('deliverables', v)} />
                <LinesField id="prop-in" label="In scope" value={proposal.proposal.inScope} onChange={(v) => setP('inScope', v)} />
                <LinesField id="prop-out" label="Out of scope" value={proposal.proposal.outOfScope} onChange={(v) => setP('outOfScope', v)} />
                <LinesField id="prop-metrics" label="Success metrics" value={proposal.proposal.successMetrics} onChange={(v) => setP('successMetrics', v)} />
                <div>
                  <p className="mb-1 text-xs font-medium text-muted-foreground">Milestones</p>
                  <ol className="space-y-1 text-[13px]">
                    {proposal.proposal.milestones.map((m, i) => (
                      <li key={i}>{i + 1}. {m.name}{m.durationWeeks !== null ? <span className="text-xs text-muted-foreground"> · {m.durationWeeks} wk</span> : null}</li>
                    ))}
                  </ol>
                  {proposal.proposal.departments.length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">Suggested departments: {proposal.proposal.departments.map((d) => d.name).join(', ')}</p>
                  )}
                </div>
              </div>
              {proposal.proposal.risks.length > 0 && (
                <div>
                  <p className="text-xs text-muted-foreground">Risks</p>
                  <ul className="space-y-0.5 text-[13px]">{proposal.proposal.risks.map((r, i) => <li key={i}>{r.risk}{r.mitigation && <span className="text-muted-foreground"> → {r.mitigation}</span>}</li>)}</ul>
                </div>
              )}
              <AiMetaLine meta={proposal.meta} />
              <div className="flex justify-end">
                {proposal.canCreateProject ? (
                  <Button type="button" size="sm" onClick={() => setProjectOpen(true)} disabled={!proposal.proposal.name.trim()}>Create project from proposal…</Button>
                ) : (
                  <span className="text-[11px] text-muted-foreground">Your role cannot create projects. Copy the proposal to share it.</span>
                )}
              </div>
            </div>
          )}
        </div>
      </Section>

      {creatorOpen && plan && (
        <AdvancedAddTaskModal
          isOpen
          workspaceId={workspaceId}
          aiStart={{ instruction: plan.instruction, autoRun: true }}
          defaultProjectId={plan.projectId}
          defaultDepartmentId={plan.departmentId}
          onClose={() => setCreatorOpen(false)}
          // One task filled into the form and assigned, or several AI tasks created from the list: link either way
          onTaskCreated={(task) => {
            if (task?.id) void linkCreated([task.id]);
          }}
          onAiCreated={(result) => void linkCreated(result.created.map((c) => c.taskId))}
        />
      )}
      {projectOpen && proposal && (
        <ProjectFormModal
          isOpen
          workspaceId={workspaceId}
          initialValues={{ name: proposal.proposal.name, description: composeProposal(proposal.proposal, idea.title) }}
          onClose={() => setProjectOpen(false)}
          onSaved={() => {
            setProjectOpen(false);
            setWorkNotice('Project created from the proposal.');
          }}
        />
      )}
    </div>
  );
}
