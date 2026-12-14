/**
 * Full review screen of one request. Everything shown comes from
 * GET /approvals/{id}; the bottom bar offers only the actions the server flags,
 * each behind its own confirmation sheet. Opening the screen decides nothing.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Image, KeyboardAvoidingView, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {FlatSection as Section, Notice, TextAction} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet, SheetRow} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {attachmentImageSource} from '../../../infrastructure/downloads/secureAttachment';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline';
import type {ApprovalsStackParamList} from '../../../navigation/types';
import {Avatar} from '../../account/Avatar';
import {loadPeoplePage} from '../../directory/api';
import {fetchTaskStatuses} from '../../tasks/api/collaboration';
import {useScope} from '../../workspaces';
import {addApprovalComment} from '../api/approvalsApi';
import {approvalsChanged} from '../bus';
import {ApprovalActionSheet} from '../components/ApprovalActionSheet';
import {ApprovalStageTimeline} from '../components/ApprovalStageTimeline';
import {useApprovalDetail} from '../hooks/useApprovals';
import {availableActions, classifyFailure, deadlineText, humanize, proposedChange, requestTitle, stamp, statusMeta, typeLabel, type ActionDef} from '../logic';
import {dismissQueuedDecision, UNSENT_DECISION} from '../services/approvalOfflineService';
import type {ApprovalDetails} from '../types';

type Props = NativeStackScreenProps<ApprovalsStackParamList, 'ApprovalDetail'>;

const DECISION: Record<string, string> = {APPROVE: 'Approved', REJECT: 'Rejected', REQUEST_CHANGES: 'Requested changes', REQUEST_PROOF: 'Asked for proof'};

/** Names for the ids a held change refers to. Unresolved ids are described generically. */
function useChangeLookups(details: ApprovalDetails | null) {
  const scope = useScope();
  const change = details?.pendingChange as {type?: unknown} | null | undefined;
  const type = typeof change?.type === 'string' ? change.type : null;
  const statuses = useScopedQuery({
    scope,
    key: ['approval-change-statuses', details?.projectId ?? null],
    enabled: type === 'STATUS',
    load: useCallback(signal => fetchTaskStatuses(scope, details?.projectId ?? null, signal), [scope, details?.projectId]),
  });
  const people = useScopedQuery({
    scope,
    key: ['approval-change-people'],
    enabled: type === 'ASSIGN',
    load: useCallback(signal => loadPeoplePage(scope, '', 0, signal), [scope]),
  });
  return {
    statusName: (id: string) => (statuses.data as Array<{id: string; name: string}> | null)?.find(s => s.id === id)?.name ?? null,
    personName: (id: string) => people.data?.items.find(p => p.userId === id)?.name ?? null,
  };
}

function Meta({label, value}: {label: string; value: string | null | undefined}): React.JSX.Element | null {
  if (value == null || value === '') {
    return null;
  }
  return (
    <View style={styles.meta}>
      <Text variant="bodySm" color="secondary" style={styles.metaLabel}>
        {label}
      </Text>
      <Text variant="bodySm" style={styles.flex}>
        {value}
      </Text>
    </View>
  );
}

function Attachments({files}: {files: NonNullable<ApprovalDetails['task']>['attachments']}): React.JSX.Element {
  const tokens = useTheme();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View style={styles.stack}>
      {files.map(f => {
        const name = f.originalFileName ?? f.fileName ?? 'Attachment';
        const isImage = f.mimeType?.startsWith('image/') === true;
        const source = open === f.id ? attachmentImageSource(f.id) : null;
        return (
          <View key={f.id} style={styles.stack}>
            <View style={styles.line}>
              <Text variant="bodySm" style={styles.flex} numberOfLines={2}>
                {name}
              </Text>
              {isImage ? (
                <TextAction label={open === f.id ? 'Hide' : 'Preview'} accessibilityLabel={`${open === f.id ? 'Hide' : 'Preview'} ${name}`} onPress={() => setOpen(open === f.id ? null : f.id)} />
              ) : (
                <Text variant="caption" color="muted">
                  Open on web
                </Text>
              )}
            </View>
            {source != null &&
              (source.ok ? (
                <Image source={source.source} style={[styles.preview, {backgroundColor: tokens.surfaceSecondary}]} resizeMode="contain" accessibilityLabel={name} />
              ) : (
                <Text variant="bodySm" color="danger">
                  {source.message}
                </Text>
              ))}
          </View>
        );
      })}
    </View>
  );
}

