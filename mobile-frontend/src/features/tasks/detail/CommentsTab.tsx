/**
 * Task comments (repo unit 10).
 *
 * GET /tasks/{id}/comments returns every comment, oldest first, unpaged; the
 * app shows the newest 20 top-level comments and pages back locally.
 * Mentions use the workspace member picker (create-context members for the
 * task's project) and are sent as `@<userId>` tokens. Reactions toggle.
 * Deletion is offered with task.update; the server decides (403 is shown).
 * Typing: `typing:start/stop` to the task room; others' typing comes from
 * `comment.typing.changed`.
 * Offline: a comment can be queued; it is shown as "Waiting to send" and
 * replayed by the outbox (taskOfflineService.ts checks for duplicates first).
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {radius, spacing, useTheme} from '../../../design/theme';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {realtimeClient} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {deleteComment, fetchComments, postComment, toggleReaction} from '../api/collaboration';
import type {TaskComment} from '../api/collabSchemas';
import {
  activeMentionQuery,
  encodeMentions,
  filterCandidates,
  insertMention,
  renderMentions,
  type ChosenMention,
  type MentionCandidate,
} from '../collab/mentions';
import {usePickerContext} from '../pickers/TaskPickerFields';

const PAGE = 20;
/** Reactions offered on mobile; the server accepts any emoji string up to its DTO limit. */
const REACTIONS: ReadonlyArray<{emoji: string; name: string}> = [
  {emoji: '👍', name: 'thumbs up'},
  {emoji: '🎉', name: 'celebrate'},
  {emoji: '👀', name: 'looking'},
  {emoji: '✅', name: 'done'},
];

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  projectId: string | null;
  /** Names of people typing, from comment.typing.changed (self excluded by the caller). */
  typingNames: ReadonlyArray<string>;
}

