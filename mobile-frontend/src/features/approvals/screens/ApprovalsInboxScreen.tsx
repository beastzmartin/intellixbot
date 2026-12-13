/**
 * Decision inbox. Views, counts, search, filters, sorting and paging all come
 * from GET /workspaces/{id}/approvals and /approval-dashboard, so the list holds
 * only what this person may see in the active workspace. Idea reviews live in
 * Ideas (the server excludes them here).
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Notice, TextAction} from '../../../components/Notice';
import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, sizes, spacing, useTheme} from '../../../design/theme';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline';
import type {ApprovalsStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {ApprovalRow} from '../components/ApprovalRow';
import {InboxFilterSheet} from '../components/InboxFilterSheet';
import {useApprovalInbox} from '../hooks/useApprovals';
import {activeFilterCount, MAIN_VIEWS, moreViews, NO_FILTERS, type InboxFilters} from '../logic';
import {dismissQueuedDecision, UNSENT_DECISION} from '../services/approvalOfflineService';
import type {ApprovalInboxItem} from '../types';

type Props = NativeStackScreenProps<ApprovalsStackParamList, 'ApprovalsInbox'>;

function useUnsentDecisions(accountId: string, workspaceId: string): ReadonlyArray<OutboxMutation> {
  const [items, setItems] = useState<ReadonlyArray<OutboxMutation>>([]);
  useEffect(() => {
    void outboxQueue.ensureLoaded();
    return outboxQueue.subscribe(all =>
      setItems(all.filter(m => m.kind === 'approval.decision' && m.accountId === accountId && m.workspaceId === workspaceId)),
    );
  }, [accountId, workspaceId]);
  return items;
}

export function ApprovalsInboxScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const leaveApproveCap = useCapability('hrms.leaveApprove');
  const workforceApproveCap = useCapability('hrms.workforceApprove');
  const canHrmsApprovals = leaveApproveCap === 'allowed' || workforceApproveCap === 'allowed';
  const [view, setView] = useState('AWAITING_MY_APPROVAL');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<InboxFilters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [menuItem, setMenuItem] = useState<ApprovalInboxItem | null>(null);
  const {canRead, dashboard, list, cached} = useApprovalInbox(scope, view, search, filters);
  const unsent = useUnsentDecisions(scope.accountId, scope.workspaceId);
  const unsentByApprovalId = useMemo(() => {
    const map = new Map<string, OutboxMutation>();
    for (const m of unsent) {
      const id = (m.payload as {approvalId?: unknown})?.approvalId;
      if (typeof id === 'string') {
        map.set(id, m);
      }
    }
    return map;
  }, [unsent]);

  useEffect(() => {
    const t = setTimeout(() => setSearch(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const open = useCallback(
    (item: ApprovalInboxItem) => navigation.navigate('ApprovalDetail', {approvalId: item.id, workspaceId: scope.workspaceId}),
    [navigation, scope.workspaceId],
  );

  const menuItems = useMemo<ActionMenuItem[]>(() => {
    if (menuItem == null) {
      return [];
    }
    const items: ActionMenuItem[] = [
      {
        key: 'review',
        icon: 'shield',
        label: menuItem.canDecide ? 'Review & decide' : 'Open request',
        onPress: () => open(menuItem),
      },
    ];
    if (menuItem.task != null) {
      const taskId = menuItem.task.id;
      items.push({
        key: 'open-task',
        icon: 'external-link',
        label: 'Open linked task',
        onPress: () => navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId}),
      });
    }
    const pending = unsentByApprovalId.get(menuItem.id);
    if (pending != null) {
      items.push({
        key: 'dismiss-offline',
        icon: 'trash',
        label: 'Dismiss unsent offline note',
        onPress: () => void dismissQueuedDecision(pending.localMutationId),
      });
    }
    return items;
  }, [menuItem, navigation, open, scope.workspaceId, unsentByApprovalId]);

  if (!canRead) {
    return (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not allow viewing approvals in this workspace." />
      </View>
    );
  }

  const items = list.items.length > 0 ? list.items : (cached ?? []);
  const metrics = dashboard.data?.metrics;
  const extra = moreViews(dashboard.data?.permissions);
  const extraView = extra.find(v => v.key === view);
  const count = activeFilterCount(filters);
  const narrowed = count > 0 || search.trim() !== '';
  const segments = MAIN_VIEWS.map(v => ({
    value: v.key,
    label: v.key === 'AWAITING_MY_APPROVAL' && metrics != null && metrics.awaitingMyApproval > 0 ? `${v.label} ${metrics.awaitingMyApproval}` : v.label,
  }));
  const viewDescriptor =
    extraView != null
      ? extraView.label
      : view === 'AWAITING_MY_APPROVAL'
        ? 'Waiting on your decision'
        : view === 'SUBMITTED_BY_ME'
          ? 'Submitted by you'
          : 'Past & resolved';

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={styles.column}>
        <View style={[styles.header, {backgroundColor: tokens.canvas, borderBottomColor: tokens.hairline}]}>
          <Segmented options={segments} value={view} onChange={setView} />
          <View style={styles.searchRow}>
            <SearchField
              value={text}
              onChangeText={setText}
              placeholder="Search title, task ID or person"
              accessibilityLabel="Search approvals"
              style={styles.flex}
            />
            <IconButton icon="filter" label={count > 0 ? `Filter and sort, ${count} active` : 'Filter and sort'} active={count > 0 || filters.sort !== ''} onPress={() => setFiltersOpen(true)} />
          </View>
          <View style={styles.summary}>
            <Text variant="bodySm" color="secondary" style={styles.flex}>
              {[
                viewDescriptor,
                list.total != null ? `${list.total} ${list.total === 1 ? 'request' : 'requests'}` : null,
                view === 'AWAITING_MY_APPROVAL' && metrics != null && metrics.overdueApprovals > 0 ? `${metrics.overdueApprovals} overdue` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {(narrowed || extraView != null) && (
              <TextAction
                label="Reset"
                onPress={() => {
                  setFilters(NO_FILTERS);
                  setText('');
                  setSearch('');
                  if (extraView != null) {
                    setView('AWAITING_MY_APPROVAL');
                  }
                }}
              />
            )}
          </View>
          {canHrmsApprovals && (
            <View style={styles.hrmsHint}>
              <Text variant="caption" color="muted">
                Leave and shift approvals live in HRMS / HR Approvals.
              </Text>
            </View>
          )}
        </View>

        {unsent.length > 0 && (
          <Notice tone="warning" text={`${unsent.length} earlier offline decision was not sent. ${UNSENT_DECISION}`}>
            <Button label="Dismiss" size="sm" variant="secondary" onPress={() => unsent.forEach(m => void dismissQueuedDecision(m.localMutationId))} />
          </Notice>
        )}
        {list.status === 'offline' && items.length > 0 && <Notice tone="warning" text="Offline. Showing the last loaded list; statuses may have changed." />}
        {list.status === 'ready' && list.error != null && <Notice tone="danger" text={list.error} />}

        {list.status === 'loading' && items.length === 0 ? (
          <SkeletonList rows={6} leading="circle" label="Loading approvals" />
        ) : (list.status === 'error' || list.status === 'offline' || list.status === 'denied') && items.length === 0 ? (
          <ScreenState kind={list.status} message={list.error} onRetry={list.refresh} />
        ) : (
          <FlatList
            data={items}
            keyExtractor={i => i.id}
            contentContainerStyle={styles.listContent}
            renderItem={({item}) => (
              <ApprovalRow
                item={item}
                activeView={view}
                isDelegated={view === 'DELEGATED' || item.displayStatus === 'DELEGATED'}
                pendingOffline={unsentByApprovalId.get(item.id)}
                onPress={open}
                onOverflow={setMenuItem}
              />
            )}
            refreshControl={
              <RefreshControl
                refreshing={list.refreshing}
                onRefresh={() => {
                  list.refresh();
                  dashboard.refresh();
                }}
                tintColor={tokens.brandPrimary}
              />
            }
            onEndReached={list.hasMore ? list.loadMore : undefined}
            onEndReachedThreshold={0.4}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListEmptyComponent={
              <ScreenState
                kind={narrowed ? 'empty-search' : 'empty'}
                message={
                  narrowed
                    ? 'Try a different search or clear the filters.'
                    : view === 'AWAITING_MY_APPROVAL'
                      ? 'Nothing is waiting for your decision.'
                      : view === 'SUBMITTED_BY_ME'
                        ? 'You have not requested any approvals.'
                        : 'No approvals in this view.'
                }
              />
            }
            ListFooterComponent={
              list.hasMore ? (
                <Pressable onPress={list.loadMore} accessibilityRole="button" style={styles.more}>
                  <Text variant="labelMd" color="brand">
                    {list.loadingMore ? 'Loading…' : 'Load more'}
                  </Text>
                </Pressable>
              ) : null
            }
          />
        )}
      </View>

      {filtersOpen && (
        <InboxFilterSheet
          scope={scope}
          view={view}
          extraViews={extra}
          filters={filters}
          onApply={(nextView, next) => {
            setView(nextView);
            setFilters(next);
            setFiltersOpen(false);
          }}
          onClose={() => setFiltersOpen(false)}
        />
      )}

      <ActionMenuSheet
        visible={menuItem != null}
        title={menuItem != null ? (menuItem.task?.title ?? menuItem.title ?? 'Approval actions') : 'Approval actions'}
        items={menuItems}
        onClose={() => setMenuItem(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  column: {flex: 1, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  header: {borderBottomWidth: hairlineWidth},
  searchRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingLeft: spacing.base, paddingRight: spacing.xs},
  summary: {flexDirection: 'row', alignItems: 'center', minHeight: 36, paddingHorizontal: spacing.base},
  hrmsHint: {paddingHorizontal: spacing.base, paddingBottom: spacing.xs},
  listContent: {paddingHorizontal: spacing.base, paddingTop: spacing.sm, paddingBottom: spacing.xl, gap: spacing.sm},
  more: {minHeight: 48, alignItems: 'center', justifyContent: 'center'},
});
