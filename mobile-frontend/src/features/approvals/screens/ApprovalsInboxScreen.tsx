/**
 * Enterprise Approval Center (Inbox).
 *
 * Displays server-authoritative pending count, workspace-scoped approval queues
 * (Awaiting decision, Submitted by me, Changes requested, Completed), search,
 * priority & sort controls, realtime Socket.IO updates, and offline cached access
 * plus queued outbox sync indicators.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag, type StatusSemantic} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {offlineSyncEngine} from '../../../infrastructure/offline';
import type {ApprovalsStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {useApprovalInbox, useApprovalOutbox, useApprovalSyncStatus} from '../hooks/useApprovals';
import type {ApprovalInboxItem, ApprovalTab} from '../types';

type Props = NativeStackScreenProps<ApprovalsStackParamList, 'ApprovalsInbox'>;

const TABS: ReadonlyArray<{key: ApprovalTab; label: string}> = [
  {key: 'AWAITING_MY_APPROVAL', label: 'Pending'},
  {key: 'SUBMITTED_BY_ME', label: 'Submitted'},
  {key: 'CHANGES_REQUESTED', label: 'Changes'},
  {key: 'HISTORY', label: 'History'},
];

const PRIORITIES: ReadonlyArray<{key: string; label: string}> = [
  {key: '', label: 'All priorities'},
  {key: 'URGENT', label: 'Urgent'},
  {key: 'HIGH', label: 'High'},
  {key: 'MEDIUM', label: 'Medium'},
  {key: 'LOW', label: 'Low'},
];

function displaySemantic(status: string): StatusSemantic {
  switch (status) {
    case 'APPROVED':
      return 'success';
    case 'REJECTED':
    case 'BLOCKED':
    case 'OVERDUE':
      return 'danger';
    case 'CHANGES_REQUESTED':
    case 'INVALIDATED':
    case 'ESCALATED':
      return 'warning';
    case 'IN_PROGRESS':
    case 'PENDING':
      return 'info';
    default:
      return 'neutral';
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'PENDING':
      return 'Awaiting approval';
    case 'IN_PROGRESS':
      return 'In review';
    case 'CHANGES_REQUESTED':
      return 'Changes requested';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    case 'OVERDUE':
      return 'Overdue';
    case 'ESCALATED':
      return 'Escalated';
    case 'BLOCKED':
      return 'Blocked';
    case 'INVALIDATED':
      return 'Work changed';
    default:
      return status.replace(/_/g, ' ').toLowerCase();
  }
}

export function ApprovalsInboxScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const [tab, setTab] = useState<ApprovalTab>('AWAITING_MY_APPROVAL');
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState('');
  const [sort, setSort] = useState('');

  const {canRead, dashboard, list, cachedItems} = useApprovalInbox(
    scope,
    tab,
    search,
    priority || undefined,
    sort || undefined,
  );
  const outboxItems = useApprovalOutbox(scope);
  const syncStatus = useApprovalSyncStatus();

  const items: ReadonlyArray<ApprovalInboxItem> =
    list.items.length > 0 ? list.items : (cachedItems ?? []);

  const openDetail = useCallback(
    (item: ApprovalInboxItem) => {
      navigation.navigate('ApprovalDetail', {
        approvalId: item.id,
        workspaceId: scope.workspaceId,
      });
    },
    [navigation, scope.workspaceId],
  );

  if (!canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not allow viewing workspace approvals." />
      </View>
    );
  }

  const awaitingCount = dashboard.data?.metrics.awaitingMyApproval;
  const overdueCount = dashboard.data?.metrics.overdueApprovals ?? 0;

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <View style={[styles.headerMeta, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
        <View style={styles.summaryRow}>
          <Text variant="labelMd">
            {awaitingCount != null ? `${awaitingCount} awaiting your decision` : 'Approval center'}
          </Text>
          {overdueCount > 0 && (
            <StatusTag label={`${overdueCount} overdue`} semantic="danger" />
          )}
        </View>

        <View style={styles.tabRow}>
          {TABS.map(t => {
            const active = t.key === tab;
            return (
              <Pressable
                key={t.key}
                accessibilityRole="tab"
                accessibilityState={{selected: active}}
                onPress={() => setTab(t.key)}
                style={[
                  styles.tabButton,
                  active && {borderBottomColor: tokens.brandPrimary, borderBottomWidth: 2},
                ]}
              >
                <Text variant="labelSm" color={active ? 'primary' : 'secondary'}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.filterRow}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search approvals, tasks, people..."
            placeholderTextColor={tokens.textMuted}
            style={[
              styles.searchInput,
              {
                color: tokens.textPrimary,
                backgroundColor: tokens.canvas,
                borderColor: tokens.borderDefault,
              },
            ]}
          />
          <Pressable
            onPress={() => setSort(prev => (prev === '-requestedAt' ? 'dueAt' : '-requestedAt'))}
            style={[styles.sortChip, {borderColor: tokens.borderDefault, backgroundColor: tokens.canvas}]}
          >
            <Text variant="labelSm" color="secondary">
              {sort === 'dueAt' ? 'Sort: SLA' : 'Sort: Recent'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.priorityRow}>
          {PRIORITIES.map(p => {
            const active = p.key === priority;
            return (
              <Pressable
                key={p.key || 'all'}
                onPress={() => setPriority(p.key)}
                style={[
                  styles.chip,
                  {
                    borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                    backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                  },
                ]}
              >
                <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                  {p.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {outboxItems.length > 0 && (
        <View style={[styles.outboxBanner, {backgroundColor: tokens.semanticWarningSurface}]}>
          <Text variant="bodySm" color="warning" style={styles.outboxText}>
            {syncStatus.syncing
              ? 'Synchronizing queued approval decisions...'
              : `${outboxItems.length} decision queued · Awaiting synchronization`}
          </Text>
          <Button
            label="Sync"
            size="sm"
            variant="secondary"
            onPress={() => void offlineSyncEngine.flushScope(scope)}
          />
        </View>
      )}

      {list.status === 'loading' && items.length === 0 ? (
        <ScreenState kind="loading" />
      ) : list.status === 'error' && items.length === 0 ? (
        <ScreenState kind="error" message={list.error} onRetry={list.refresh} />
      ) : list.status === 'offline' && items.length === 0 ? (
        <ScreenState kind="offline" message={list.error} onRetry={list.refresh} />
      ) : items.length === 0 ? (
        <ScreenState
          kind={search.trim() !== '' || priority !== '' ? 'empty-search' : 'empty'}
          message={
            tab === 'AWAITING_MY_APPROVAL'
              ? 'Nothing is waiting for your decision right now.'
              : 'No approval requests match this view.'
          }
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item.id}
          refreshControl={
            <RefreshControl
              refreshing={list.refreshing}
              onRefresh={list.refresh}
              tintColor={tokens.brandPrimary}
            />
          }
          onEndReached={() => list.loadMore()}
          onEndReachedThreshold={0.4}
          renderItem={({item}) => {
            const title = item.title ?? item.task?.title ?? 'Approval request';
            const subtitleParts = [
              item.department?.name ?? item.project?.name ?? item.module ?? 'Workspace',
              statusLabel(item.displayStatus),
            ];
            const queued = outboxItems.find(m => m.kind === 'approval.decision' && m.payload.approvalId === item.id);

            return (
              <Pressable
                onPress={() => openDetail(item)}
                style={({pressed}) => [
                  styles.card,
                  {
                    backgroundColor: tokens.surface,
                    borderBottomColor: tokens.hairline,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
                accessibilityRole="button"
              >
                <View style={styles.cardTop}>
                  <Text variant="labelMd" style={styles.cardTitle} numberOfLines={2}>
                    {title}
                  </Text>
                  <StatusTag label={statusLabel(item.displayStatus)} semantic={displaySemantic(item.displayStatus)} />
                </View>

                <Text variant="bodySm" color="secondary" numberOfLines={1}>
                  {subtitleParts.join(' · ')}
                </Text>

                <View style={styles.cardBottom}>
                  <Text variant="bodySm" color="muted" style={styles.monoMeta}>
                    {item.task?.taskKey != null ? `${item.task.taskKey} · ` : ''}
                    Submitted by {item.requester.displayName ?? 'Team member'}
                    {item.dueAt != null ? ` · Due ${new Date(item.dueAt).toLocaleDateString()}` : ''}
                  </Text>
                  {item.priority != null && (
                    <Text variant="labelSm" color={item.priority === 'URGENT' ? 'danger' : 'secondary'}>
                      {item.priority}
                    </Text>
                  )}
                </View>

                {queued != null && (
                  <Text variant="labelSm" color={queued.status === 'conflict' ? 'danger' : 'warning'}>
                    {queued.status === 'conflict'
                      ? `Conflict: ${queued.lastError ?? 'Already decided'}`
                      : 'Decision queued · Awaiting synchronization'}
                  </Text>
                )}
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  headerMeta: {
    borderBottomWidth: hairlineWidth,
    paddingTop: spacing.sm,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.xs,
  },
  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.base,
    borderBottomWidth: hairlineWidth,
  },
  tabButton: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  filterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
  },
  searchInput: {
    flex: 1,
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 36,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 13,
  },
  sortChip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
    height: 36,
  },
  priorityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
  },
  chip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  outboxBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  outboxText: {flex: 1},
  card: {
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderBottomWidth: hairlineWidth,
    gap: 4,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  cardTitle: {flex: 1},
  cardBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  monoMeta: {
    fontFamily: fontFamilies.monoRegular,
    fontSize: 12,
    flex: 1,
  },
});
