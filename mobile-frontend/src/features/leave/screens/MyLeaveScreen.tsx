import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';
import {z} from 'zod';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {formatDayKey, serverDayKey, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, sizes, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {HrmsLeaveScreen} from '../../hrms/screens/HrmsLeaveScreen';
import {useScope} from '../../workspaces';
import {
  LeaveRequestSchema,
  cancelLeave,
  fetchLeaveRequests,
  leaveStatusLabel,
  leaveStatusSemantic,
  leaveTypeLabel,
  type LeaveRequest,
} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Leave'>;

const REALTIME: ReadonlyArray<string> = ['notification.created'];

export function leaveRange(r: Pick<LeaveRequest, 'startDate' | 'endDate'>): string {
  const a = serverDayKey(r.startDate);
  const b = serverDayKey(r.endDate);
  return a === b ? formatDayKey(a) : `${formatDayKey(a)} – ${formatDayKey(b)}`;
}

/** My leave: upcoming approved leave and request history. Balances are not provided by the backend. */
export function MyLeaveScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canView = useCapability('leave.view') === 'allowed';
  const canCreate = useCapability('leave.create') === 'allowed';
  const canHrmsLeave = useCapability('hrms.leave') === 'allowed';
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<LeaveRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const q = useCachedScopedQuery({
    scope,
    key: ['leave', 'mine'],
    enabled: canView && !canHrmsLeave,
    namespace: 'leave.mine',
    schema: z.array(LeaveRequestSchema),
    load: useCallback((signal: AbortSignal) => fetchLeaveRequests(scope, {userId: scope.accountId}, signal), [scope]),
  });

  // A decision on one of my requests arrives as an in-app notification (eventKey leave.decided).
  const {refresh} = q;
  useRealtimeEventSubscription(
    scope,
    REALTIME,
    useCallback(
      event => {
        const n = (event.data as {notification?: {resourceType?: unknown; recipientUserId?: unknown}} | undefined)?.notification;
        if (n?.resourceType === 'LEAVE') {
          refresh();
        }
      },
      [refresh],
    ),
  );

  const todayKey = toDayKey(new Date());
  const upcoming = useMemo(
    () => (q.data ?? []).filter(r => r.status === 'APPROVED' && (serverDayKey(r.endDate) ?? '') >= todayKey),
    [q.data, todayKey],
  );

  const confirmCancel = async (): Promise<void> => {
    const r = cancelTarget;
    if (r == null) {
      return;
    }
    setCancelling(r.id);
    setNotice(null);
    const {result, stillCurrent} = await cancelLeave(scope, r.id);
    if (!stillCurrent) {
      return;
    }
    setCancelling(null);
    setCancelTarget(null);
    if (!result.ok) {
      setNotice(result.isNetworkError ? 'No connection. The request was not cancelled.' : result.problem.detail ?? 'Couldn’t cancel.');
    } else {
      setNotice('Request cancelled.');
    }
    invalidateScoped(['leave'], scope);
    refresh();
  };

  if (canHrmsLeave) {
    return <HrmsLeaveScreen />;
  }

  if (!canView) {
    return <ScreenState kind="denied" message="Leave isn’t available for your role in this workspace." />;
  }

  return (
    <View style={styles.flex}>
      <FlatList
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.listContent}
        data={q.data ?? []}
        keyExtractor={r => r.id}
        refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={tokens.textMuted} />}
        ListHeaderComponent={
          <View>
            <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
            <Panel title="Available balance">
              <Text variant="bodySm" color="muted">
                Leave balances aren’t provided by this workspace’s HR system yet. Your manager sees each request’s days when deciding.
              </Text>
            </Panel>
            {canCreate && (
              <View style={styles.apply}>
                <Button label="Apply for leave" onPress={() => navigation.navigate('LeaveApply')} />
              </View>
            )}
            {notice != null && (
              <Text variant="bodySm" color="secondary" style={styles.notice} accessibilityLiveRegion="polite">
                {notice}
              </Text>
            )}
            {upcoming.length > 0 && (
              <>
                <SectionHeader title="Upcoming approved leave" />
                {upcoming.map(r => (
                  <ListRow key={`u-${r.id}`} title={leaveRange(r)} subtitle={`${leaveTypeLabel(r.leaveType)} · ${r.totalDays} day${r.totalDays === 1 ? '' : 's'}`} />
                ))}
              </>
            )}
            <SectionHeader title="Requests" />
          </View>
        }
        ListEmptyComponent={
          q.data == null ? (
            q.status === 'loading' ? (
              <ScreenState kind="loading" />
            ) : (
              <ScreenState kind={q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />
            )
          ) : (
            <ScreenState kind="empty" message="You haven’t requested leave here yet." />
          )
        }
        renderItem={({item}) => (
          <View>
            <ListRow
              title={leaveRange(item)}
              subtitle={[
                `${leaveTypeLabel(item.leaveType)} · ${item.totalDays} day${item.totalDays === 1 ? '' : 's'}`,
                item.reviewComment != null && item.reviewComment !== '' ? `“${item.reviewComment}”` : null,
              ]
                .filter(Boolean)
                .join('\n')}
              trailing={<StatusTag label={leaveStatusLabel(item.status)} semantic={leaveStatusSemantic(item.status)} />}
            />
            {item.status === 'PENDING' && (
              <View style={[styles.rowAction, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
                <Button
                  label="Cancel request"
                  variant="ghost"
                  size="sm"
                  loading={cancelling === item.id}
                  disabled={cancelling != null || !online}
                  onPress={() => setCancelTarget(item)}
                />
              </View>
            )}
          </View>
        )}
      />

      <ConfirmActionSheet
        visible={cancelTarget != null}
        title="Cancel this request?"
        summary={cancelTarget != null ? `${leaveTypeLabel(cancelTarget.leaveType)}, ${leaveRange(cancelTarget)}` : ''}
        confirmLabel="Cancel request"
        destructive
        busy={cancelling != null}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void confirmCancel()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  listContent: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  apply: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  notice: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  rowAction: {alignItems: 'flex-end', paddingHorizontal: spacing.sm, borderBottomWidth: hairlineWidth},
});
