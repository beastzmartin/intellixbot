'use client';

/** Idea detail panel. Each tab loads its own data when opened. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, BellOff, ChevronUp, Download, MoreHorizontal, Paperclip, SmilePlus, Trash2, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Idea, IdeaMeta, ideasApi } from '@/lib/api/ideas.api';
import { CONVERSION_LABELS, REVIEW_LABELS, formatBytes, timeAgo, titleCase, toLocalInput } from '@/lib/ideas/helpers';
import { cn } from '@/lib/utils';
import { ConversionDraft, ConversionFields, EMPTY_CONVERSION, conversionProblem, toConversionSettings } from './ConversionFields';
import { IdeaDiscussion } from './IdeaDiscussion';
import { IdeaAiPanel } from './ai/IdeaAiPanel';
import { ActionMenu, Chip, Markdown, MenuItem, PriorityMark, RichText, VisibilityMark, areaClass, conversionTone, errorText, fieldClass, reviewTone } from './IdeaShared';

type Tab = 'overview' | 'ai' | 'discussion' | 'suggestions' | 'voters' | 'files' | 'approval' | 'activity' | 'tasks';

interface Props {
  workspaceId: string;
  ideaId: string;
  meta: IdeaMeta;
  /** Bumped when realtime or another panel changes ideas */
  version: number;
  onClose: () => void;
  onChanged: () => void;
  onEdit: (idea: Idea) => void;
  onPromote: (ideaId: string) => void;
  menuFor: (idea: Idea) => MenuItem[];
  /** Opens another idea, e.g. a similar one found by AI */
  onOpenIdea?: (id: string) => void;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] items-start gap-2 text-sm">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** Loads a tab's data and reloads it whenever the idea changes. */
function useTabData<T>(load: () => Promise<T>, version: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    load().then((d) => live && (setData(d), setError(''))).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [version, nonce]);
  return { data, error, reload: () => setNonce((n) => n + 1) };
}

