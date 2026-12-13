import React, {useCallback, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import {useScope} from '../../workspaces';
import {decideLeave, fetchLeaveRequests, isAlreadyDecided, leaveTypeLabel, type LeaveRequest} from '../api';

import {leaveRange} from './MyLeaveScreen';

const REALTIME: ReadonlyArray<string> = ['notification.created'];

/**
 * Pending leave requests this manager may decide (server-scoped). Decisions
 * use the HR leave endpoints — leave is not routed through the Approval Engine
 * on the backend. A request someone else decided first ("already APPROVED")
 * is treated like the engine's STAGE_ALREADY_DECIDED: the list is reloaded
 * and the person is told, nothing is retried.
 */
export function LeaveApprovalsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canApprove = useCapability('leave.approve') === 'allowed';
  const canReject = useCapability('leave.reject') === 'allowed';

  const q = useScopedQuery({
    scope,
    key: ['leave', 'pending'],
    enabled: canApprove || canReject,
    load: useCallback((signal: AbortSignal) => fetchLeaveRequests(scope, {status: 'PENDING'}, signal), [scope]),
  });
  const {refresh} = q;
  useRealtimeEventSubscription(
    scope,
    REALTIME,
    useCallback(
      event => {
        const n = (event.data as {notification?: {resourceType?: unknown}} | undefined)?.notification;
        if (n?.resourceType === 'LEAVE') {
          refresh();
        }
      },
      [refresh],
    ),
  );

  if (!canApprove && !canReject) {
    return <ScreenState kind="denied" message="You can’t decide leave requests in this workspace." />;
  }

  const rows = q.data ?? [];

  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.listContent}
      data={rows}
      keyExtractor={r => r.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={tokens.textMuted} />}
      ListHeaderComponent={
        !online ? (
          <Text variant="bodySm" color="warning" style={styles.offline}>
            Offline. Decisions need a connection.
          </Text>
        ) : null
      }
      ListEmptyComponent={
        q.data == null ? (
          q.status === 'loading' ? (
            <ScreenState kind="loading" />
          ) : (
            <ScreenState kind={q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />
          )
        ) : (
          <ScreenState kind="empty" message="No pending leave requests." />
        )
      }
      renderItem={({item}) => (
        <DecisionCard
          request={item}
          canApprove={canApprove}
          canReject={canReject}
          online={online}
          onDecided={() => {
            invalidateScoped(['leave'], scope);
            refresh();
          }}
        />
      )}
    />
  );
}

function DecisionCard({
  request,
  canApprove,
  canReject,
  online,
  onDecided,
}: {
  request: LeaveRequest;
  canApprove: boolean;
  canReject: boolean;
  online: boolean;
  onDecided: () => void;
}): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [rejectConfirmOpen, setRejectConfirmOpen] = useState(false);
  const [message, setMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null);

  const decide = async (decision: 'APPROVE' | 'REJECT', reasonOverride?: string): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(decision);
    setMessage(null);
    const note = reasonOverride !== undefined ? reasonOverride : comment;
    const {result, stillCurrent} = await decideLeave(scope, request.id, decision, note);
    if (!stillCurrent) {
      return;
    }
    setBusy(null);
    if (result.ok) {
      onDecided();
      return;
    }
    if (result.isNetworkError) {
      setMessage({kind: 'error', text: 'No connection. The decision was not confirmed; the list has been reloaded.'});
      onDecided();
      return;
    }
    if (result.status === 400 && isAlreadyDecided(result.problem.detail)) {
      setMessage({kind: 'info', text: `${result.problem.detail ?? 'Already decided.'} The list has been reloaded.`});
      onDecided();
      return;
    }
    setMessage({kind: 'error', text: result.problem.detail ?? 'The decision was not saved.'});
  };

  const who = request.user?.displayName ?? request.employee?.fullName ?? 'Team member';
  return (
    <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
      <Text variant="labelMd">{who}</Text>
      <Text variant="bodySm" color="secondary">
        {leaveTypeLabel(request.leaveType)} · {leaveRange(request)} · {request.totalDays} day{request.totalDays === 1 ? '' : 's'}
      </Text>
      {request.employee?.department?.name != null && (
        <Text variant="caption" color="muted">
          {request.employee.department.name}
        </Text>
      )}
      {request.reason != null && request.reason !== '' && (
        <Text variant="bodySm" color="primary">
          “{request.reason}”
        </Text>
      )}
      <TextField
        value={comment}
        onChangeText={t => setComment(t.slice(0, 1000))}
        placeholder="Comment (optional)"
        accessibilityLabel={`Comment for ${who}'s request`}
      />
      <View style={styles.actions}>
        {canReject && (
          <Button
            label="Reject"
            variant="destructive"
            size="sm"
            loading={busy === 'REJECT'}
            disabled={busy != null || !online}
            accessibilityLabel={`Reject leave request from ${who}`}
            onPress={() => setRejectConfirmOpen(true)}
          />
        )}
        {canApprove && (
          <Button
            label="Approve"
            size="sm"
            loading={busy === 'APPROVE'}
            disabled={busy != null || !online}
            accessibilityLabel={`Approve leave request from ${who}`}
            onPress={() => void decide('APPROVE')}
          />
        )}
      </View>
      {message != null && (
        <Text variant="bodySm" color={message.kind === 'error' ? 'danger' : 'secondary'} accessibilityLiveRegion="polite">
          {message.text}
        </Text>
      )}

      <ConfirmActionSheet
        visible={rejectConfirmOpen}
        title={`Reject ${who}'s leave?`}
        summary={`${leaveTypeLabel(request.leaveType)} · ${leaveRange(request)}`}
        confirmLabel="Reject request"
        destructive
        busy={busy === 'REJECT'}
        reasonLabel="Reason for rejection"
        reasonRequired={false}
        onClose={() => setRejectConfirmOpen(false)}
        onConfirm={async reasonText => {
          await decide('REJECT', reasonText ?? comment);
          setRejectConfirmOpen(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  offline: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  card: {marginHorizontal: spacing.base, marginTop: spacing.md, padding: spacing.base, borderRadius: radius.lg, gap: spacing.sm},
  actions: {flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm},
});
