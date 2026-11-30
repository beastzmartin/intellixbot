'use client';

/** Comments and suggestions. Suggestions have their own tab, styling and status. */
import React, { useCallback, useEffect, useState } from 'react';
import { Lightbulb, SmilePlus } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Idea, IdeaComment, IdeaMeta, ideasApi } from '@/lib/api/ideas.api';
import { mentionedIds, timeAgo, titleCase } from '@/lib/ideas/helpers';
import { cn } from '@/lib/utils';
import { ActionMenu, Chip, Markdown, areaClass, errorText } from './IdeaShared';

function Composer({ placeholder, button, members, onSend, autoFocus }: {
  placeholder: string; button: string; members: IdeaMeta['members']; autoFocus?: boolean;
  onSend: (body: string, mentions: string[]) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const typing = text.match(/@([^@\n]{0,30})$/);
  const matches = typing
    ? members.filter((m) => m.displayName?.toLowerCase().startsWith(typing[1].toLowerCase()) && m.displayName.toLowerCase() !== typing[1].toLowerCase().trim()).slice(0, 5)
    : [];
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSend(text.trim(), mentionedIds(text, members));
      setText('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1.5">
      <textarea rows={2} autoFocus={autoFocus} className={areaClass} placeholder={`${placeholder} (@ to mention)`} aria-label={placeholder}
        value={text} maxLength={5000} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />
      {matches.length > 0 && (
        <div className="flex flex-wrap gap-1" aria-label="Mention suggestions">
          {matches.map((m) => (
            <button key={m.id} type="button" onClick={() => setText(text.slice(0, typing!.index) + `@${m.displayName} `)}
              className="rounded-md border border-border px-2 py-0.5 text-xs hover:bg-surface-hover">@{m.displayName}</button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={send} loading={busy} disabled={!text.trim()}>{button}</Button>
      </div>
    </div>
  );
}

export function IdeaDiscussion({ workspaceId, idea, meta, kind, version, onChanged }: {
  workspaceId: string; idea: Idea; meta: IdeaMeta; kind: 'COMMENT' | 'SUGGESTION'; version: number; onChanged: () => void;
}) {
  const [items, setItems] = useState<IdeaComment[] | null>(null);
  const [pages, setPages] = useState(1);
  const [more, setMore] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [error, setError] = useState('');
  const isSuggestion = kind === 'SUGGESTION';

  const load = useCallback(async () => {
    try {
      const results = [];
      for (let page = 1; page <= pages; page++) results.push(await ideasApi.comments(workspaceId, idea.id, kind, page));
      setItems(results.flatMap((r) => r.items));
      setMore(results[results.length - 1].meta.totalPages > pages);
      setError('');
    } catch (err) {
      setError(errorText(err));
      setItems((current) => current || []);
    }
  }, [workspaceId, idea.id, kind, pages]);

  useEffect(() => { void load(); }, [load, version]);

  const act = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await load();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const entry = (c: IdeaComment, reply = false) => (
    <div key={c.id} className={cn('flex gap-2', reply && 'ml-9')}>
      <Avatar size="sm" src={c.author?.avatarUrl} name={c.author?.displayName || 'Member'} />
      <div className="min-w-0 flex-1">
        <div className={cn('rounded-xl border p-2.5', isSuggestion && !reply ? 'border-amber-500/30 bg-amber-500/5' : 'border-border bg-card')}>
          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold">{c.author?.displayName || 'Member'}</span>
            <span className="text-muted-foreground">{timeAgo(c.createdAt)}{c.edited ? ' · edited' : ''}</span>
            {c.suggestionStatus && !c.removed && (
              <Chip tone={c.suggestionStatus === 'ACCEPTED' ? 'good' : c.suggestionStatus === 'DECLINED' ? 'bad' : 'warn'}>
                <Lightbulb className="h-3 w-3" />{titleCase(c.suggestionStatus)}
              </Chip>
            )}
          </div>
          {c.removed ? (
            <p className="text-xs italic text-muted-foreground">Removed</p>
          ) : editing?.id === c.id ? (
            <div className="space-y-1.5">
              <textarea autoFocus rows={3} className={areaClass} aria-label="Edit text" value={editing.body} onChange={(e) => setEditing({ id: c.id, body: e.target.value })} />
              <div className="flex justify-end gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                <Button size="sm" disabled={!editing.body.trim()}
                  onClick={() => act(async () => { await ideasApi.updateComment(workspaceId, idea.id, c.id, { body: editing.body }); setEditing(null); })}>Save</Button>
              </div>
            </div>
          ) : (
            <Markdown source={c.body} />
          )}
        </div>
        {!c.removed && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {c.reactions.map((r) => (
              <button key={r.emoji} type="button" aria-pressed={r.mine} disabled={!idea.capabilities.comment}
                onClick={() => act(() => ideasApi.react(workspaceId, idea.id, c.id, r.emoji))}
                className={cn('rounded-full border px-1.5', r.mine ? 'border-primary bg-primary/10' : 'border-border')}>{r.emoji} {r.count}</button>
            ))}
            {idea.capabilities.comment && (
              <ActionMenu label="Add reaction" items={meta.reactions.map((emoji) => ({ label: emoji, onSelect: () => act(() => ideasApi.react(workspaceId, idea.id, c.id, emoji)) }))}>
                <SmilePlus className="h-3.5 w-3.5" />
              </ActionMenu>
            )}
            {idea.capabilities.comment && !reply && <button type="button" onClick={() => setReplyTo(replyTo === c.id ? null : c.id)} className="hover:text-foreground">Reply</button>}
            {c.canEdit && <button type="button" onClick={() => setEditing({ id: c.id, body: c.body })} className="hover:text-foreground">Edit</button>}
            {c.canDelete && (
              <button type="button" className="hover:text-destructive"
                onClick={() => window.confirm('Remove this?') && act(() => ideasApi.deleteComment(workspaceId, idea.id, c.id))}>Remove</button>
            )}
            {c.canResolve && (['ACCEPTED', 'DECLINED', 'OPEN'] as const).filter((s) => s !== c.suggestionStatus).map((s) => (
              <button key={s} type="button" className="font-medium text-primary"
                onClick={() => act(() => ideasApi.updateComment(workspaceId, idea.id, c.id, { suggestionStatus: s }))}>
                {s === 'ACCEPTED' ? 'Accept' : s === 'DECLINED' ? 'Decline' : 'Reopen'}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const canWrite = isSuggestion ? idea.capabilities.suggest : idea.capabilities.comment;
  return (
    <div className="space-y-4">
      {canWrite && (
        <Composer members={meta.members} button={isSuggestion ? 'Suggest' : 'Comment'}
          placeholder={isSuggestion ? 'Suggest an improvement' : 'Add to the discussion'}
          onSend={async (body, mentionUserIds) => {
            await ideasApi.addComment(workspaceId, idea.id, { body, kind, mentionUserIds });
            await load();
            onChanged();
          }} />
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {items === null && <><Skeleton className="h-16" /><Skeleton className="h-16" /></>}
      {items?.length === 0 && !error && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {isSuggestion ? 'No suggestions yet.' : 'No comments yet.'}
        </p>
      )}
      {items?.map((c) => (
        <div key={c.id} className="space-y-2">
          {entry(c)}
          {c.replies?.map((r) => entry(r, true))}
          {replyTo === c.id && (
            <div className="ml-9">
              <Composer autoFocus members={meta.members} button="Reply" placeholder="Write a reply"
                onSend={async (body, mentionUserIds) => {
                  await ideasApi.addComment(workspaceId, idea.id, { body, parentId: c.id, mentionUserIds });
                  setReplyTo(null);
                  await load();
                  onChanged();
                }} />
            </div>
          )}
        </div>
      ))}
      {more && <Button variant="ghost" size="sm" onClick={() => setPages((p) => p + 1)}>Show older</Button>}
    </div>
  );
}
