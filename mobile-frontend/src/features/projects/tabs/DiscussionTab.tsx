/**
 * Project discussion (repo unit 12): comments with pins, reactions, edit,
 * delete, @mentions (project members) and read state.
 *
 * - The list is merged by comment id (logic.ts mergeComments): a duplicate
 *   realtime event, a second refresh or a replayed POST answer can never show
 *   a comment twice.
 * - Opening the tab marks the discussion read (POST …/comments/mark-read);
 *   unread comments are marked until then.
 * - Offline: the last discussion is shown (stale) and new comments are queued
 *   (DEC-141); replay checks the server for the same comment first.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {SyncNotice} from '../../../components/SyncNotice';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {activeMentionQuery, encodeMentions, filterCandidates, insertMention, renderMentions, type ChosenMention} from '../../tasks/collab/mentions';
import {usePickerContext} from '../../tasks/pickers/TaskPickerFields';
import type {ConfirmedScope} from '../../workspaces/types';
import {deleteProjectComment, editProjectComment, fetchProjectComments, markProjectCommentsRead, pinProjectComment, postProjectComment, reactProjectComment} from '../api';
import {canProject, mergeComments} from '../logic';
import {ProjectCommentsSchema, type ProjectComment, type ProjectDetail, type ProjectPermissions} from '../schemas';

const REACTIONS = [
  {emoji: '👍', name: 'thumbs up'},
  {emoji: '✅', name: 'done'},
  {emoji: '👀', name: 'looking'},
];

export function DiscussionTab({
  scope,
  project,
  perms,
  refreshTick,
  onRead,
}: {
  scope: ConfirmedScope;
  project: ProjectDetail;
  perms?: ProjectPermissions | undefined;
  refreshTick: number;
  onRead: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canCommentCap = useCapability('projects.comment', scope) === 'allowed';
  const canModerateCap = useCapability('projects.comment.moderate', scope);
  const canUpdateProjectCap = useCapability('projects.update', scope);
  const canReadDiscussion = perms == null || perms.view === true;
  const canComment = canCommentCap && canReadDiscussion;
  const canModerate =
    canProject(canModerateCap, perms, 'edit_project') ||
    canProject(canUpdateProjectCap, perms, 'edit_project');
  const [items, setItems] = useState<ProjectComment[]>([]);
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const [chosen, setChosen] = useState<ChosenMention[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{id: string; text: string} | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [queued, setQueued] = useState<ReadonlyArray<OutboxMutation>>([]);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const q = useCachedScopedQuery({
    scope,
    key: ['project-comments', project.id],
    enabled: true,
    namespace: `project-comments:${project.id}`,
    schema: ProjectCommentsSchema,
    load: useCallback((s: AbortSignal) => fetchProjectComments(scope, project.id, s), [scope, project.id]),
  });
  const people = usePickerContext(scope, project.id, online);

  // Server answers replace by id; deleted comments disappear because a full answer is authoritative.
  useEffect(() => {
    if (q.data != null) {
      setItems(mergeComments([], q.data.comments));
    }
  }, [q.data]);

  useEffect(() => {
    if (refreshTick > 0) {
      invalidateScoped(['project-comments', project.id], scope);
      q.refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  // Mark read once per opening, online only.
  useEffect(() => {
    if (online && (project.counts?.unreadComments ?? 0) > 0) {
      void markProjectCommentsRead(scope, project.id).then(() => onRead());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void outboxQueue.ensureLoaded().then(() => setQueued(outboxQueue.getForScope(scope)));
    return outboxQueue.subscribe(() => setQueued(outboxQueue.getForScope(scope)));
  }, [scope]);
  const mine = queued.filter((m): m is Extract<OutboxMutation, {kind: 'project.comment'}> => m.kind === 'project.comment' && m.payload.projectId === project.id);

  const candidates = useMemo(() => (people.data?.eligibleMembers ?? []).map(m => ({userId: m.userId, displayName: m.user?.displayName ?? 'Member'})), [people.data]);
  const names = useMemo(() => {
    const map = new Map(candidates.map(c => [c.userId.toLowerCase(), c.displayName]));
    for (const c of items) {
      if (c.author?.displayName != null) {
        map.set(c.authorId.toLowerCase(), c.author.displayName);
      }
    }
    return map;
  }, [candidates, items]);
  const mention = activeMentionQuery(text, cursor);
  const suggestions = mention != null ? filterCandidates(candidates, mention.query) : [];

  const reload = (): void => {
    invalidateScoped(['project-comments', project.id], scope);
    q.refresh();
  };

  const act = async (name: string, op: () => Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>): Promise<boolean> => {
    if (busy != null) {
      return false;
    }
    setBusy(name);
    try {
      const {result, stillCurrent} = await op();
      if (stillCurrent && !result.ok) {
        setNotice(result.problem?.detail ?? 'You may not be allowed to do this.');
      }
      reload();
      return result.ok;
    } finally {
      setBusy(null);
    }
  };

  const send = async (): Promise<void> => {
    const trimmed = text.trim();
    if (trimmed === '' || busy != null) {
      return;
    }
    const {content} = encodeMentions(trimmed, chosen);
    if (!online) {
      await outboxQueue.enqueueProjectComment(scope, {projectId: project.id, content});
      setText('');
      setChosen([]);
      return;
    }
    setBusy('send');
    try {
      const w = await postProjectComment(scope, project.id, {content});
      if (!w.stillCurrent) {
        return;
      }
      if (w.result.ok) {
        const created = w.result.data;
        setItems(prev => mergeComments(prev, [{...created, isUnread: false}]));
        setText('');
        setChosen([]);
      } else if (w.result.isNetworkError) {
        await outboxQueue.enqueueProjectComment(scope, {projectId: project.id, content});
        setText('');
        setChosen([]);
      } else {
        setNotice(w.result.problem.fieldIssues?.[0]?.message ?? w.result.problem.detail ?? 'Message not posted. Try again.');
      }
      reload();
    } finally {
      setBusy(null);
    }
  };

  const top = items.filter(c => c.parentCommentId == null);

  return (
    <View style={styles.flex}>
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
      {q.data == null && q.status === 'loading' && <ScreenState kind="loading" />}
      {q.data == null && q.status !== 'loading' && q.status !== 'ready' && <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={reload} />}
      {q.data != null && top.length === 0 && mine.length === 0 && <ScreenState kind="empty" message="No discussion yet." />}
      {top.map(c => {
        const counts = new Map<string, {n: number; mine: boolean}>();
        for (const r of c.reactions ?? []) {
          const cur = counts.get(r.emoji) ?? {n: 0, mine: false};
          counts.set(r.emoji, {n: cur.n + 1, mine: cur.mine || r.userId === scope.accountId});
        }
        const own = scope.accountId !== '' && c.authorId === scope.accountId;
        const canEditThis = canModerate || (own && canComment);
        const canDeleteThis = canModerate || (own && canComment);
        return (
          <View key={c.id} style={[styles.card, {borderColor: c.isUnread === true ? tokens.brandFill : tokens.hairline, backgroundColor: tokens.surface}]}>
            <View style={styles.row}>
              <Text variant="labelSm" style={styles.flex}>
                {c.author?.displayName ?? 'Member'} · {new Date(c.createdAt).toLocaleString()}
                {c.isEdited === true ? ' · edited' : ''}
              </Text>
              {c.isPinned && <StatusTag label="Pinned" semantic="info" />}
              {c.isUnread === true && <StatusTag label="New" semantic="info" />}
            </View>
            {editing?.id === c.id ? (
              <View style={styles.row}>
                <View style={styles.flex}>
                  <TextField value={editing.text} onChangeText={t => setEditing({id: c.id, text: t})} multiline maxLength={8000} accessibilityLabel="Edit comment" />
                </View>
                <Button label="Save" size="sm" disabled={!online || editing.text.trim() === ''} onPress={() => void act('edit', () => editProjectComment(scope, project.id, c.id, editing.text.trim())).then(ok => ok && setEditing(null))} />
              </View>
            ) : (
              <Text>
                {renderMentions(c.content, names).map((s, i) => (
                  <Text key={i} color={s.kind === 'mention' ? 'brand' : 'primary'}>
                    {s.text}
                  </Text>
                ))}
              </Text>
            )}
            {(c.replies ?? []).length > 0 && <Text variant="bodySm" color="muted">{(c.replies ?? []).length} replies (read threads on the web)</Text>}
            <View style={styles.row}>
              {REACTIONS.map(r => {
                const n = counts.get(r.emoji);
                return (
                  <Pressable
                    key={r.emoji}
                    disabled={!online || busy != null}
                    onPress={() => void act('react', () => reactProjectComment(scope, project.id, c.id, r.emoji))}
                    accessibilityRole="button"
                    accessibilityState={{selected: n?.mine === true}}
                    accessibilityLabel={`${n?.mine === true ? 'Remove' : 'Add'} ${r.name} reaction${n != null ? `, ${n.n} so far` : ''}`}
                    style={[
                      styles.reaction,
                      {
                        borderColor: n?.mine === true ? tokens.brandFill : tokens.borderDefault,
                        backgroundColor: n?.mine === true ? tokens.brandSubtle : 'transparent',
                      },
                    ]}
                  >
                    <Text variant="bodySm">{n != null ? `${r.emoji} ${n.n}` : r.emoji}</Text>
                  </Pressable>
                );
              })}
              {canModerate && <Button label={c.isPinned ? 'Unpin' : 'Pin'} variant="ghost" size="sm" disabled={!online || busy != null} onPress={() => void act('pin', () => pinProjectComment(scope, project.id, c.id))} />}
              {canEditThis && <Button label="Edit" variant="ghost" size="sm" disabled={!online} onPress={() => setEditing({id: c.id, text: c.content})} />}
              {canDeleteThis && <Button label="Delete" variant="ghost" size="sm" disabled={!online} onPress={() => setConfirmDeleteId(c.id)} />}
            </View>
          </View>
        );
      })}
      {mine.map(m => (
        <View key={m.localMutationId} style={[styles.card, {borderColor: tokens.hairline}]}>
          <Text variant="bodySm" color={m.status === 'failed' || m.status === 'conflict' ? 'danger' : 'muted'}>
            {m.status === 'queued' || m.status === 'syncing' ? 'Waiting to send' : m.lastError ?? 'Not sent'}
          </Text>
          <Text>{renderMentions(m.payload.content, names).map(s => s.text).join('')}</Text>
          {(m.status === 'failed' || m.status === 'conflict') && <Button label="Discard" variant="ghost" size="sm" onPress={() => void outboxQueue.remove(m.localMutationId)} />}
        </View>
      ))}
      {canComment && suggestions.length > 0 && (
        <View style={[styles.card, {borderColor: tokens.hairline}]} accessibilityRole="menu">
          {suggestions.map(s => (
            <Pressable key={s.userId} accessibilityRole="menuitem" style={styles.row} onPress={() => {
              const n = insertMention(text, cursor, s);
              setText(n.text);
              setCursor(n.cursor);
              setChosen(p => [...p, s]);
            }}>
              <Text>{s.displayName}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {canComment ? (
        <>
          <TextField
            value={text}
            onChangeText={setText}
            onSelectionChange={e => setCursor(e.nativeEvent.selection.end)}
            placeholder={online ? 'Write to the project. Type @ to mention someone.' : 'Offline: your message will be sent later.'}
            multiline
            numberOfLines={3}
            maxLength={8000}
            accessibilityLabel="Project message"
          />
          <Button label={online ? 'Post' : 'Queue message'} loading={busy === 'send'} disabled={text.trim() === ''} onPress={() => void send()} />
        </>
      ) : (
        <Text variant="bodySm" color="muted">
          You don’t have permission to comment in this project.
        </Text>
      )}
    </ScrollView>

    <ConfirmActionSheet
      visible={confirmDeleteId != null}
      title="Delete comment?"
      summary="This cannot be undone."
      confirmLabel="Delete"
      destructive
      busy={busy === 'del'}
      onClose={() => setConfirmDeleteId(null)}
      onConfirm={() => {
        if (confirmDeleteId == null) {
          return;
        }
        const targetId = confirmDeleteId;
        setConfirmDeleteId(null);
        void act('del', () => deleteProjectComment(scope, project.id, targetId));
      }}
    />

    {notice != null && <Toast message={notice} />}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    padding: spacing.base,
    gap: spacing.xs,
    paddingBottom: spacing.xl * 2,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  card: {borderRadius: radius.md, padding: spacing.md, gap: 4},
  row: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs, minHeight: 44},
  flex: {flex: 1},
  reaction: {minWidth: sizes.control.md, minHeight: sizes.control.md, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs},
});