export function CommentsTab({scope, taskId, projectId, typingNames}: Props): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canRead = useCapability('tasks.discuss.read', scope) === 'allowed';
  const canComment = useCapability('tasks.comment', scope) === 'allowed';
  const [pages, setPages] = useState(1);
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const [chosen, setChosen] = useState<ChosenMention[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyComment, setBusyComment] = useState<string | null>(null);
  const typingRef = useRef(false);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const q = useScopedQuery<TaskComment[]>({
    scope,
    key: ['task-comments', taskId],
    enabled: canRead,
    load: useCallback((signal: AbortSignal) => fetchComments(scope, taskId, signal), [scope, taskId]),
  });
  const members = usePickerContext(scope, projectId, canComment);

  // Stable snapshot: getForScope builds a new array, so it is copied into state on change.
  const [queued, setQueued] = useState<ReadonlyArray<OutboxMutation>>([]);
  useEffect(() => {
    void outboxQueue.ensureLoaded().then(() => setQueued(outboxQueue.getForScope(scope)));
    return outboxQueue.subscribe(() => setQueued(outboxQueue.getForScope(scope)));
  }, [scope]);
  const myQueued = useMemo(
    () => queued.filter((m): m is Extract<OutboxMutation, {kind: 'task.comment'}> => m.kind === 'task.comment' && m.payload.taskId === taskId),
    [queued, taskId],
  );

  const candidates: MentionCandidate[] = useMemo(
    () => (members.data?.eligibleMembers ?? []).map(m => ({userId: m.userId, displayName: m.user?.displayName ?? 'Member'})),
    [members.data],
  );
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of candidates) {
      map.set(c.userId.toLowerCase(), c.displayName);
    }
    for (const c of q.data ?? []) {
      for (const m of c.mentions ?? []) {
        if (m.user?.id != null && m.user.displayName != null) {
          map.set(m.user.id.toLowerCase(), m.user.displayName);
        }
      }
      if (c.author?.displayName != null) {
        map.set(c.authorId.toLowerCase(), c.author.displayName);
      }
    }
    return map;
  }, [candidates, q.data]);

  const topLevel = useMemo(() => (q.data ?? []).filter(c => c.parentCommentId == null), [q.data]);
  const shown = topLevel.slice(Math.max(0, topLevel.length - pages * PAGE));
  const hiddenCount = topLevel.length - shown.length;

  const mention = activeMentionQuery(text, cursor);
  const suggestions = mention != null ? filterCandidates(candidates, mention.query) : [];

  const stopTyping = useCallback(() => {
    if (typingRef.current) {
      typingRef.current = false;
      realtimeClient.sendPresence('typing:stop', taskId);
    }
  }, [taskId]);
  useEffect(() => stopTyping, [stopTyping]);

  const onChangeText = (t: string): void => {
    setText(t);
    setSendError(null);
    if (t.trim() !== '' && !typingRef.current) {
      typingRef.current = true;
      realtimeClient.sendPresence('typing:start', taskId);
    } else if (t.trim() === '') {
      stopTyping();
    }
  };

  const send = useCallback(async () => {
    const trimmed = text.trim();
    if (trimmed === '' || sending) {
      return;
    }
    const {content} = encodeMentions(trimmed, chosen);
    setSending(true);
    setSendError(null);
    stopTyping();
    try {
      if (!online) {
        await outboxQueue.enqueueTaskComment(scope, {taskId, content});
        setText('');
        setChosen([]);
        return;
      }
      const {result, stillCurrent} = await postComment(scope, taskId, {content});
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setText('');
        setChosen([]);
        invalidateScoped(['task-comments', taskId], scope);
        q.refresh();
      } else if (result.isNetworkError) {
        // The request may or may not have arrived: queue it; replay checks for a duplicate first.
        await outboxQueue.enqueueTaskComment(scope, {taskId, content});
        setText('');
        setChosen([]);
        setSendError('Connection lost. Your comment will be sent when you are back online.');
      } else {
        const issue = result.problem.fieldIssues?.find(i => i.field === 'content');
        setSendError(issue?.message ?? result.problem.detail ?? 'Your comment could not be posted.');
      }
    } finally {
      setSending(false);
    }
  }, [text, sending, chosen, stopTyping, online, scope, taskId, q]);

  const react = useCallback(
    async (commentId: string, emoji: string) => {
      if (busyComment != null) {
        return;
      }
      setBusyComment(commentId);
      try {
        const {result, stillCurrent} = await toggleReaction(scope, taskId, commentId, emoji);
        if (stillCurrent) {
          if (!result.ok) {
            setNotice(result.problem.detail ?? 'Reaction not saved. Try again.');
          }
          q.refresh();
        }
      } finally {
        setBusyComment(null);
      }
    },
    [busyComment, scope, taskId, q],
  );

  const executeRemove = useCallback(
    async (commentId: string) => {
      setBusyComment(commentId);
      try {
        const {result, stillCurrent} = await deleteComment(scope, commentId);
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setNotice(result.problem.detail ?? 'You may not be allowed to delete this comment.');
        }
        q.refresh();
      } finally {
        setBusyComment(null);
      }
    },
    [scope, q],
  );

  if (!canRead) {
    return <ScreenState kind="denied" message="You cannot read comments on this task." />;
  }

  return (
    <View style={styles.wrap}>
      {q.status === 'loading' && <ScreenState kind="loading" />}
      {(q.status === 'error' || q.status === 'offline' || q.status === 'denied') && q.data == null && (
        <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={q.refresh} />
      )}
      {q.data != null && topLevel.length === 0 && myQueued.length === 0 && <ScreenState kind="empty" message="No comments yet." />}

      {hiddenCount > 0 && <Button label={`Show ${Math.min(PAGE, hiddenCount)} earlier`} variant="ghost" size="sm" onPress={() => setPages(p => p + 1)} />}

      {shown.map(c => (
        <CommentItem
          key={c.id}
          comment={c}
          names={names}
          me={scope.accountId}
          canDelete={canComment}
          busy={busyComment === c.id}
          onReact={emoji => void react(c.id, emoji)}
          onDelete={() => setConfirmDeleteId(c.id)}
        />
      ))}

      {myQueued.map(m => (
        <View key={m.localMutationId} style={[styles.comment, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
          <Text variant="bodySm" color={m.status === 'conflict' || m.status === 'failed' ? 'danger' : 'muted'}>
            {m.status === 'queued' || m.status === 'syncing' ? 'Waiting to send' : m.lastError ?? 'Not sent'}
          </Text>
          <Text>{renderMentions(m.payload.content, names).map(s => s.text).join('')}</Text>
          {(m.status === 'failed' || m.status === 'conflict') && (
            <Button label="Discard" variant="ghost" size="sm" onPress={() => void outboxQueue.remove(m.localMutationId)} />
          )}
        </View>
      ))}

      {typingNames.length > 0 && (
        <Text variant="bodySm" color="muted" accessibilityLiveRegion="polite">
          {typingNames.length === 1 ? `${typingNames[0]} is typing…` : `${typingNames.length} people are typing…`}
        </Text>
      )}

      {canComment ? (
        <View style={styles.composer}>
          {suggestions.length > 0 && (
            <View style={[styles.suggest, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]} accessibilityRole="menu">
              {suggestions.map(s => (
                <Pressable
                  key={s.userId}
                  onPress={() => {
                    const next = insertMention(text, cursor, s);
                    setText(next.text);
                    setCursor(next.cursor);
                    setChosen(prev => [...prev, s]);
                  }}
                  accessibilityRole="menuitem"
                  accessibilityLabel={`Mention ${s.displayName}`}
                  style={styles.suggestRow}
                >
                  <Text>{s.displayName}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <TextField
            value={text}
            onChangeText={onChangeText}
            onSelectionChange={e => setCursor(e.nativeEvent.selection.end)}
            onBlur={stopTyping}
            placeholder={online ? 'Write a comment. Type @ to mention someone.' : 'Offline: your comment will be sent later.'}
            multiline
            numberOfLines={3}
            maxLength={10000}
            error={sendError}
            accessibilityLabel="Comment"
          />
          <Button label={online ? 'Post comment' : 'Queue comment'} loading={sending} disabled={text.trim() === ''} onPress={() => void send()} />
        </View>
      ) : (
        <Text variant="bodySm" color="muted">
          You don’t have permission to comment on this task.
        </Text>
      )}
      {notice != null && <Toast message={notice} />}
      <ConfirmActionSheet
        visible={confirmDeleteId != null}
        title="Delete comment?"
        summary="This cannot be undone."
        confirmLabel="Delete"
        destructive
        busy={confirmDeleteId != null && busyComment === confirmDeleteId}
        onClose={() => setConfirmDeleteId(null)}
        onConfirm={() => {
          if (confirmDeleteId == null) {
            return;
          }
          const targetId = confirmDeleteId;
          setConfirmDeleteId(null);
          void executeRemove(targetId);
        }}
      />
    </View>
  );
}

function CommentItem({
  comment,
  names,
  me,
  canDelete,
  busy,
  onReact,
  onDelete,
}: {
  comment: TaskComment;
  names: ReadonlyMap<string, string>;
  me: string;
  canDelete: boolean;
  busy: boolean;
  onReact: (emoji: string) => void;
  onDelete: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const segments = renderMentions(comment.content, names);
  const counts = new Map<string, {n: number; mine: boolean}>();
  for (const r of comment.reactions ?? []) {
    const cur = counts.get(r.emoji) ?? {n: 0, mine: false};
    counts.set(r.emoji, {n: cur.n + 1, mine: cur.mine || r.userId === me});
  }
  const author = comment.author?.displayName ?? 'Member';
  const when = new Date(comment.createdAt);
  const replies = comment.replies ?? [];
  return (
    <View style={[styles.comment, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]} accessible={false}>
      <View style={styles.commentHead}>
        <Text variant="labelSm">{author}</Text>
        <Text variant="bodySm" color="muted">
          {Number.isNaN(when.getTime()) ? '' : when.toLocaleString()}
        </Text>
      </View>
      <Text>
        {segments.map((s, i) => (
          <Text key={i} color={s.kind === 'mention' ? 'brand' : 'primary'}>
            {s.text}
          </Text>
        ))}
      </Text>
      {replies.length > 0 && (
        <Text variant="bodySm" color="muted">
          {replies.length === 1 ? '1 reply' : `${replies.length} replies`} (open on the web to read threads)
        </Text>
      )}
      <View style={styles.reactions}>
        {REACTIONS.map(r => {
          const c = counts.get(r.emoji);
          return (
            <Pressable
              key={r.emoji}
              disabled={busy}
              onPress={() => onReact(r.emoji)}
              accessibilityRole="button"
              accessibilityState={{selected: c?.mine === true, disabled: busy}}
              accessibilityLabel={`${c?.mine === true ? 'Remove' : 'Add'} ${r.name} reaction${c != null ? `, ${c.n} so far` : ''}`}
              style={[
                styles.reaction,
                {
                  borderColor: c?.mine === true ? tokens.brandFill : tokens.borderDefault,
                  backgroundColor: c?.mine === true ? tokens.brandSubtle : 'transparent',
                },
              ]}
            >
              <Text variant="bodySm">{c != null ? `${r.emoji} ${c.n}` : r.emoji}</Text>
            </Pressable>
          );
        })}
        {canDelete && (
          <Pressable onPress={onDelete} disabled={busy} accessibilityRole="button" accessibilityLabel={`Delete comment by ${author}`} style={styles.reaction}>
            <Text variant="bodySm" color="danger">
              Delete
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  comment: {padding: spacing.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, gap: 4},
  commentHead: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  reactions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: 4},
  reaction: {minHeight: 44, minWidth: 44, paddingHorizontal: spacing.sm, borderRadius: radius.full, borderWidth: 1, alignItems: 'center', justifyContent: 'center'},
  composer: {gap: spacing.xs},
  suggest: {borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md},
  suggestRow: {minHeight: 44, paddingHorizontal: spacing.sm, justifyContent: 'center'},
});