function TabState({ data, error, empty }: { data: unknown[] | null; error: string; empty: string }) {
  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (data === null) return <><Skeleton className="h-10" /><Skeleton className="h-10" /></>;
  if (!data.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return null;
}

function Voters({ workspaceId, ideaId, version }: { workspaceId: string; ideaId: string; version: number }) {
  const { data, error } = useTabData(() => ideasApi.voters(workspaceId, ideaId), version);
  return (
    <div className="space-y-2">
      <TabState data={data} error={error} empty="Nobody has voted yet." />
      {data?.map((v) => (
        <div key={v.id} className="flex items-center gap-2 text-sm">
          <Avatar size="sm" src={v.avatarUrl} name={v.displayName || 'Member'} />
          <span className="font-medium">{v.displayName || 'Member'}</span>
          <span className="ml-auto text-xs text-muted-foreground">{timeAgo(v.votedAt)}</span>
        </div>
      ))}
    </div>
  );
}

function Files({ workspaceId, idea, version, onChanged }: { workspaceId: string; idea: Idea; version: number; onChanged: () => void }) {
  const { data, error, reload } = useTabData(() => ideasApi.attachments(workspaceId, idea.id), version);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem('');
    try {
      await action();
      reload();
      onChanged();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const download = (id: string, name: string) =>
    act(async () => {
      const { blob } = await ideasApi.download(workspaceId, idea.id, id);
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  return (
    <div className="space-y-2">
      {(idea.capabilities.comment || idea.capabilities.edit) && (
        <label className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border text-xs text-muted-foreground hover:bg-surface-hover focus-within:ring-2 focus-within:ring-primary/40">
          <Paperclip className="h-4 w-4" />{busy ? 'Working…' : 'Add a file (up to 25 MB)'}
          <input type="file" multiple className="sr-only" disabled={busy}
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = '';
              act(async () => { for (const f of files) await ideasApi.upload(workspaceId, idea.id, f); });
            }} />
        </label>
      )}
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
      <TabState data={data} error={error} empty="No files attached." />
      {data?.map((f) => (
        <div key={f.id} className="flex items-center gap-2 rounded-xl border border-border p-2 text-sm">
          <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{f.originalFileName}</span>
            <span className="text-xs text-muted-foreground">{formatBytes(f.sizeBytes)} · {f.uploader?.displayName || 'Member'} · {timeAgo(f.createdAt)}</span>
          </span>
          <button type="button" aria-label={`Download ${f.originalFileName}`} onClick={() => download(f.id, f.originalFileName)} className="rounded-lg p-1.5 hover:bg-surface-hover"><Download className="h-4 w-4" /></button>
          {f.canDelete && (
            <button type="button" aria-label={`Remove ${f.originalFileName}`}
              onClick={() => window.confirm(`Remove ${f.originalFileName}?`) && act(() => ideasApi.removeAttachment(workspaceId, idea.id, f.id))}
              className="rounded-lg p-1.5 text-destructive hover:bg-surface-hover"><Trash2 className="h-4 w-4" /></button>
          )}
        </div>
      ))}
    </div>
  );
}

const ACTION_TEXT: Record<string, string> = {
  CREATED: 'captured the idea', UPDATED: 'edited the idea', SHARED: 'changed who can see it', MOVED: 'moved it',
  VOTED: 'voted', UNVOTED: 'removed their vote', COMMENTED: 'commented', REPLIED: 'replied', SUGGESTED: 'made a suggestion',
  SUGGESTION_ACCEPTED: 'accepted a suggestion', SUGGESTION_DECLINED: 'declined a suggestion', SUGGESTION_OPEN: 'reopened a suggestion',
  COMMENT_REMOVED: 'removed a comment', FILE_ADDED: 'added a file', FILE_REMOVED: 'removed a file',
  SUBMITTED_FOR_REVIEW: 'sent it for review', RESUBMITTED: 'resubmitted it', REVIEWER_ASSIGNED: 'changed the reviewer',
  APPROVED: 'approved it', REJECTED: 'rejected it', CHANGES_REQUESTED: 'requested changes', APPROVAL_RESET: 'changed it, so approval is needed again',
  CONVERSION_SCHEDULED: 'scheduled the task conversion', CONVERSION_CANCELLED: 'cancelled the conversion', CONVERSION_RETRIED: 'retried the conversion',
  CONVERSION_BLOCKED: 'Conversion blocked', CONVERSION_FAILED: 'Conversion failed', CONVERTED: 'promoted it to a task',
  ARCHIVED: 'archived it', RESTORED: 'restored it',
};

function Timeline({ workspaceId, ideaId, version }: { workspaceId: string; ideaId: string; version: number }) {
  const { data, error } = useTabData(() => ideasApi.activity(workspaceId, ideaId), version);
  return (
    <div className="space-y-2">
      <TabState data={data} error={error} empty="No activity yet." />
      <ol className="space-y-3 border-l border-border pl-3">
        {data?.map((a) => (
          <li key={a.id} className="text-sm">
            <span className="font-medium">{a.actor?.displayName || ''}</span> {ACTION_TEXT[a.action] || titleCase(a.action)}
            {a.detail?.to && a.action === 'MOVED' ? ` to ${a.detail.to}` : ''}
            <span className="block text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Review({ workspaceId, idea, meta, version, run, busy }: { workspaceId: string; idea: Idea; meta: IdeaMeta; version: number; run: (a: () => Promise<unknown>) => Promise<boolean>; busy: boolean }) {
  const { data, error } = useTabData(() => ideasApi.reviewHistory(workspaceId, idea.id), version);
  const [reviewerId, setReviewerId] = useState(idea.reviewerId || '');
  const [note, setNote] = useState('');
  useEffect(() => setReviewerId(idea.reviewerId || ''), [idea.reviewerId]);
  const can = idea.capabilities;
  const reviewers = meta.members.filter((m) => m.canReview && m.id !== idea.authorId);
  const decide = async (decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES') => {
    if (await run(() => ideasApi.decide(workspaceId, idea.id, decision, note.trim() || undefined))) setNote('');
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {idea.reviewStatus === 'NONE'
          ? <span className="text-muted-foreground">{idea.requiresApproval ? 'Approval is required before conversion.' : 'Not submitted for review.'}</span>
          : <Chip tone={reviewTone(idea.reviewStatus)}>{REVIEW_LABELS[idea.reviewStatus]}</Chip>}
        {idea.reviewer && <span className="text-xs text-muted-foreground">Reviewer: {idea.reviewer.displayName}</span>}
      </div>
      {idea.visibility === 'PRIVATE' && !idea.linkedTaskId && <p className="text-xs text-muted-foreground">Share the idea before sending it for review.</p>}
      {(can.submitReview || can.assignReviewer) && (
        <select className={fieldClass} aria-label="Reviewer" value={reviewerId} disabled={busy}
          onChange={(e) => {
            setReviewerId(e.target.value);
            if (!can.submitReview) run(() => ideasApi.assignReviewer(workspaceId, idea.id, e.target.value || null));
          }}>
          <option value="">Any eligible reviewer</option>
          {reviewers.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </select>
      )}
      {(can.submitReview || can.review) && (
        <textarea rows={2} className={areaClass} aria-label="Review note" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={can.review ? 'Reviewer comment (required to reject or request changes)' : 'Note for the reviewer (optional)'} />
      )}
      <div className="flex flex-wrap gap-2">
        {can.submitReview && (
          <Button size="sm" loading={busy} onClick={async () => {
            if (await run(() => ideasApi.submitReview(workspaceId, idea.id, { reviewerId: reviewerId || null, note: note.trim() || undefined }))) setNote('');
          }}>{idea.reviewStatus === 'NONE' ? 'Submit for Review' : 'Resubmit'}</Button>
        )}
        {can.review && (
          <>
            <Button size="sm" disabled={busy} onClick={() => decide('APPROVE')}>Approve</Button>
            <Button size="sm" variant="secondary" disabled={busy || !note.trim()} onClick={() => decide('REQUEST_CHANGES')}>Request Changes</Button>
            <Button size="sm" variant="destructive" disabled={busy || !note.trim()} onClick={() => decide('REJECT')}>Reject</Button>
          </>
        )}
      </div>
      <h3 className="text-xs font-semibold text-muted-foreground">Approval history</h3>
      <TabState data={data} error={error} empty="No review history." />
      {data?.map((h) => (
        <div key={h.id} className="rounded-xl border border-border p-2.5 text-sm">
          <p><span className="font-medium">{h.actor?.displayName || 'Member'}</span> · {titleCase(h.action.replace('DECISION_', ''))}</p>
          {h.comment && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{h.comment}</p>}
          <p className="text-xs text-muted-foreground">{new Date(h.createdAt).toLocaleString()}</p>
        </div>
      ))}
    </div>
  );
}

function Conversion({ workspaceId, idea, run, busy, onPromote }: { workspaceId: string; idea: Idea; run: (a: () => Promise<unknown>) => Promise<boolean>; busy: boolean; onPromote: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ConversionDraft>(EMPTY_CONVERSION);
  const [problem, setProblem] = useState('');
  const active = ['SCHEDULED', 'WAITING_APPROVAL', 'BLOCKED', 'FAILED'].includes(idea.conversionState);
  const open = () => {
    setDraft({
      mode: idea.conversionMode === 'MANUAL' ? 'AT_DATETIME' : idea.conversionMode,
      afterDays: String(idea.conversionAfterDays || 7),
      at: idea.conversionMode === 'AT_DATETIME' ? toLocalInput(idea.conversionScheduledAt) : '',
      confirmShare: false,
    });
    setProblem('');
    setEditing(true);
  };
  return (
    <section className="space-y-2 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Task conversion</h3>
        {idea.conversionState !== 'NONE' && <Chip tone={conversionTone(idea.conversionState)}>{CONVERSION_LABELS[idea.conversionState]}</Chip>}
      </div>
      {idea.linkedTask ? (
        <div className="space-y-1.5 text-sm">
          <p className="text-xs text-muted-foreground">
            Converted {idea.convertedAt ? new Date(idea.convertedAt).toLocaleString() : ''}{idea.convertedBy ? ` by ${idea.convertedBy.displayName}` : ''}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={idea.linkedTask.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Task progress">
            <div className="h-full bg-primary" style={{ width: `${idea.linkedTask.progress}%` }} />
          </div>
          <p className="text-xs">{idea.linkedTask.taskKey} · {idea.linkedTask.statusName} · {idea.linkedTask.progress}%</p>
          {idea.linkedTask.accessible ? (
            <Link href={`/tasks/${idea.linkedTask.id}`} className="font-medium text-primary hover:underline">Open task: {idea.linkedTask.title}</Link>
          ) : (
            <p className="text-xs text-muted-foreground">{idea.linkedTask.removed ? 'The task has been deleted.' : 'You do not have access to the task itself.'}</p>
          )}
        </div>
      ) : (
        <>
          {idea.conversionState === 'SCHEDULED' && idea.conversionScheduledAt && (
            <p className="text-sm">Runs {new Date(idea.conversionScheduledAt).toLocaleString()}</p>
          )}
          {idea.conversionError && <p className="text-xs text-destructive">{idea.conversionError.replace(/^[A-Z_]+: /, '')}</p>}
          {idea.conversionState === 'NONE' && <p className="text-xs text-muted-foreground">No automatic conversion is set.</p>}
          {editing ? (
            <div className="space-y-2">
              <ConversionFields value={draft} onChange={setDraft} isPrivate={idea.visibility === 'PRIVATE'} />
              {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Close</Button>
                <Button size="sm" loading={busy} onClick={async () => {
                  const issue = conversionProblem(draft, idea.visibility === 'PRIVATE');
                  if (issue) return setProblem(issue);
                  if (await run(() => ideasApi.schedule(workspaceId, idea.id, toConversionSettings(draft)))) setEditing(false);
                }}>Save Schedule</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {idea.capabilities.promote && <Button size="sm" onClick={onPromote}>Promote to Task</Button>}
              {idea.capabilities.schedule && <Button size="sm" variant="secondary" onClick={open}>{active ? 'Reschedule' : 'Schedule'}</Button>}
              {idea.capabilities.schedule && ['BLOCKED', 'FAILED'].includes(idea.conversionState) && (
                <Button size="sm" variant="secondary" loading={busy} onClick={() => run(() => ideasApi.retryConversion(workspaceId, idea.id))}>Retry Now</Button>
              )}
              {idea.capabilities.schedule && active && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => ideasApi.cancelConversion(workspaceId, idea.id))}>Cancel Schedule</Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function IdeaDrawer({ workspaceId, ideaId, meta, version, onClose, onChanged, onEdit, onPromote, menuFor, onOpenIdea }: Props) {
  const [idea, setIdea] = useState<Idea | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState('');
  const [gone, setGone] = useState('');
  const [busy, setBusy] = useState(false);
  const [editTitle, setEditTitle] = useState<string | null>(null);
  const [editBody, setEditBody] = useState<string | null>(null);
  const [local, setLocal] = useState(0);
  const requested = useRef(0);

  const load = useCallback(async () => {
    const mine = ++requested.current;
    try {
      const next = await ideasApi.get(workspaceId, ideaId);
      if (mine === requested.current) {
        setIdea(next);
        setGone('');
      }
    } catch (err: any) {
      if (mine === requested.current && err?.name !== 'AbortError') setGone(errorText(err, 'This idea is not available.'));
    }
  }, [workspaceId, ideaId]);

  useEffect(() => {
    setIdea(null);
    setTab('overview');
    setEditTitle(null);
    setEditBody(null);
    setError('');
  }, [ideaId]);
  useEffect(() => { void load(); }, [load, version, local]);

  const refresh = () => {
    setLocal((n) => n + 1);
    onChanged();
  };
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      refresh();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const vote = () => {
    if (!idea) return;
    const before = idea;
    setIdea({ ...idea, voted: !idea.voted, voteCount: idea.voteCount + (idea.voted ? -1 : 1) });
    run(() => ideasApi.vote(workspaceId, idea.id, !before.voted)).then((ok) => !ok && setIdea(before));
  };

  const tabs: Array<[Tab, string]> = idea
    ? [
        ['overview', 'Overview'], ['ai', 'AI'], ['discussion', `Discussion ${idea.commentCount}`], ['suggestions', `Suggestions ${idea.suggestionCount}`],
        ['voters', `Voters ${idea.voteCount}`], ['files', `Files ${idea.attachmentCount}`], ['approval', 'Approval'],
        ['activity', 'Activity'], ['tasks', 'Linked Task'],
      ]
    : [];
  const stage = meta.stages.find((s) => s.id === idea?.stageId);
  const tabVersion = version * 100000 + local;

  return (
    <Dialog isOpen onClose={onClose} variant="side" ariaLabel={idea?.title || 'Idea'} className="max-w-2xl">
      <div className="shrink-0 space-y-3 border-b border-border bg-card px-5 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {!idea ? <Skeleton className="h-6 w-2/3" /> : editTitle !== null ? (
              <input autoFocus aria-label="Idea title" maxLength={255} value={editTitle} onChange={(e) => setEditTitle(e.target.value)}
                onBlur={() => {
                  const title = editTitle.trim();
                  setEditTitle(null);
                  if (title && title !== idea.title) run(() => ideasApi.update(workspaceId, idea.id, { title }));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') { e.preventDefault(); setEditTitle(null); }
                }}
                className="w-full rounded-lg border border-primary bg-input px-2 py-1 text-lg font-bold focus:outline-hidden" />
            ) : (
              <h2 className="break-words text-lg font-bold">
                {idea.capabilities.edit
                  ? <button type="button" title="Edit title" onClick={() => setEditTitle(idea.title)} className="text-left hover:text-primary">{idea.title}</button>
                  : idea.title}
              </h2>
            )}
            {idea && (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <VisibilityMark value={idea.visibility} withLabel />
                <span>by {idea.author?.displayName || 'Member'} · {timeAgo(idea.createdAt)}</span>
                {idea.archivedAt && <Chip tone="warn">Archived</Chip>}
              </p>
            )}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover"><X className="h-5 w-5" /></button>
        </div>
        {idea && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant={idea.voted ? 'primary' : 'secondary'} disabled={!idea.capabilities.vote || busy} aria-pressed={idea.voted} onClick={vote}>
                <ChevronUp className="h-4 w-4" />{idea.voted ? 'Voted' : 'Vote'} {idea.voteCount}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => ideasApi.follow(workspaceId, idea.id, !idea.following))}>
                {idea.following ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}{idea.following ? 'Unfollow' : 'Follow'}
              </Button>
              {idea.capabilities.edit && <Button size="sm" variant="ghost" onClick={() => onEdit(idea)}>{idea.capabilities.share ? 'Edit & Share' : 'Edit'}</Button>}
              <ActionMenu label="More actions" items={menuFor(idea)} className="border border-border"><MoreHorizontal className="h-4 w-4" /></ActionMenu>
              {idea.capabilities.promote && <Button size="sm" className="ml-auto" onClick={() => onPromote(idea.id)}>Promote to Task</Button>}
              {idea.linkedTask?.accessible && (
                <Link href={`/tasks/${idea.linkedTask.id}`} className="ml-auto text-sm font-semibold text-primary hover:underline">Open {idea.linkedTask.taskKey}</Link>
              )}
            </div>
            <div role="tablist" aria-label="Idea sections" className="-mb-px flex gap-0.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {tabs.map(([key, label]) => (
                <button key={key} role="tab" type="button" aria-selected={tab === key} onClick={() => setTab(key)}
                  className={cn('whitespace-nowrap border-b-2 px-2 py-2 text-xs font-semibold', tab === key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5" role="tabpanel">
        {gone && <p role="alert" className="text-sm text-destructive">{gone}</p>}
        {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</p>}
        {!idea && !gone && <><Skeleton className="h-24" /><Skeleton className="h-40" /></>}
        {idea && !gone && tab === 'overview' && (
          <>
            {editBody !== null ? (
              <div className="space-y-2">
                <RichText value={editBody} onChange={setEditBody} rows={8} />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setEditBody(null)}>Cancel</Button>
                  <Button size="sm" loading={busy} onClick={async () => {
                    if (await run(() => ideasApi.update(workspaceId, idea.id, { description: editBody.trim() || null }))) setEditBody(null);
                  }}>Save</Button>
                </div>
              </div>
            ) : (
              <div>
                {idea.description ? <Markdown source={idea.description} /> : <p className="text-sm text-muted-foreground">No description yet.</p>}
                {idea.capabilities.edit && (
                  <button type="button" onClick={() => setEditBody(idea.description || '')} className="mt-2 text-xs font-medium text-primary">Edit description</button>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              {idea.reactions?.map((r) => (
                <button key={r.emoji} type="button" aria-pressed={r.mine} disabled={!idea.capabilities.comment}
                  onClick={() => run(() => ideasApi.react(workspaceId, idea.id, idea.id, r.emoji))}
                  className={cn('rounded-full border px-2 py-0.5 text-xs', r.mine ? 'border-primary bg-primary/10' : 'border-border')}>{r.emoji} {r.count}</button>
              ))}
              {idea.capabilities.comment && (
                <ActionMenu label="Add reaction" items={meta.reactions.map((emoji) => ({ label: emoji, onSelect: () => run(() => ideasApi.react(workspaceId, idea.id, idea.id, emoji)) }))}>
                  <SmilePlus className="h-4 w-4" />
                </ActionMenu>
              )}
            </div>
            <dl className="space-y-2 rounded-xl border border-border p-3">
              <Row label="Stage">
                {idea.capabilities.move ? (
                  <select className={fieldClass} aria-label="Stage" value={idea.stageId || ''} disabled={busy}
                    onChange={(e) => {
                      const target = meta.stages.find((s) => s.id === e.target.value);
                      if (target?.kind === 'CONVERTED') onPromote(idea.id);
                      else run(() => ideasApi.move(workspaceId, idea.id, { stageId: e.target.value }));
                    }}>
                    {meta.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                ) : stage?.name}
              </Row>
              <Row label="Priority"><PriorityMark value={idea.priority} /></Row>
              <Row label="Category">{titleCase(idea.category)}</Row>
              <Row label="Assignee">{idea.assignee?.displayName || 'Unassigned'}{idea.assignDepartmentMembers ? ' + department' : ''}</Row>
              <Row label="Department">{idea.department?.name || 'None'}</Row>
              {idea.visibility === 'DEPARTMENTS' && <Row label="Shared with">{idea.sharedDepartments.map((d) => d.name).join(', ')}</Row>}
              <Row label="Project">{idea.project?.name || 'None'}</Row>
              <Row label="Tags">{idea.tags.length ? <span className="flex flex-wrap gap-1">{idea.tags.map((t) => <Chip key={t}>#{t}</Chip>)}</span> : 'None'}</Row>
              <Row label="Review">{idea.reviewStatus === 'NONE' ? (idea.requiresApproval ? 'Required' : 'Not required') : REVIEW_LABELS[idea.reviewStatus]}</Row>
            </dl>
            <Conversion workspaceId={workspaceId} idea={idea} run={run} busy={busy} onPromote={() => onPromote(idea.id)} />
          </>
        )}
        {idea && !gone && (tab === 'discussion' || tab === 'suggestions') && (
          <IdeaDiscussion key={tab} workspaceId={workspaceId} idea={idea} meta={meta} version={version}
            kind={tab === 'suggestions' ? 'SUGGESTION' : 'COMMENT'} onChanged={refresh} />
        )}
        {idea && !gone && tab === 'ai' && <IdeaAiPanel workspaceId={workspaceId} idea={idea} onChanged={refresh} onOpenIdea={onOpenIdea} />}
        {idea && !gone && tab === 'voters' && <Voters workspaceId={workspaceId} ideaId={idea.id} version={tabVersion} />}
        {idea && !gone && tab === 'files' && <Files workspaceId={workspaceId} idea={idea} version={tabVersion} onChanged={refresh} />}
        {idea && !gone && tab === 'approval' && <Review workspaceId={workspaceId} idea={idea} meta={meta} version={tabVersion} run={run} busy={busy} />}
        {idea && !gone && tab === 'activity' && <Timeline workspaceId={workspaceId} ideaId={idea.id} version={tabVersion} />}
        {idea && !gone && tab === 'tasks' && <Conversion workspaceId={workspaceId} idea={idea} run={run} busy={busy} onPromote={() => onPromote(idea.id)} />}
      </div>
    </Dialog>
  );
}
