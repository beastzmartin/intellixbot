/**
 * Enterprise Approval Detail Screen.
 *
 * Displays request summary, linked task navigation, native workflow stage
 * timeline, decision comments, attachments, audit trail, conflict/outbox
 * banners, and permission/state-gated action controls.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {Alert, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ApprovalsStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  addApprovalComment,
  cancelApprovalRequest,
  resubmitApprovalRequest,
  retryBlockedApprovers,
  withdrawApprovalRequest,
} from '../api/approvalsApi';
import {ApprovalDecisionSheet} from '../components/ApprovalDecisionSheet';
import {ApprovalHandoverSheet} from '../components/ApprovalHandoverSheet';
import {ApprovalStageTimeline} from '../components/ApprovalStageTimeline';
import {useApprovalDetail} from '../hooks/useApprovals';
import {dismissQueuedDecision} from '../services/approvalOfflineService';
import type {ApprovalDecisionType} from '../types';

type Props = NativeStackScreenProps<ApprovalsStackParamList, 'ApprovalDetail'>;

export function ApprovalDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {approvalId, workspaceId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const {canRead, query, detail, isFromCache, queuedMutation} = useApprovalDetail(scope, approvalId);

  const [decisionModalOpen, setDecisionModalOpen] = useState(false);
  const [initialDecision, setInitialDecision] = useState<ApprovalDecisionType>('APPROVE');
  const [handoverMode, setHandoverMode] = useState<'delegate' | 'escalate' | null>(null);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    if (workspaceId !== scope.workspaceId) {
      navigation.goBack();
    }
  }, [workspaceId, scope.workspaceId, navigation]);

  const openDecisionSheet = useCallback((mode: ApprovalDecisionType) => {
    setInitialDecision(mode);
    setDecisionModalOpen(true);
  }, []);

  const handleAddComment = useCallback(async () => {
    const trimmed = commentText.trim();
    if (trimmed === '' || submittingComment) {
      return;
    }
    setSubmittingComment(true);
    try {
      const write = await addApprovalComment(scope, approvalId, trimmed);
      if (write.stillCurrent && write.result.ok) {
        setCommentText('');
        query.refresh();
      } else if (write.stillCurrent && !write.result.ok) {
        Alert.alert('Could not add comment', write.result.problem.detail ?? 'Please try again.');
      }
    } finally {
      setSubmittingComment(false);
    }
  }, [commentText, submittingComment, scope, approvalId, query]);

  const handleWithdraw = useCallback(() => {
    Alert.alert('Withdraw request?', 'The pending approval will be closed.', [
      {text: 'Keep open', style: 'cancel'},
      {
        text: 'Withdraw',
        style: 'destructive',
        onPress: () => {
          setActionBusy(true);
          void withdrawApprovalRequest(scope, approvalId).then(res => {
            setActionBusy(false);
            if (res.stillCurrent) {
              if (res.result.ok) {
                setBannerMessage('Request withdrawn.');
                query.refresh();
              } else {
                Alert.alert('Failed', res.result.problem.detail ?? 'Could not withdraw request.');
              }
            }
          });
        },
      },
    ]);
  }, [scope, approvalId, query]);

  const handleCancel = useCallback(() => {
    Alert.alert('Cancel approval?', 'Administrative cancellation will close this approval.', [
      {text: 'Keep open', style: 'cancel'},
      {
        text: 'Cancel request',
        style: 'destructive',
        onPress: () => {
          setActionBusy(true);
          void cancelApprovalRequest(scope, approvalId, 'Cancelled from mobile').then(res => {
            setActionBusy(false);
            if (res.stillCurrent) {
              if (res.result.ok) {
                setBannerMessage('Request cancelled.');
                query.refresh();
              } else {
                Alert.alert('Failed', res.result.problem.detail ?? 'Could not cancel request.');
              }
            }
          });
        },
      },
    ]);
  }, [scope, approvalId, query]);

  const handleResubmit = useCallback(async () => {
    setActionBusy(true);
    try {
      const res = await resubmitApprovalRequest(scope, approvalId);
      if (res.stillCurrent) {
        if (res.result.ok) {
          setBannerMessage('Resubmitted for approval.');
          query.refresh();
        } else {
          Alert.alert('Cannot resubmit', res.result.problem.detail ?? 'Resolve blockers before resubmitting.');
        }
      }
    } finally {
      setActionBusy(false);
    }
  }, [scope, approvalId, query]);

  const handleRetryBlocked = useCallback(async () => {
    setActionBusy(true);
    try {
      const res = await retryBlockedApprovers(scope, approvalId);
      if (res.stillCurrent) {
        if (res.result.ok) {
          setBannerMessage('Re-evaluated stage approvers.');
          query.refresh();
        } else {
          Alert.alert('Could not resolve approvers', res.result.problem.detail ?? 'Please check workflow rules.');
        }
      }
    } finally {
      setActionBusy(false);
    }
  }, [scope, approvalId, query]);

  if (!canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="You do not have permission to view this approval." />
      </View>
    );
  }

  if (query.status === 'loading' && detail == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="loading" />
      </View>
    );
  }

  if (detail == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState
          kind={query.status === 'offline' ? 'offline' : query.status === 'denied' ? 'denied' : 'error'}
          message={query.error}
          onRetry={query.refresh}
        />
      </View>
    );
  }

  const levels = detail.levels.length > 0 ? detail.levels : detail.workflowStages;
  const canDecide = detail.actions.approve || detail.actions.reject || detail.actions.requestChanges;

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={query.refreshing}
            onRefresh={query.refresh}
            tintColor={tokens.brandPrimary}
          />
        }
      >
        {isFromCache && (
          <View style={[styles.noticeBanner, {backgroundColor: tokens.semanticInfoSurface}]}>
            <Text variant="bodySm" color="primary">
              Offline snapshot · Reconnect to submit changes or load live status.
            </Text>
          </View>
        )}

        {bannerMessage != null && (
          <View style={[styles.noticeBanner, {backgroundColor: tokens.semanticInfoSurface}]}>
            <Text variant="bodySm" color="primary">
              {bannerMessage}
            </Text>
          </View>
        )}

        {queuedMutation != null && (
          <View
            style={[
              styles.noticeBanner,
              {
                backgroundColor:
                  queuedMutation.status === 'conflict'
                    ? tokens.semanticDangerSurface
                    : tokens.semanticWarningSurface,
              },
            ]}
          >
            <Text
              variant="bodySm"
              color={queuedMutation.status === 'conflict' ? 'danger' : 'warning'}
              style={styles.flexOne}
            >
              {queuedMutation.status === 'conflict'
                ? queuedMutation.lastError ?? 'Conflict detected while syncing your queued decision.'
                : 'Decision queued · Awaiting synchronization'}
            </Text>
            {queuedMutation.status === 'conflict' && (
              <Button
                label="Dismiss"
                size="sm"
                variant="secondary"
                onPress={() => void dismissQueuedDecision(queuedMutation.localMutationId)}
              />
            )}
          </View>
        )}

        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <View style={styles.titleRow}>
            <Text variant="headingMd" style={styles.flexOne}>
              {detail.title ?? detail.task?.title ?? 'Approval request'}
            </Text>
            <StatusTag
              label={detail.displayStatus.replace(/_/g, ' ')}
              semantic={
                detail.status === 'APPROVED'
                  ? 'success'
                  : detail.status === 'REJECTED' || detail.blockedAt != null
                    ? 'danger'
                    : detail.status === 'CHANGES_REQUESTED'
                      ? 'warning'
                      : 'info'
              }
            />
          </View>

          <Text variant="bodySm" color="secondary">
            Rule: {detail.rule?.name ?? 'Standard approval'} · Attempt #{detail.submissionVersion}
          </Text>
          <Text variant="bodySm" color="secondary">
            Requested by {detail.requester.displayName ?? 'Team member'} on{' '}
            {new Date(detail.requestedAt).toLocaleDateString()}
            {detail.dueAt != null ? ` · Due ${new Date(detail.dueAt).toLocaleString()}` : ''}
          </Text>

          {detail.notes != null && detail.notes !== '' && (
            <Text variant="bodyMd" style={styles.notesBlock}>
              {detail.notes}
            </Text>
          )}

          {detail.revisionNotes != null && detail.revisionNotes !== '' && (
            <View style={[styles.callout, {backgroundColor: tokens.semanticWarningSurface}]}>
              <Text variant="labelSm" color="warning">
                Revision guidance
              </Text>
              <Text variant="bodySm">{detail.revisionNotes}</Text>
            </View>
          )}

          {detail.rejectionReason != null && detail.rejectionReason !== '' && (
            <View style={[styles.callout, {backgroundColor: tokens.semanticDangerSurface}]}>
              <Text variant="labelSm" color="danger">
                Rejection reason
              </Text>
              <Text variant="bodySm">{detail.rejectionReason}</Text>
            </View>
          )}

          {detail.task != null && (() => {
            const linkedTask = detail.task;
            return (
              <Pressable
                onPress={() =>
                  navigation.navigate('TaskDetail', {
                    taskId: linkedTask.id,
                    workspaceId: scope.workspaceId,
                  })
                }
                style={[styles.linkedTask, {borderColor: tokens.borderDefault, backgroundColor: tokens.canvas}]}
                accessibilityRole="button"
              >
                <Text variant="labelSm" color="brand">
                  Open linked task{linkedTask.taskKey != null ? ` (${linkedTask.taskKey})` : ''} ›
                </Text>
                <Text variant="bodySm" color="secondary" numberOfLines={1}>
                  {linkedTask.title}
                </Text>
              </Pressable>
            );
          })()}
        </View>

        {canDecide && !isFromCache && (
          <View style={styles.decisionBar}>
            {detail.actions.approve && (
              <Button
                label="Approve"
                variant="primary"
                style={styles.flexOne}
                onPress={() => openDecisionSheet('APPROVE')}
              />
            )}
            {detail.actions.requestChanges && (
              <Button
                label="Changes"
                variant="secondary"
                style={styles.flexOne}
                onPress={() => openDecisionSheet('REQUEST_CHANGES')}
              />
            )}
            {detail.actions.reject && (
              <Button
                label="Reject"
                variant="destructive"
                style={styles.flexOne}
                onPress={() => openDecisionSheet('REJECT')}
              />
            )}
          </View>
        )}

        {(detail.actions.delegate ||
          detail.actions.escalate ||
          detail.actions.resubmit ||
          detail.actions.withdraw ||
          detail.actions.cancel ||
          detail.actions.retryBlocked) && (
          <View style={styles.secondaryActions}>
            {detail.actions.delegate && (
              <Button label="Delegate" size="sm" variant="secondary" onPress={() => setHandoverMode('delegate')} />
            )}
            {detail.actions.escalate && (
              <Button label="Escalate" size="sm" variant="secondary" onPress={() => setHandoverMode('escalate')} />
            )}
            {detail.actions.resubmit && (
              <Button label="Resubmit" size="sm" variant="primary" loading={actionBusy} onPress={() => void handleResubmit()} />
            )}
            {detail.actions.retryBlocked && (
              <Button label="Resolve approvers" size="sm" variant="secondary" loading={actionBusy} onPress={() => void handleRetryBlocked()} />
            )}
            {detail.actions.withdraw && (
              <Button label="Withdraw" size="sm" variant="ghost" loading={actionBusy} onPress={handleWithdraw} />
            )}
            {detail.actions.cancel && (
              <Button label="Cancel" size="sm" variant="destructive" loading={actionBusy} onPress={handleCancel} />
            )}
          </View>
        )}

        <Text variant="labelSm" color="secondary" style={styles.sectionLabel}>
          Workflow stages
        </Text>
        <ApprovalStageTimeline
          levels={levels}
          requesterName={detail.requester.displayName}
          requestedAt={detail.requestedAt}
        />

        {detail.task?.attachments != null && detail.task.attachments.length > 0 && (
          <>
            <Text variant="labelSm" color="secondary" style={styles.sectionLabel}>
              Supporting documents
            </Text>
            <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
              {detail.task.attachments.map(att => (
                <Text key={att.id} variant="bodySm" color="secondary">
                  • {att.originalFileName ?? att.fileName ?? att.id}
                </Text>
              ))}
            </View>
          </>
        )}

        {detail.decisions.length > 0 && (
          <>
            <Text variant="labelSm" color="secondary" style={styles.sectionLabel}>
              Recorded decisions
            </Text>
            <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
              {detail.decisions.map(dec => (
                <View key={dec.id} style={styles.decisionRow}>
                  <Text variant="labelSm">
                    {dec.approver.displayName ?? 'Reviewer'} · {dec.decision.replace(/_/g, ' ')}
                    {dec.isOverride ? ' (Override)' : ''}
                  </Text>
                  <Text variant="bodySm" color="muted">
                    {new Date(dec.decidedAt).toLocaleString()}
                  </Text>
                  {(dec.comment ?? dec.rejectionReason ?? dec.revisionInstructions) != null && (
                    <Text variant="bodySm" color="secondary">
                      {dec.comment ?? dec.rejectionReason ?? dec.revisionInstructions}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          </>
        )}

        <Text variant="labelSm" color="secondary" style={styles.sectionLabel}>
          Discussion
        </Text>
        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          {detail.comments.length === 0 ? (
            <Text variant="bodySm" color="muted">
              No comments yet.
            </Text>
          ) : (
            detail.comments.map(c => (
              <View key={c.id} style={styles.commentRow}>
                <Text variant="labelSm">
                  {c.author.displayName ?? 'Member'} · {new Date(c.createdAt).toLocaleString()}
                </Text>
                <Text variant="bodySm" color="secondary">
                  {c.content}
                </Text>
              </View>
            ))
          )}
          <View style={styles.commentComposer}>
            <TextInput
              value={commentText}
              onChangeText={setCommentText}
              placeholder="Add review comment..."
              placeholderTextColor={tokens.textMuted}
              style={[
                styles.commentInput,
                {
                  color: tokens.textPrimary,
                  borderColor: tokens.borderDefault,
                  backgroundColor: tokens.canvas,
                },
              ]}
            />
            <Button
              label="Post"
              size="sm"
              loading={submittingComment}
              disabled={commentText.trim() === ''}
              onPress={() => void handleAddComment()}
            />
          </View>
        </View>

        {detail.timeline.length > 0 && (
          <>
            <Text variant="labelSm" color="secondary" style={styles.sectionLabel}>
              Approval history
            </Text>
            <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
              {detail.timeline.slice(0, 15).map(entry => (
                <View key={entry.id} style={styles.timelineItem}>
                  <Text variant="bodySm">
                    {entry.actor?.displayName ?? 'System'} {entry.text}
                  </Text>
                  <Text variant="bodySm" color="muted" style={styles.mono}>
                    {new Date(entry.at).toLocaleString()}
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      <ApprovalDecisionSheet
        scope={scope}
        visible={decisionModalOpen}
        details={detail}
        initialDecision={initialDecision}
        onClose={() => setDecisionModalOpen(false)}
        onDecided={(_, message) => {
          setBannerMessage(message);
          query.refresh();
        }}
      />

      {handoverMode != null && (
        <ApprovalHandoverSheet
          scope={scope}
          visible
          mode={handoverMode}
          approvalId={detail.id}
          stageId={detail.actions.stageId}
          onClose={() => setHandoverMode(null)}
          onCompleted={message => {
            setBannerMessage(message);
            query.refresh();
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  scrollContent: {
    padding: spacing.base,
    gap: spacing.md,
    paddingBottom: spacing['2xl'],
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderRadius: radius.md,
    gap: spacing.sm,
  },
  flexOne: {flex: 1},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  notesBlock: {marginTop: spacing.xs},
  callout: {
    padding: spacing.sm,
    borderRadius: radius.sm,
    gap: 2,
  },
  linkedTask: {
    borderWidth: hairlineWidth,
    borderRadius: radius.sm,
    padding: spacing.sm,
    gap: 2,
    marginTop: spacing.xs,
  },
  decisionBar: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  secondaryActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  sectionLabel: {marginTop: spacing.xs},
  decisionRow: {
    borderBottomWidth: hairlineWidth,
    borderBottomColor: 'rgba(128,128,128,0.15)',
    paddingBottom: spacing.xs,
    gap: 2,
  },
  commentRow: {gap: 2},
  commentComposer: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
    marginTop: spacing.xs,
  },
  commentInput: {
    flex: 1,
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 36,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 13,
  },
  timelineItem: {gap: 2},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 11},
});
