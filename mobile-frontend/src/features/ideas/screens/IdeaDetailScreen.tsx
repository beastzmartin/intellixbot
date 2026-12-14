/**
 * One idea: content, review, discussion, files and history. Every control is
 * shown from `idea.capabilities`, which the server computes per person.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {Image, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View, Pressable} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {FlatSection as Section, Notice, TextAction} from '../../../components/Notice';
import {apiPaths} from '../../../config/api';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet, SheetRow} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {secureImageSource} from '../../../infrastructure/downloads/secureAttachment';
import type {IdeasStackParamList} from '../../../navigation/types';
import {Avatar} from '../../account/Avatar';
import {humanize, relativeTime, stamp} from '../../approvals/logic';
import {useScope} from '../../workspaces';
import {
  addIdeaComment,
  archiveIdea,
  cancelIdeaConversion,
  deleteIdea,
  deleteIdeaComment,
  fetchIdeaActivity,
  fetchIdeaAttachments,
  fetchIdeaComments,
  fetchIdeaReviewHistory,
  fetchIdeasMeta,
  fetchIdeaVoters,
  moveIdea,
  restoreIdea,
  retryIdeaConversion,
  toggleIdeaFollow,
  toggleIdeaReaction,
  toggleIdeaVote,
  updateIdeaComment,
} from '../api/ideasApi';
import {useIdeasChanged} from '../bus';
import {IdeaAiEnhanceSheet} from '../components/IdeaAiEnhanceSheet';
import {IdeaEditSheet, ReviewDecisionSheet, ReviewerSheet, ScheduleSheet, useIdeaWrite} from '../components/IdeaSheets';
import {useIdeaDetail} from '../hooks/useIdeas';
import {activityText, CONVERSION_STATE, ideaSpaceLabel, moveTargets, REVIEW_ACTIONS, reviewMeta, stageName, VISIBILITY_LABEL, type ReviewDecision} from '../logic';
import type {IdeaComment, IdeaReply} from '../types';

type Props = NativeStackScreenProps<IdeasStackParamList, 'IdeaDetail'>;

type SheetState =
  | {kind: 'menu' | 'edit' | 'move' | 'schedule' | 'submit' | 'assign' | 'voters' | 'ai'}
  | {kind: 'decide'; decision: ReviewDecision}
  | {kind: 'confirm'; title: string; text: string; label: string; run: () => Promise<void>}
  | {kind: 'comment'; comment: IdeaReply}
  | {kind: 'editComment'; comment: IdeaReply}
  | null;

function EditCommentSheet({initial, busy, onClose, onSave}: {initial: string; busy: boolean; onClose: () => void; onSave: (body: string) => void}): React.JSX.Element {
  const tokens = useTheme();
  const [body, setBody] = useState(initial);
  return (
    <Sheet
      title="Edit"
      onClose={onClose}
      dismissDisabled={busy}
      footer={
        <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
          <Button label="Save" size="lg" loading={busy} disabled={body.trim() === ''} onPress={() => onSave(body.trim())} />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <TextField label="Text" tone="canvas" value={body} onChangeText={setBody} multiline />
      </View>
    </Sheet>
  );
}

export function IdeaDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {ideaId, workspaceId} = route.params;
  const scope = useScope();
  const sameScope = workspaceId === scope.workspaceId;
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const canUseAi = useCapability('ai.ideas', scope) === 'allowed';
  const {canRead, query, comments, idea, isFromCache} = useIdeaDetail(scope, ideaId);
  const enabled = sameScope && canRead && idea != null;

  const [tab, setTab] = useState<'COMMENT' | 'SUGGESTION'>('COMMENT');
  const [sheet, setSheet] = useState<SheetState>(null);
  const [banner, setBanner] = useState<{text: string; tone: 'success' | 'warning' | 'danger'} | null>(null);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<IdeaComment | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [pages, setPages] = useState(1);
  const onOutcome = useCallback((text: string, tone: 'success' | 'warning' | 'danger') => setBanner({text, tone}), []);
  const write = useIdeaWrite(scope, onOutcome);

  const meta = useScopedQuery({scope, key: ['ideas', 'meta'], enabled: canRead, load: useCallback(s => fetchIdeasMeta(scope, s), [scope])});
  const attachments = useScopedQuery({scope, key: ['ideas', 'attachments', ideaId], enabled, load: useCallback(s => fetchIdeaAttachments(scope, ideaId, s), [scope, ideaId])});
  const suggestions = useScopedQuery({scope, key: ['ideas', 'suggestions', ideaId], enabled, load: useCallback(s => fetchIdeaComments(scope, ideaId, s, 'SUGGESTION'), [scope, ideaId])});
  // Older comment pages, appended below the first.
  const older = useScopedQuery({
    scope,
    key: ['ideas', 'older', ideaId, tab, pages],
    enabled: enabled && pages > 1,
    load: useCallback(
      async signal => {
        const all: IdeaComment[] = [];
        let last: Awaited<ReturnType<typeof fetchIdeaComments>> = null;
        for (let p = 2; p <= pages; p++) {
          last = await fetchIdeaComments(scope, ideaId, signal, tab, p);
          if (last == null || !last.ok) {
            return last;
          }
          all.push(...last.data.items);
        }
        return last != null && last.ok ? {...last, data: {...last.data, items: all}} : last;
      },
      [scope, ideaId, tab, pages],
    ),
  });
  const history = useScopedQuery({scope, key: ['ideas', 'review-history', ideaId], enabled, load: useCallback(s => fetchIdeaReviewHistory(scope, ideaId, s), [scope, ideaId])});
  const activity = useScopedQuery({scope, key: ['ideas', 'activity', ideaId], enabled: enabled && showHistory, load: useCallback(s => fetchIdeaActivity(scope, ideaId, s), [scope, ideaId])});
  const voters = useScopedQuery({scope, key: ['ideas', 'voters', ideaId], enabled: enabled && sheet?.kind === 'voters', load: useCallback(s => fetchIdeaVoters(scope, ideaId, s), [scope, ideaId])});

  const refreshAll = useCallback(() => {
    query.refresh();
    comments.refresh();
    suggestions.refresh();
    history.refresh();
    attachments.refresh();
  }, [query, comments, suggestions, history, attachments]);
  useIdeasChanged(refreshAll);

  useEffect(() => {
    if (workspaceId !== scope.workspaceId) {
      navigation.goBack();
    }
  }, [workspaceId, scope.workspaceId, navigation]);

  const frame = (child: React.ReactNode) => <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>{child}</View>;
  if (!sameScope) {
    return frame(<ScreenState kind="denied" message="This idea belongs to another workspace." />);
  }
  if (!canRead) {
    return frame(<ScreenState kind="denied" message="You do not have access to ideas here." />);
  }
  if (idea == null) {
    if (query.status === 'loading') {
      return frame(<SkeletonList rows={6} leading="circle" label="Loading idea details" />);
    }
    return frame(
      <ScreenState
        kind={query.status === 'offline' ? 'offline' : query.status === 'denied' ? 'denied' : 'error'}
        message={query.status === 'denied' ? 'This idea was deleted, or you can no longer see it.' : query.error}
        onRetry={query.refresh}
      />,
    );
  }

  const stale = isFromCache || query.status === 'offline' || query.error != null;
  const can = stale ? undefined : idea.capabilities;
  const review = reviewMeta(idea.reviewStatus);
  const author = idea.author?.displayName ?? 'Member';
  const thread = tab === 'COMMENT' ? comments : suggestions;
  const threadItems = [...(thread.data?.items ?? []), ...(older.data?.items ?? [])];
  const moreComments = (thread.data?.meta.totalPages ?? 1) > pages;
  const canWrite = tab === 'COMMENT' || replyTo != null ? can?.comment === true : can?.suggest === true;
  const linked = idea.linkedTask;
  const targets = moveTargets(idea, meta.data);

  const post = async () => {
    const body = draft.trim();
    if (body === '') {
      return;
    }
    if (await write.run(() => addIdeaComment(scope, idea.id, body, {kind: tab, ...(replyTo != null ? {parentId: replyTo.id} : {})}), '')) {
      setDraft('');
      setReplyTo(null);
    }
  };

  const confirm = (title: string, text: string, label: string, run: () => Promise<void>) => setSheet({kind: 'confirm', title, text, label, run});
  const closeSheet = () => setSheet(null);

  const menu: Array<{label: string; danger?: boolean; show: boolean; onPress: () => void}> = [
    {label: 'Edit', show: can?.edit === true, onPress: () => setSheet({kind: 'edit'})},
    {label: 'Move to another stage', show: can?.move === true && targets.length > 0, onPress: () => setSheet({kind: 'move'})},
    {label: 'Choose reviewer', show: can?.assignReviewer === true, onPress: () => setSheet({kind: 'assign'})},
    {label: 'Enhance with AI', show: canUseAi && !stale, onPress: () => setSheet({kind: 'ai'})},
    {label: 'Schedule conversion', show: can?.schedule === true && (idea.conversionState === 'NONE' || idea.conversionState === 'CANCELLED'), onPress: () => setSheet({kind: 'schedule'})},
    {
      label: 'Cancel scheduled conversion',
      show: can?.schedule === true && ['SCHEDULED', 'WAITING_APPROVAL', 'BLOCKED', 'FAILED'].includes(idea.conversionState),
      onPress: () => confirm('Cancel the scheduled conversion?', 'The idea stays as it is.', 'Cancel conversion', async () => void (await write.run(() => cancelIdeaConversion(scope, idea.id), 'Conversion cancelled.'))),
    },
    {label: 'Retry conversion', show: can?.promote === true && (idea.conversionState === 'FAILED' || idea.conversionState === 'BLOCKED'), onPress: () => void write.run(() => retryIdeaConversion(scope, idea.id), 'Conversion retried.')},
    {
      label: idea.archivedAt != null ? 'Restore' : 'Archive',
      show: can?.archive === true,
      onPress: () =>
        idea.archivedAt != null
          ? void write.run(() => restoreIdea(scope, idea.id), 'Idea restored.')
          : confirm('Archive this idea?', 'It moves to the archived shelf and can be restored.', 'Archive', async () => void (await write.run(() => archiveIdea(scope, idea.id), 'Idea archived.'))),
    },
    {
      label: 'Delete',
      danger: true,
      show: can?.delete === true,
      onPress: () =>
        confirm('Delete this idea?', 'This removes the idea. It cannot be undone from the app.', 'Delete', async () => {
          if (await write.run(() => deleteIdea(scope, idea.id), '')) {
            navigation.goBack();
          }
        }),
    },
  ];

  const renderComment = (c: IdeaReply, root: IdeaComment | null) => (
    <View key={c.id} style={[styles.entry, root == null && styles.reply]}>
      <Avatar name={c.author?.displayName} url={c.author?.avatarUrl} size={root == null ? 22 : 28} />
      <View style={styles.flex}>
        <Text variant="caption" color="muted">
          {c.author?.displayName ?? 'Member'} · {relativeTime(c.createdAt)}
          {c.edited ? ' · edited' : ''}
          {c.suggestionStatus != null && root != null ? ` · ${humanize(c.suggestionStatus)}` : ''}
        </Text>
        <Text variant="bodySm" color={c.removed ? 'muted' : 'primary'}>
          {c.removed ? 'Removed' : c.body}
        </Text>
        {!c.removed && !stale && (
          <View style={styles.commentActions}>
            {c.reactions.map(r => (
              <TextAction
                key={r.emoji}
                label={`${r.emoji} ${r.count}`}
                selected={r.mine}
                disabled={can?.comment !== true}
                accessibilityLabel={`${r.emoji}, ${r.count}${r.mine ? ', yours' : ''}`}
                onPress={() => void write.run(() => toggleIdeaReaction(scope, idea.id, c.id, r.emoji), '')}
              />
            ))}
            {root != null && can?.comment === true && <TextAction label="Reply" onPress={() => setReplyTo(root)} />}
            {(can?.comment === true || c.canDelete || c.canResolve) && <TextAction label="More" accessibilityLabel="Comment actions" onPress={() => setSheet({kind: 'comment', comment: c})} />}
          </View>
        )}
      </View>
    </View>
  );

  return (
    <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={insets.top + 44}>
      <ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={query.refreshing} onRefresh={refreshAll} tintColor={tokens.brandFill} />} contentContainerStyle={styles.content}>
        <View style={[styles.column, {backgroundColor: tokens.surface}]}>
          {stale && <Notice tone="warning" text="Offline. This may be out of date, and changes need a connection." />}
          {banner != null && <Notice tone={banner.tone} text={banner.text} />}

          <View style={styles.header}>
            <View style={styles.headerTop}>
              <View style={styles.headerMetaCol}>
                <View style={styles.tagRow}>
                  {idea.linkedTaskId != null ? (
                    <StatusTag label="Converted" semantic="success" />
                  ) : (
                    review != null && <StatusTag label={review.label} semantic={review.tone} />
                  )}
                  {idea.archivedAt != null && <StatusTag label="Archived" semantic="neutral" />}
                </View>
                <View style={styles.spaceStageRow}>
                  <Icon name="layers" size={14} color={tokens.textMuted} />
                  <Text variant="caption" color="secondary" numberOfLines={1} style={styles.flex}>
                    {[ideaSpaceLabel(idea), stageName(idea, meta.data)].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </View>
              {menu.some(m => m.show) && (
                <IconButton icon="more" label="Idea actions" onPress={() => setSheet({kind: 'menu'})} />
              )}
            </View>
            <Text variant="headingMd" accessibilityRole="header">
              {idea.title}
            </Text>
            <View style={styles.line}>
              <Avatar name={author} url={idea.author?.avatarUrl} size={28} />
              <Text variant="bodySm" style={styles.flex}>
                {author} · {stamp(idea.createdAt)}
              </Text>
            </View>
            <Text variant="bodySm" color="secondary">
              {[
                humanize(idea.category),
                `${humanize(idea.priority)} priority`,
                idea.visibility === 'DEPARTMENTS' ? idea.sharedDepartments.map(d => d.name).join(', ') || 'Departments' : VISIBILITY_LABEL[idea.visibility],
                idea.reviewer?.displayName != null ? `Reviewer: ${idea.reviewer.displayName}` : null,
                idea.assignee?.displayName != null ? `Owner: ${idea.assignee.displayName}` : null,
                idea.project?.name,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {idea.description ? <Text variant="bodyMd">{idea.description}</Text> : null}
            {idea.tags.length > 0 && (
              <Text variant="bodySm" color="brand">
                {idea.tags.map(t => `#${t}`).join('  ')}
              </Text>
            )}
            <View style={styles.commentActions}>
              {can?.vote === true ? (
                <TextAction label={`${idea.voted ? 'Voted' : 'Vote'} · ${idea.voteCount}`} selected={idea.voted} disabled={write.busy} onPress={() => void write.run(() => toggleIdeaVote(scope, idea.id, !idea.voted), '')} />
              ) : null}
              {idea.voteCount > 0 && !stale && <TextAction label="Voters" onPress={() => setSheet({kind: 'voters'})} />}
              {!stale && <TextAction label={idea.following ? 'Following' : 'Follow'} selected={idea.following} disabled={write.busy} onPress={() => void write.run(() => toggleIdeaFollow(scope, idea.id, !idea.following), '')} />}
            </View>
          </View>

          {idea.conversionState !== 'NONE' && idea.linkedTaskId == null && (
            <Notice tone={idea.conversionState === 'FAILED' || idea.conversionState === 'BLOCKED' ? 'danger' : 'info'} text={[CONVERSION_STATE[idea.conversionState], idea.conversionError].filter(Boolean).join(': ')} />
          )}

          {(linked != null || idea.linkedTaskId != null) && (
            <Section title="Linked task">
              {linked?.removed === true ? (
                <Text variant="bodySm" color="secondary">
                  The task created from this idea was removed.
                </Text>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[linked?.taskKey, linked?.title].filter(Boolean).join(' · ') || 'Open converted task'}
                  style={({pressed}) => [
                    styles.linkCard,
                    {
                      backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary,
                      borderColor: tokens.hairline,
                    },
                  ]}
                  onPress={() => {
                    const destTaskId = linked?.id ?? idea.linkedTaskId;
                    if (destTaskId != null) {
                      navigation.navigate('TaskDetail', {taskId: destTaskId, workspaceId: scope.workspaceId});
                    }
                  }}
                >
                  <Icon name="external-link" size={16} color={tokens.brandPrimary} />
                  <View style={styles.flex}>
                    <Text variant="bodyMd" color="brand" numberOfLines={2}>
                      {[linked?.taskKey, linked?.title].filter(Boolean).join(' · ') || 'Open converted task'}
                    </Text>
                    <Text variant="bodySm" color="secondary">
                      {linked != null ? `${linked.completed ? 'Completed' : (linked.statusName ?? 'Open')} · ${linked.progress}%` : 'Tap to open task destination'}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={tokens.textMuted} />
                </Pressable>
              )}
            </Section>
          )}

          {(attachments.data?.length ?? 0) > 0 && (
            <Section title="Attachments">
              {attachments.data?.map(a => {
                const image = a.mimeType?.startsWith('image/') === true;
                const source = preview === a.id ? secureImageSource(`${apiPaths.workspaceIdeaAttachment(scope.workspaceId, idea.id, a.id)}/download`) : null;
                return (
                  <View key={a.id}>
                    <View style={styles.line}>
                      <Text variant="bodySm" style={styles.flex}>
                        {a.originalFileName}
                      </Text>
                      {image ? <TextAction label={preview === a.id ? 'Hide' : 'Preview'} accessibilityLabel={`Preview ${a.originalFileName}`} onPress={() => setPreview(preview === a.id ? null : a.id)} /> : <Text variant="caption" color="muted">Open on web</Text>}
                    </View>
                    {source?.ok === true && <Image source={source.source} style={styles.preview} resizeMode="contain" accessibilityLabel={a.originalFileName} />}
                  </View>
                );
              })}
            </Section>
          )}

          {(history.data?.length ?? 0) > 0 && (
            <Section title="Review history">
              {history.data?.map(h => (
                <View key={h.id}>
                  <Text variant="bodySm">
                    {h.actor?.displayName ?? 'Member'} · {humanize(h.action.replace(/^DECISION_/, ''))}
                  </Text>
                  <Text variant="caption" color="muted">
                    {[stamp(h.createdAt), h.comment].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              ))}
            </Section>
          )}

          <Section title="Discussion">
            <View style={styles.bleed}>
              <Segmented
                options={[
                  {value: 'COMMENT', label: `Comments ${idea.commentCount}`},
                  {value: 'SUGGESTION', label: `Suggestions ${idea.suggestionCount}`},
                ]}
                value={tab}
                onChange={v => {
                  setTab(v);
                  setPages(1);
                  setReplyTo(null);
                }}
              />
            </View>
            {thread.status === 'loading' && <SkeletonList rows={3} leading="circle" label="Loading discussion" />}
            {thread.error != null && <TextAction label="Could not load. Try again" onPress={thread.refresh} />}
            {thread.status === 'ready' && threadItems.length === 0 && (
              <Text variant="bodySm" color="secondary">
                {tab === 'COMMENT' ? 'No comments yet.' : 'No suggestions yet.'}
              </Text>
            )}
            {threadItems.map(c => (
              <View key={c.id}>
                {renderComment(c, c)}
                {c.replies.map(r => renderComment(r, null))}
              </View>
            ))}
            {moreComments && <TextAction label="Show older" onPress={() => setPages(p => p + 1)} />}
            {canWrite && (
              <View style={styles.composer}>
                {replyTo != null && (
                  <View style={styles.line}>
                    <Text variant="bodySm" color="secondary" style={styles.flex}>
                      Replying to {replyTo.author?.displayName ?? 'Member'}
                    </Text>
                    <TextAction label="Stop replying" onPress={() => setReplyTo(null)} />
                  </View>
                )}
                <TextField label={replyTo != null ? 'Reply' : tab === 'COMMENT' ? 'Add a comment' : 'Suggest an improvement'} tone="canvas" value={draft} onChangeText={setDraft} multiline maxLength={4000} />
                <View style={styles.end}>
                  <Button label="Post" variant="secondary" loading={write.busy} disabled={draft.trim() === ''} onPress={() => void post()} />
                </View>
              </View>
            )}
          </Section>

          <Section title="Activity" trailing={<TextAction label={showHistory ? 'Hide' : 'Show'} accessibilityLabel={`${showHistory ? 'Hide' : 'Show'} activity`} onPress={() => setShowHistory(s => !s)} />}>
            {showHistory &&
              activity.data?.map(a => (
                <Text key={a.id} variant="bodySm" color="secondary">
                  {a.actor?.displayName ?? 'Automatic'} · {activityText(a.action)} · {relativeTime(a.createdAt)}
                </Text>
              ))}
          </Section>
        </View>
      </ScrollView>

      {(can?.review === true || can?.submitReview === true || can?.promote === true) && (
        <View style={[styles.bar, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline, paddingBottom: Math.max(insets.bottom, spacing.sm)}]}>
          <View style={styles.barRow}>
            {can.review ? (
              (['APPROVE', 'REQUEST_CHANGES', 'REJECT'] as const).map(d => (
                <Button key={d} label={REVIEW_ACTIONS[d].label} size="lg" variant={d === 'APPROVE' ? 'primary' : 'secondary'} style={styles.barButton} onPress={() => setSheet({kind: 'decide', decision: d})} />
              ))
            ) : (
              <>
                {can.submitReview && <Button label="Submit for review" size="lg" style={styles.barButton} onPress={() => setSheet({kind: 'submit'})} />}
                {can.promote && <Button label="Convert to task" size="lg" variant={can.submitReview ? 'secondary' : 'primary'} style={styles.barButton} onPress={() => navigation.navigate('IdeaConvert', {ideaId: idea.id, workspaceId: scope.workspaceId})} />}
              </>
            )}
          </View>
        </View>
      )}

      {sheet?.kind === 'menu' && (
        <Sheet title="Idea actions" onClose={closeSheet}>
          {menu
            .filter(m => m.show)
            .map(m => (
              <SheetRow
                key={m.label}
                label={m.label}
                danger={m.danger}
                onPress={() => {
                  closeSheet();
                  m.onPress();
                }}
              />
            ))}
        </Sheet>
      )}
      {sheet?.kind === 'move' && (
        <Sheet title="Move to stage" onClose={closeSheet}>
          {targets.map(s => (
            <SheetRow
              key={s.id}
              label={s.name}
              onPress={() => {
                closeSheet();
                void write.run(() => moveIdea(scope, idea.id, s.id), `Moved to ${s.name}.`);
              }}
            />
          ))}
        </Sheet>
      )}
      {sheet?.kind === 'voters' && (
        <Sheet title="Voters" onClose={closeSheet}>
          {voters.data?.map((v, i) => <SheetRow key={v.id ?? i} label={v.displayName ?? 'Member'} onPress={closeSheet} />)}
          {voters.status === 'loading' && <SkeletonList rows={2} leading="none" label="Loading voters" />}
        </Sheet>
      )}
      {sheet?.kind === 'comment' && (
        <Sheet title="Comment" onClose={closeSheet}>
          {can?.comment === true &&
            (meta.data?.reactions ?? []).map(emoji => (
              <SheetRow
                key={emoji}
                label={`React ${emoji}`}
                onPress={() => {
                  closeSheet();
                  void write.run(() => toggleIdeaReaction(scope, idea.id, sheet.comment.id, emoji), '');
                }}
              />
            ))}
          {sheet.comment.canResolve &&
            (['ACCEPTED', 'DECLINED', 'OPEN'] as const)
              .filter(s => s !== (sheet.comment.suggestionStatus ?? 'OPEN'))
              .map(s => (
                <SheetRow
                  key={s}
                  label={s === 'ACCEPTED' ? 'Accept suggestion' : s === 'DECLINED' ? 'Decline suggestion' : 'Reopen suggestion'}
                  onPress={() => {
                    closeSheet();
                    void write.run(() => updateIdeaComment(scope, idea.id, sheet.comment.id, {suggestionStatus: s}), 'Suggestion updated.');
                  }}
                />
              ))}
          {sheet.comment.canEdit && <SheetRow label="Edit" onPress={() => setSheet({kind: 'editComment', comment: sheet.comment})} />}
          {sheet.comment.canDelete && (
            <SheetRow
              label="Delete"
              danger
              onPress={() => confirm('Delete this comment?', 'It is replaced by “Removed”.', 'Delete', async () => void (await write.run(() => deleteIdeaComment(scope, idea.id, sheet.comment.id), 'Comment deleted.')))}
            />
          )}
        </Sheet>
      )}
      {sheet?.kind === 'editComment' && (
        <EditCommentSheet
          initial={sheet.comment.body}
          busy={write.busy}
          onClose={closeSheet}
          onSave={body => void write.run(() => updateIdeaComment(scope, idea.id, sheet.comment.id, {body}), 'Comment updated.').then(ok => ok && closeSheet())}
        />
      )}
      {sheet?.kind === 'confirm' && (
        <Sheet
          title={sheet.title}
          onClose={closeSheet}
          dismissDisabled={write.busy}
          footer={
            <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
              <Button label={sheet.label} size="lg" variant="destructive" loading={write.busy} onPress={() => void sheet.run().then(closeSheet)} />
            </View>
          }
        >
          <View style={styles.sheetBody}>
            <Text variant="bodyMd">{sheet.text}</Text>
          </View>
        </Sheet>
      )}
      {sheet?.kind === 'edit' && <IdeaEditSheet scope={scope} idea={idea} meta={meta.data} onClose={closeSheet} onOutcome={onOutcome} />}
      {sheet?.kind === 'schedule' && <ScheduleSheet scope={scope} idea={idea} onClose={closeSheet} onOutcome={onOutcome} />}
      {(sheet?.kind === 'submit' || sheet?.kind === 'assign') && <ReviewerSheet scope={scope} idea={idea} meta={meta.data} mode={sheet.kind} onClose={closeSheet} onOutcome={onOutcome} />}
      {sheet?.kind === 'decide' && <ReviewDecisionSheet scope={scope} idea={idea} decision={sheet.decision} onClose={closeSheet} onOutcome={onOutcome} />}
      <IdeaAiEnhanceSheet scope={scope} visible={sheet?.kind === 'ai'} idea={idea} onClose={closeSheet} onApplied={refreshAll} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  header: {padding: spacing.base, gap: spacing.sm},
  headerTop: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  headerMetaCol: {flex: 1, gap: spacing.xs},
  tagRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  spaceStageRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  line: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  entry: {flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.xs},
  reply: {paddingLeft: spacing['2xl']},
  commentActions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md},
  composer: {gap: spacing.xs},
  end: {alignItems: 'flex-end'},
  linkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.control.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
  },
  preview: {width: '100%', height: 240, borderRadius: radius.md},
  bleed: {marginHorizontal: -spacing.base},
  bar: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  barRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  barButton: {flexGrow: 1},
  sheetBody: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  sheetFooter: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
});
