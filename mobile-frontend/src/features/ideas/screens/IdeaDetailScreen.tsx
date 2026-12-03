/**
 * Idea Detail & Editing Screen.
 *
 * Displays full idea metadata, inline editing with draft preservation,
 * voting, following, comments, attachments, review submission/decision,
 * AI Studio trigger, and Idea-to-Task conversion trigger.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {IdeasStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  addIdeaComment,
  archiveIdea,
  decideIdeaReview,
  fetchIdeaAttachments,
  restoreIdea,
  submitIdeaForReview,
  toggleIdeaFollow,
  toggleIdeaVote,
  updateIdea,
} from '../api/ideasApi';
import {IdeaAiEnhanceSheet} from '../components/IdeaAiEnhanceSheet';
import {useIdeaDetail} from '../hooks/useIdeas';

type Props = NativeStackScreenProps<IdeasStackParamList, 'IdeaDetail'>;

export function IdeaDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {ideaId, workspaceId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const canUseAi = useCapability('ai.ideas', scope) === 'allowed';
  const {canRead, query, comments, idea, isFromCache} = useIdeaDetail(scope, ideaId);

  const attachmentsQuery = useScopedQuery({
    scope,
    key: ['ideas', 'attachments', ideaId],
    enabled: canRead && idea != null,
    load: useCallback(signal => fetchIdeaAttachments(scope, ideaId, signal), [scope, ideaId]),
  });

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);

  useEffect(() => {
    if (workspaceId !== scope.workspaceId) {
      navigation.goBack();
    }
  }, [workspaceId, scope.workspaceId, navigation]);

  useEffect(() => {
    if (idea != null && !editing) {
      setEditTitle(idea.title);
      setEditDescription(idea.description ?? '');
    }
  }, [idea, editing]);

  const handleSaveEdit = useCallback(async () => {
    if (idea == null || editTitle.trim() === '' || savingEdit) {
      return;
    }
    setSavingEdit(true);
    try {
      const write = await updateIdea(scope, idea.id, {
        title: editTitle.trim(),
        description: editDescription.trim() || null,
      });
      if (write.stillCurrent && write.result.ok) {
        setEditing(false);
        invalidateScoped(['ideas'], scope);
        query.refresh();
      } else if (write.stillCurrent && !write.result.ok) {
        Alert.alert('Save failed', write.result.problem.detail ?? 'Could not save changes.');
      }
    } finally {
      setSavingEdit(false);
    }
  }, [idea, editTitle, editDescription, savingEdit, scope, query]);

  const handleVote = useCallback(async () => {
    if (idea == null) {
      return;
    }
    const write = await toggleIdeaVote(scope, idea.id, !idea.voted);
    if (write.stillCurrent && write.result.ok) {
      query.refresh();
    }
  }, [scope, idea, query]);

  const handleFollow = useCallback(async () => {
    if (idea == null) {
      return;
    }
    const write = await toggleIdeaFollow(scope, idea.id, !idea.following);
    if (write.stillCurrent && write.result.ok) {
      query.refresh();
    }
  }, [scope, idea, query]);

  const handlePostComment = useCallback(async () => {
    if (idea == null || commentText.trim() === '' || postingComment) {
      return;
    }
    setPostingComment(true);
    try {
      const write = await addIdeaComment(scope, idea.id, commentText.trim());
      if (write.stillCurrent && write.result.ok) {
        setCommentText('');
        comments.refresh();
        query.refresh();
      } else if (write.stillCurrent && !write.result.ok) {
        Alert.alert('Comment failed', write.result.problem.detail ?? 'Could not post comment.');
      }
    } finally {
      setPostingComment(false);
    }
  }, [idea, commentText, postingComment, scope, comments, query]);

  const handleReviewDecision = useCallback(
    (decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT') => {
      if (idea == null) {
        return;
      }
      const comment =
        decision === 'APPROVE'
          ? undefined
          : decision === 'REQUEST_CHANGES'
            ? 'Changes requested via mobile'
            : 'Rejected via mobile';
      void decideIdeaReview(scope, idea.id, {
        decision,
        ...(comment !== undefined ? {comment} : {}),
      }).then(res => {
        if (res.stillCurrent) {
          if (res.result.ok) {
            query.refresh();
          } else {
            Alert.alert('Review failed', res.result.problem.detail ?? 'Could not record review decision.');
          }
        }
      });
    },
    [scope, idea, query],
  );

  if (!canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="You do not have access to this idea." />
      </View>
    );
  }

  if (query.status === 'loading' && idea == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="loading" />
      </View>
    );
  }

  if (idea == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState
          kind={query.status === 'offline' ? 'offline' : 'error'}
          message={query.error}
          onRetry={query.refresh}
        />
      </View>
    );
  }

  const caps = idea.capabilities;

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={query.refreshing}
            onRefresh={query.refresh}
            tintColor={tokens.brandPrimary}
          />
        }
      >
        {isFromCache && (
          <View style={[styles.banner, {backgroundColor: tokens.semanticInfoSurface}]}>
            <Text variant="bodySm">Offline snapshot · Reconnect to edit, comment, or convert.</Text>
          </View>
        )}

        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          {editing ? (
            <>
              <TextInput
                value={editTitle}
                onChangeText={setEditTitle}
                style={[
                  styles.input,
                  {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
                ]}
              />
              <TextInput
                value={editDescription}
                onChangeText={setEditDescription}
                multiline
                style={[
                  styles.input,
                  styles.multiline,
                  {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
                ]}
              />
              <View style={styles.row}>
                <Button label="Save changes" loading={savingEdit} style={styles.flexOne} onPress={() => void handleSaveEdit()} />
                <Button label="Cancel" variant="secondary" onPress={() => setEditing(false)} />
              </View>
            </>
          ) : (
            <>
              <View style={styles.rowBetween}>
                <Text variant="headingMd" style={styles.flexOne}>
                  {idea.title}
                </Text>
                {idea.linkedTaskId != null ? (
                  <StatusTag label="Converted" semantic="success" />
                ) : idea.reviewStatus !== 'NONE' ? (
                  <StatusTag label={idea.reviewStatus.replace(/_/g, ' ')} semantic="warning" />
                ) : null}
              </View>

              <Text variant="bodySm" color="muted" style={styles.mono}>
                {idea.category} · {idea.priority} ·{' '}
                {idea.visibility === 'PRIVATE' ? 'Personal' : idea.visibility === 'WORKSPACE' ? 'Open Floor' : 'Team Room'}
              </Text>
              <Text variant="bodySm" color="secondary">
                By {idea.author?.displayName ?? 'Member'} · Updated{' '}
                {new Date(idea.updatedAt ?? idea.createdAt).toLocaleDateString()}
              </Text>

              {idea.description != null && idea.description !== '' && (
                <Text variant="bodyMd" style={styles.description}>
                  {idea.description}
                </Text>
              )}

              {idea.tags.length > 0 && (
                <View style={styles.tagRow}>
                  {idea.tags.map(tag => (
                    <StatusTag key={tag} label={`#${tag}`} semantic="neutral" />
                  ))}
                </View>
              )}
            </>
          )}
        </View>

        <View style={styles.actionGrid}>
          {caps?.vote && (
            <Button
              label={`${idea.voted ? 'Voted' : 'Vote'} (${idea.voteCount})`}
              size="sm"
              variant={idea.voted ? 'primary' : 'secondary'}
              disabled={isFromCache}
              onPress={() => void handleVote()}
            />
          )}
          <Button
            label={idea.following ? 'Following' : 'Follow'}
            size="sm"
            variant="secondary"
            disabled={isFromCache}
            onPress={() => void handleFollow()}
          />
          {caps?.edit && !editing && (
            <Button label="Edit" size="sm" variant="secondary" disabled={isFromCache} onPress={() => setEditing(true)} />
          )}
          {canUseAi && !isFromCache && (
            <Button label="Enhance with AI" size="sm" variant="secondary" onPress={() => setAiModalOpen(true)} />
          )}
          {caps?.promote && idea.linkedTaskId == null && !isFromCache && (
            <Button
              label="Convert to task"
              size="sm"
              variant="primary"
              onPress={() =>
                navigation.navigate('IdeaConvert', {
                  ideaId: idea.id,
                  workspaceId: scope.workspaceId,
                })
              }
            />
          )}
          {caps?.submitReview && !isFromCache && (
            <Button
              label="Submit for review"
              size="sm"
              variant="secondary"
              onPress={() =>
                void submitIdeaForReview(scope, idea.id).then(r => {
                  if (r.stillCurrent && r.result.ok) {
                    query.refresh();
                  }
                })
              }
            />
          )}
          {caps?.archive && !isFromCache && (
            <Button
              label={idea.archivedAt != null ? 'Restore' : 'Archive'}
              size="sm"
              variant="ghost"
              onPress={() =>
                void (idea.archivedAt != null ? restoreIdea(scope, idea.id) : archiveIdea(scope, idea.id)).then(r => {
                  if (r.stillCurrent && r.result.ok) {
                    invalidateScoped(['ideas'], scope);
                    query.refresh();
                  }
                })
              }
            />
          )}
        </View>

        {caps?.review && idea.reviewStatus === 'PENDING' && !isFromCache && (
          <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
            <Text variant="labelMd">Idea review decision</Text>
            <View style={styles.row}>
              <Button label="Approve" size="sm" style={styles.flexOne} onPress={() => handleReviewDecision('APPROVE')} />
              <Button label="Changes" size="sm" variant="secondary" style={styles.flexOne} onPress={() => handleReviewDecision('REQUEST_CHANGES')} />
              <Button label="Reject" size="sm" variant="destructive" style={styles.flexOne} onPress={() => handleReviewDecision('REJECT')} />
            </View>
          </View>
        )}

        {idea.linkedTask != null && (() => {
          const linked = idea.linkedTask;
          return (
            <Pressable
              onPress={() =>
                navigation.navigate('TaskDetail', {
                  taskId: linked.id,
                  workspaceId: scope.workspaceId,
                })
              }
              style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}
            >
              <Text variant="labelSm" color="brand">
                Linked task: {linked.taskKey ?? linked.id} ›
              </Text>
              <Text variant="bodySm" color="secondary">
                {linked.statusName ?? 'Active'} · {linked.progress}%
              </Text>
            </Pressable>
          );
        })()}

        {attachmentsQuery.data != null && attachmentsQuery.data.length > 0 && (
          <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
            <Text variant="labelSm" color="secondary">
              Attachments ({attachmentsQuery.data.length})
            </Text>
            {attachmentsQuery.data.map(att => (
              <Text key={att.id} variant="bodySm" color="secondary">
                • {att.originalFileName}
              </Text>
            ))}
          </View>
        )}

        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <Text variant="labelSm" color="secondary">
            Comments ({idea.commentCount})
          </Text>
          {(comments.data?.items ?? []).length === 0 ? (
            <Text variant="bodySm" color="muted">
              No comments yet.
            </Text>
          ) : (
            (comments.data?.items ?? []).map(c => (
              <View key={c.id} style={styles.commentItem}>
                <Text variant="labelSm">
                  {c.author?.displayName ?? 'Member'} · {new Date(c.createdAt).toLocaleString()}
                </Text>
                <Text variant="bodySm" color="secondary">
                  {c.body}
                </Text>
              </View>
            ))
          )}

          {caps?.comment && !isFromCache && (
            <View style={styles.commentComposer}>
              <TextInput
                value={commentText}
                onChangeText={setCommentText}
                placeholder="Add a comment..."
                placeholderTextColor={tokens.textMuted}
                style={[
                  styles.commentInput,
                  {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
                ]}
              />
              <Button
                label="Post"
                size="sm"
                loading={postingComment}
                disabled={commentText.trim() === ''}
                onPress={() => void handlePostComment()}
              />
            </View>
          )}
        </View>
      </ScrollView>

      <IdeaAiEnhanceSheet
        scope={scope}
        visible={aiModalOpen}
        idea={idea}
        onClose={() => setAiModalOpen(false)}
        onApplied={() => {
          invalidateScoped(['ideas'], scope);
          query.refresh();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl']},
  banner: {padding: spacing.md, borderRadius: radius.md},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.sm,
  },
  rowBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm},
  row: {flexDirection: 'row', gap: spacing.sm},
  flexOne: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 12},
  description: {marginTop: spacing.xs},
  tagRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  actionGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  input: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
  multiline: {minHeight: 110, textAlignVertical: 'top'},
  commentItem: {gap: 2},
  commentComposer: {flexDirection: 'row', gap: spacing.sm, alignItems: 'center', marginTop: spacing.xs},
  commentInput: {
    flex: 1,
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 36,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 13,
  },
});