function Link({url}: {url: string}): React.JSX.Element | null {
  if (!/^https?:\/\//i.test(url)) {
    return null;
  }
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(url)} style={styles.link}>
      <Text variant="bodySm" color="brand">
        {url}
      </Text>
    </Pressable>
  );
}

export function ApprovalDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {approvalId, workspaceId} = route.params;
  const scope = useScope();
  const sameScope = workspaceId === scope.workspaceId;
  const canReadTasks = useCapability('tasks.read', scope);
  const canDecideCap = useCapability('approvals.decide', scope);
  const canDelegateCap = useCapability('approvals.delegate', scope);
  const canReassignCap = useCapability('approvals.reassign', scope);
  const canEscalateCap = useCapability('approvals.escalate', scope);
  const canOverrideCap = useCapability('approvals.override', scope);
  const canCancelCap = useCapability('approvals.cancel', scope);
  const canManageCap = useCapability('approvals.manage', scope);
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {canRead, query, detail, isFromCache} = useApprovalDetail(scope, approvalId, sameScope);
  const lookups = useChangeLookups(sameScope ? detail : null);

  const [action, setAction] = useState<ActionDef | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [banner, setBanner] = useState<{text: string; tone: 'success' | 'warning' | 'danger'} | null>(null);
  const [comment, setComment] = useState('');
  const [posting, setPosting] = useState(false);
  const [pendingOffline, setPendingOffline] = useState<OutboxMutation | null>(null);
  const postingRef = useRef(false);

  useEffect(() => {
    void outboxQueue.ensureLoaded();
    return outboxQueue.subscribe(all => {
      const match =
        all.find(
          m =>
            m.kind === 'approval.decision' &&
            m.accountId === scope.accountId &&
            m.workspaceId === scope.workspaceId &&
            (m.payload as {approvalId?: unknown})?.approvalId === approvalId,
        ) ?? null;
      setPendingOffline(match);
    });
  }, [approvalId, scope.accountId, scope.workspaceId]);

  useEffect(() => {
    if (workspaceId !== scope.workspaceId) {
      navigation.goBack();
    }
  }, [workspaceId, scope.workspaceId, navigation]);

  const postComment = async (): Promise<void> => {
    const text = comment.trim();
    if (text === '' || postingRef.current) {
      return;
    }
    postingRef.current = true;
    setPosting(true);
    try {
      const {result, stillCurrent} = await addApprovalComment(scope, approvalId, text);
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setComment('');
        setBanner(null);
        query.refresh();
      } else {
        const f = classifyFailure(result);
        setBanner({text: f.kind === 'unknown_outcome' ? 'The comment may not have been sent. It is still in the box.' : f.message, tone: 'danger'});
        if (f.refetch) {
          approvalsChanged(scope);
        }
      }
    } finally {
      postingRef.current = false;
      setPosting(false);
    }
  };

  const frame = (child: React.ReactNode) => <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>{child}</View>;
  if (!sameScope) {
    return frame(<ScreenState kind="denied" message="This approval request belongs to another workspace." />);
  }
  if (!canRead) {
    return frame(<ScreenState kind="denied" message="You do not have permission to view approvals here." />);
  }
  if (detail == null) {
    if (query.status === 'loading') {
      return frame(<SkeletonList rows={6} leading="circle" label="Loading approval request" />);
    }
    return frame(
      <>
        {banner != null && <Notice tone={banner.tone} text={banner.text} />}
        <ScreenState
          kind={query.status === 'offline' ? 'offline' : query.status === 'denied' ? 'denied' : 'error'}
          message={query.status === 'denied' ? 'This request no longer exists, or you can no longer see it.' : query.error}
          onRetry={query.refresh}
        />
      </>,
    );
  }

  const status = statusMeta(detail.displayStatus);
  const deadline = deadlineText(detail.dueAt, detail.status);
  const task = detail.task;
  const change = proposedChange(detail, lookups);
  const stale = isFromCache || query.data == null || query.error != null;
  const allowActionKey = (key: ActionDef['key']): boolean => {
    switch (key) {
      case 'approve':
      case 'reject':
      case 'requestChanges':
      case 'requestProof':
        return canDecideCap === 'allowed';
      case 'delegate':
        return canDelegateCap === 'allowed';
      case 'reassign':
        return canReassignCap === 'allowed';
      case 'escalate':
        return canEscalateCap === 'allowed';
      case 'override':
        return canOverrideCap === 'allowed';
      case 'cancel':
        return canCancelCap === 'allowed';
      case 'retryActions':
        return canManageCap === 'allowed';
      case 'retryBlocked':
        return canManageCap === 'allowed' || canReassignCap === 'allowed';
      case 'resubmit':
      case 'withdraw':
        return true;
    }
  };
  const rawActions = stale ? {primary: [], more: []} : availableActions(detail);
  const actions = {
    primary: rawActions.primary.filter(a => allowActionKey(a.key)),
    more: rawActions.more.filter(a => allowActionKey(a.key)),
  };
  const checklistItems = task?.checklists.flatMap(c => c.items) ?? [];
  const requester = detail.requester.displayName ?? 'Member';
  const isOverdue = deadline?.late === true || detail.displayStatus === 'OVERDUE';
  const isEscalated = detail.escalatedAt != null || detail.displayStatus === 'ESCALATED' || detail.levels.some(l => l.escalatedAt != null);
  const isDelegated =
    detail.displayStatus === 'DELEGATED' ||
    detail.levels.some(l => l.approvers.some(a => a.status === 'DELEGATED' || a.source === 'DELEGATION'));
  const pendingDecisionName =
    pendingOffline != null && typeof (pendingOffline.payload as {decision?: unknown})?.decision === 'string'
      ? humanize((pendingOffline.payload as {decision: string}).decision)
      : 'Decision';

  return (
    <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={insets.top + 44}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={query.refreshing} onRefresh={query.refresh} tintColor={tokens.brandPrimary} />}
        contentContainerStyle={[
          styles.content,
          {paddingBottom: actions.primary.length > 0 || actions.more.length > 0 ? spacing['2xl'] + spacing.base : spacing.xl},
        ]}
      >
        <View style={[styles.column, {backgroundColor: tokens.surface}]}>
          {stale && <Notice tone="warning" text="Could not reach the server. This may be out of date, and decisions need a connection." />}
          {pendingOffline != null && (
            <Notice
              tone="warning"
              text={`Unsent offline decision (${pendingDecisionName}) was NOT confirmed by the server. ${UNSENT_DECISION}`}
            >
              <Button label="Dismiss" size="sm" variant="secondary" onPress={() => void dismissQueuedDecision(pendingOffline.localMutationId)} />
            </Notice>
          )}
          {banner != null && <Notice tone={banner.tone} text={banner.text} />}

          <View style={styles.header}>
            <View style={styles.headerBadges}>
              <StatusTag label={status.label} semantic={status.tone} />
              {detail.totalStages > 1 && (detail.status === 'PENDING' || detail.status === 'IN_REVIEW') && (
                <StatusTag label={`Level ${detail.currentStage} of ${detail.totalStages}`} semantic="info" />
              )}
              {isOverdue && (
                <View style={[styles.stateChip, {backgroundColor: tokens.semanticDangerSurface}]}>
                  <Icon name="alert" size={12} color={tokens.semanticDanger} />
                  <Text variant="caption" color="danger">
                    {deadline?.text ?? 'Overdue'}
                  </Text>
                </View>
              )}
              {isEscalated && detail.displayStatus !== 'ESCALATED' && (
                <View style={[styles.stateChip, {backgroundColor: tokens.semanticWarningSurface}]}>
                  <Icon name="chevron-up" size={12} color={tokens.semanticWarning} />
                  <Text variant="caption" color="warning">
                    Escalated
                  </Text>
                </View>
              )}
              {isDelegated && detail.displayStatus !== 'DELEGATED' && (
                <View style={[styles.stateChip, {backgroundColor: tokens.semanticInfoSurface}]}>
                  <Icon name="users" size={12} color={tokens.brandPrimary} />
                  <Text variant="caption" color="brand">
                    Delegated
                  </Text>
                </View>
              )}
            </View>
            <Text variant="headingMd" accessibilityRole="header">
              {requestTitle(detail)}
            </Text>
            <Text variant="bodySm" color="secondary" selectable>
              {[task?.taskKey ?? `Request ${detail.id.slice(0, 8)}`, typeLabel(detail), detail.submissionVersion > 1 ? `Attempt ${detail.submissionVersion}` : null].filter(Boolean).join(' · ')}
            </Text>
            <View style={styles.line}>
              <Avatar name={requester} url={detail.requester.avatarUrl} size={28} />
              <Text variant="bodySm" style={styles.flex}>
                {requester} submitted {stamp(detail.requestedAt)}
              </Text>
            </View>
            {deadline != null && (
              <Text variant="bodySm" color={deadline.late ? 'danger' : 'secondary'}>
                {deadline.text} ({stamp(detail.dueAt)})
              </Text>
            )}
            {detail.resolvedAt != null && (
              <Text variant="bodySm" color="secondary">
                Resolved {stamp(detail.resolvedAt)}
              </Text>
            )}
          </View>

          {detail.status === 'CHANGES_REQUESTED' && detail.revisionNotes ? <Notice tone="warning" text={`${status.label}: ${detail.revisionNotes}`} /> : null}
          {detail.status === 'REJECTED' && detail.rejectionReason ? <Notice tone="danger" text={`Rejected: ${detail.rejectionReason}`} /> : null}
          {detail.blockedReason ? <Notice tone="danger" text={detail.blockedReason} /> : null}
          {detail.cancelledReason ? <Notice tone="info" text={detail.cancelledReason} /> : null}

          {change != null && (
            <Section title="Proposed change">
              {change.note != null && <Text variant="bodySm">{change.note}</Text>}
              {change.rows.map(r => (
                <View key={r.label} style={styles.stack}>
                  <Text variant="bodySm" color="secondary">
                    {r.label}
                  </Text>
                  <Meta label="Before" value={r.before ?? 'Not recorded on this request'} />
                  <Meta label="After" value={r.after} />
                </View>
              ))}
            </Section>
          )}

          {(detail.notes || task?.description) && (
            <Section title="Description">
              {detail.notes ? <Text variant="bodyMd">{detail.notes}</Text> : null}
              {task?.description && task.description !== detail.notes ? <Text variant="bodyMd" color={detail.notes ? 'secondary' : 'primary'}>{task.description}</Text> : null}
            </Section>
          )}

          <Section title="Details">
            <Meta label="Policy" value={detail.rule != null ? `${detail.rule.name}${detail.rule.version ? `, version ${detail.rule.version}` : ''}` : null} />
            <Meta label="Priority" value={detail.priority != null ? humanize(detail.priority) : null} />
            <Meta label="Project" value={task?.project?.name} />
            <Meta label="Department" value={task?.department?.name} />
            <Meta label="Created by" value={task?.creator?.displayName} />
            <Meta label="Assigned to" value={task?.assignments.map(a => a.user?.displayName ?? 'Member').join(', ')} />
            <Meta label="Task due" value={stamp(task?.dueDate)} />
            {task?.customValues.map(v => (
              <Meta key={v.id} label={v.customField.name} value={typeof v.value === 'string' || typeof v.value === 'number' || typeof v.value === 'boolean' ? String(v.value) : null} />
            ))}
          </Section>

          {task != null && (
            <Section title="Linked task">
              {canReadTasks === 'allowed' ? (
                <Pressable
                  onPress={() => navigation.navigate('TaskDetail', {taskId: task.id, workspaceId: scope.workspaceId})}
                  accessibilityRole="button"
                  accessibilityLabel={`Open task ${task.title}`}
                  style={styles.link}
                >
                  <Text variant="bodyMd" color="brand">
                    {task.taskKey ? `${task.taskKey} · ` : ''}
                    {task.title}
                  </Text>
                  {task.status?.name != null && (
                    <Text variant="bodySm" color="secondary">
                      Task status: {task.status.name}
                    </Text>
                  )}
                </Pressable>
              ) : (
                <View style={styles.link}>
                  <Text variant="bodyMd" color="secondary">
                    {task.taskKey ? `${task.taskKey} · ` : ''}
                    {task.title}
                  </Text>
                  <Text variant="caption" color="muted">
                    {canReadTasks === 'unresolved'
                      ? 'Verifying task access…'
                      : 'Linked task details are hidden by your workspace permissions.'}
                  </Text>
                </View>
              )}
            </Section>
          )}

          {checklistItems.length > 0 && (
            <Section title={`Checklist ${checklistItems.filter(i => i.isCompleted).length}/${checklistItems.length}`}>
              {checklistItems.map(i => (
                <View key={i.id} style={styles.checkItem}>
                  <Icon
                    name={i.isCompleted ? 'check-circle' : 'clock'}
                    size={15}
                    color={i.isCompleted ? tokens.semanticSuccess : tokens.textMuted}
                  />
                  <Text variant="bodySm" color={i.isCompleted ? 'primary' : 'secondary'} style={styles.flex}>
                    {i.title}
                    {i.isCompleted ? '' : ' (open)'}
                  </Text>
                </View>
              ))}
            </Section>
          )}

          {(detail.submissions.length > 0 || (task?.proofSubmissions.length ?? 0) > 0) && (
            <Section title="Submitted work">
              {detail.submissions.map(s => (
                <View key={s.id} style={styles.stack}>
                  <Text variant="bodySm" color="secondary">
                    Attempt {s.version} · {s.submittedBy?.displayName ?? 'Member'} · {stamp(s.submittedAt ?? s.createdAt)}
                  </Text>
                  {s.notes ? <Text variant="bodySm">{s.notes}</Text> : null}
                  {s.changed.length > 0 && <Text variant="bodySm">Changed since the previous attempt: {s.changed.map(humanize).join(', ')}</Text>}
                </View>
              ))}
              {task?.proofSubmissions.map(p => (
                <View key={p.id} style={styles.stack}>
                  <Text variant="bodySm" color="secondary">
                    Completion proof {p.version} · {p.submittedBy?.displayName ?? 'Member'}
                  </Text>
                  {p.notes ? <Text variant="bodySm">{p.notes}</Text> : null}
                  {p.externalUrl ? <Link url={p.externalUrl} /> : null}
                </View>
              ))}
            </Section>
          )}

          {(task?.attachments.length ?? 0) > 0 && (
            <Section title="Attachments">
              <Attachments files={task?.attachments ?? []} />
            </Section>
          )}

          {detail.levels.length > 0 && (
            <Section title="Review levels">
              <ApprovalStageTimeline levels={detail.levels} requestStatus={detail.status} />
            </Section>
          )}

          {detail.decisions.length > 0 && (
            <Section title="Server-confirmed decisions">
              {detail.decisions.map(d => (
                <View key={d.id} style={styles.entry}>
                  <Avatar name={d.approver.displayName} url={d.approver.avatarUrl} size={28} />
                  <View style={styles.flex}>
                    <Text variant="bodySm">
                      {d.approver.displayName ?? 'Reviewer'} · {DECISION[d.decision] ?? humanize(d.decision)}
                      {d.isOverride ? ' (override)' : ''}
                    </Text>
                    <Text variant="caption" color="muted">
                      Attempt {d.submissionVersion} · {stamp(d.decidedAt)}
                    </Text>
                    {d.comment ? <Text variant="bodySm" color="secondary">{d.comment}</Text> : null}
                  </View>
                </View>
              ))}
            </Section>
          )}

          <Section title="Comments">
            {detail.comments.length === 0 && (
              <Text variant="bodySm" color="secondary">
                No comments yet.
              </Text>
            )}
            {detail.comments.map(c => (
              <View key={c.id} style={styles.entry}>
                <Avatar name={c.author.displayName} url={c.author.avatarUrl} size={28} />
                <View style={styles.flex}>
                  <Text variant="caption" color="muted">
                    {c.author.displayName ?? 'Member'} · {stamp(c.createdAt)}
                  </Text>
                  <Text variant="bodySm">{c.content}</Text>
                </View>
              </View>
            ))}
            {detail.actions.comment && !stale && (
              <View style={styles.stack}>
                <TextField label="Add a comment" tone="canvas" value={comment} onChangeText={setComment} multiline maxLength={4000} />
                <View style={styles.end}>
                  <Button label="Post comment" size="md" variant="secondary" loading={posting} disabled={comment.trim() === ''} onPress={() => void postComment()} />
                </View>
              </View>
            )}
          </Section>

          {detail.timeline.length > 0 && (
            <View style={styles.disclosureWrap}>
              <MoreOptionsToggle
                label="More details & audit history"
                summary={`${detail.timeline.length} timeline event${detail.timeline.length === 1 ? '' : 's'}`}
                expanded={detailsExpanded}
                onToggle={() => setDetailsExpanded(v => !v)}
              >
                <Section title="History">
                  {detail.timeline.map(t => (
                    <View key={t.id}>
                      <Text variant="bodySm">
                        {t.actor?.displayName != null && /^[a-z]/.test(t.text) ? `${t.actor.displayName} ${t.text}` : t.text}
                      </Text>
                      <Text variant="caption" color="muted">
                        {[stamp(t.at), t.notes].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  ))}
                </Section>
              </MoreOptionsToggle>
            </View>
          )}
        </View>
      </ScrollView>

      {(actions.primary.length > 0 || actions.more.length > 0) && (
        <View style={[styles.bar, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline}]}>
          <View style={styles.barRow}>
            {actions.primary.map(a => (
              <Button
                key={a.key}
                label={a.key === 'requestChanges' ? 'Changes' : a.label}
                accessibilityLabel={a.label}
                size="lg"
                variant={a.key === 'approve' || a.key === 'resubmit' ? 'primary' : 'secondary'}
                style={styles.barButton}
                onPress={() => {
                  setBanner(null);
                  setAction(a);
                }}
              />
            ))}
            {actions.more.length > 0 && <Button label="More" size="lg" variant="ghost" accessibilityLabel="More actions" onPress={() => setMoreOpen(true)} />}
          </View>
        </View>
      )}

      {moreOpen && (
        <Sheet title="More actions" onClose={() => setMoreOpen(false)}>
          {actions.more.map(a => (
            <SheetRow
              key={a.key}
              label={a.label}
              danger={a.danger}
              onPress={() => {
                setMoreOpen(false);
                setBanner(null);
                setAction(a);
              }}
            />
          ))}
        </Sheet>
      )}

      {action != null && (
        <ApprovalActionSheet scope={scope} details={detail} action={action} onClose={() => setAction(null)} onResult={(text, tone) => setBanner({text, tone})} />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {paddingBottom: spacing.xl},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  header: {padding: spacing.base, gap: spacing.xs},
  headerBadges: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs},
  stateChip: {flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.xs, paddingVertical: 2, borderRadius: radius.sm},
  line: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  stack: {gap: spacing.xs},
  meta: {flexDirection: 'row', gap: spacing.md},
  metaLabel: {width: 96},
  checkItem: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  disclosureWrap: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  entry: {flexDirection: 'row', gap: spacing.sm},
  link: {minHeight: sizes.control.md, justifyContent: 'center'},
  end: {alignItems: 'flex-end'},
  preview: {width: '100%', height: 240, borderRadius: radius.md},
  bar: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  barRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  barButton: {flexGrow: 1},
});
