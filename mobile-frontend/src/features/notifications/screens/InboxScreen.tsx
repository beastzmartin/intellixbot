/**
 * Repo unit 13 — notification inbox: All / Unread / Mentions / Archived,
 * category and workspace filters, paging, read / unread, archive / restore,
 * snooze and read-all. Primary tap opens the target; secondary actions live
 * in a clean bottom action sheet alongside swipe gestures.
 *
 * - Counts come from the server (notificationCenter), never local arithmetic.
 * - Live events re-read the first page; rows merge by id, so a repeated event
 *   cannot duplicate a row.
 * - Offline: the last first page is shown (labelled), and only read / archive
 *   queue (idempotent). Everything else needs a connection.
 * - Tapping a row marks it read and opens its entity through the shared
 *   router, switching workspace only after the person agrees.
 */

import {useNavigation} from '@react-navigation/native';
import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';
import {Swipeable} from 'react-native-gesture-handler';

import {SyncNotice} from '../../../components/SyncNotice';
import {ActionMenuSheet, ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {parseDeepLink} from '../../../infrastructure/deep-linking';
import {readScopedCache, writeScopedCache} from '../../../infrastructure/offline/cacheStore';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope, useShellState} from '../../workspaces';
import {openAcrossWorkspaces} from '../../workspaces/openAcrossWorkspaces';
import {acknowledgeNotification, actOnNotification, loadInbox, markAllRead, muteItem, openNotification, snoozeNotification, type MutableResourceType} from '../api';
import {applyLocal, belongsInTab, canMute, categoryLabel, INBOX_PAGE_SIZE, isInvitationNotification, mergeNotifications, needsAck, NOTIFICATION_CATEGORIES, notificationTarget, snoozeOptions, tabQuery, type InboxTab} from '../logic';
import {notificationCenter} from '../notificationCenter';
import {queueNotificationAction} from '../notificationOfflineService';
import {NotificationPageSchema, type AppNotification} from '../schemas';

const VIEW_LABELS: Record<InboxTab, string> = {
  all: 'All',
  unread: 'Unread',
  mentions: 'Mentions',
  important: 'Important',
  needs_ack: 'Needs acknowledgement',
  archived: 'Archived',
};

const ALL_VIEWS: ReadonlyArray<{value: InboxTab; label: string}> = [
  {value: 'unread', label: 'Unread'},
  {value: 'all', label: 'All'},
  {value: 'mentions', label: 'Mentions'},
  {value: 'important', label: 'Important'},
  {value: 'needs_ack', label: 'Needs acknowledgement'},
  {value: 'archived', label: 'Archived'},
];

export function InboxScreen(): React.JSX.Element {
  const rootNavigation = useNavigation();
  const tokens = useTheme();
  const scope = useScope();
  const shell = useShellState();
  const online = useIsOnline();
  const counts = useSyncExternalStore(l => notificationCenter.subscribe(l), notificationCenter.getState);
  const [tab, setTab] = useState<InboxTab>('all');
  const [category, setCategory] = useState<string | null>(null);
  const [onlyHere, setOnlyHere] = useState<'here' | 'all'>('here');
  const [items, setItems] = useState<AppNotification[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'offline' | 'error'>('loading');
  const [stale, setStale] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [menuItem, setMenuItem] = useState<AppNotification | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<AppNotification | null>(null);
  const [muteTarget, setMuteTarget] = useState<AppNotification | null>(null);
  const [muteBusy, setMuteBusy] = useState(false);
  const [readAllOpen, setReadAllOpen] = useState(false);
  const [readAllBusy, setReadAllBusy] = useState(false);

  const gen = useRef(0);
  const cacheNs = `inbox:${tab}:${category ?? '*'}:${onlyHere}`;

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const query = useMemo(() => tabQuery(tab, {category, workspaceId: onlyHere === 'here' ? scope.workspaceId : null}), [tab, category, onlyHere, scope.workspaceId]);

  const loadFirst = useCallback(async () => {
    const g = ++gen.current;
    const r = await loadInbox({...query, limit: INBOX_PAGE_SIZE, offset: 0});
    if (g !== gen.current) {
      return;
    }
    if (r.ok) {
      setItems(r.data.data);
      setTotal(r.data.meta.total);
      setStatus('ready');
      setStale(null);
      void writeScopedCache(scope, cacheNs, r.data);
      return;
    }
    const cached = await readScopedCache<unknown>(scope, cacheNs);
    if (g !== gen.current) {
      return;
    }
    // Re-validate the stored copy: it is untrusted until it parses.
    const parsed = cached != null ? NotificationPageSchema.safeParse(cached.payload) : null;
    if (cached != null && parsed?.success === true) {
      setItems(parsed.data.data);
      setTotal(parsed.data.meta.total);
      setStale(cached.savedAt);
    }
    setStatus(r.isNetworkError ? 'offline' : 'error');
  }, [query, scope, cacheNs]);

  useEffect(() => {
    setStatus('loading');
    setItems([]);
    void loadFirst();
  }, [loadFirst]);

  // Live events: re-read the first page and keep already-loaded later pages (merge by id).
  useEffect(
    () =>
      notificationCenter.subscribeInbox(() => {
        void loadInbox({...query, limit: INBOX_PAGE_SIZE, offset: 0}).then(r => {
          if (r.ok) {
            setItems(prev => mergeNotifications(prev, r.data.data).filter(n => belongsInTab(n, tab)));
            setTotal(r.data.meta.total);
          }
        });
      }),
    [query, tab],
  );

  const loadMore = async (): Promise<void> => {
    if (loadingMore || items.length >= total || status !== 'ready') {
      return;
    }
    setLoadingMore(true);
    const r = await loadInbox({...query, limit: INBOX_PAGE_SIZE, offset: items.length});
    setLoadingMore(false);
    if (r.ok) {
      setItems(prev => mergeNotifications(prev, r.data.data));
      setTotal(r.data.meta.total);
    }
  };

  const act = async (n: AppNotification, action: 'read' | 'unread' | 'archive' | 'restore'): Promise<void> => {
    const now = new Date().toISOString();
    setItems(prev => prev.map(x => (x.id === n.id ? applyLocal(x, action, now) : x)).filter(x => x.id !== n.id || belongsInTab(applyLocal(x, action, now), tab)));
    if (!online && (action === 'read' || action === 'archive')) {
      await queueNotificationAction(scope, n.id, action);
      setToastMessage('Queued until back online.');
      return;
    }
    const r = await actOnNotification(n.id, action);
    if (!r.ok) {
      if (r.isNetworkError && (action === 'read' || action === 'archive')) {
        await queueNotificationAction(scope, n.id, action);
        setToastMessage('Queued until back online.');
        return;
      }
      setToastMessage(r.isNetworkError ? 'Connection required.' : r.problem.detail ?? 'Could not update notification.');
      void loadFirst();
      return;
    }
    notificationCenter.scheduleRefresh(0);
    if (action === 'archive' || action === 'restore') {
      setToastMessage(action === 'archive' ? 'Archived.' : 'Restored to inbox.');
    }
  };

  const acknowledge = async (n: AppNotification): Promise<void> => {
    if (!online) {
      setToastMessage('Acknowledging requires a connection.');
      return;
    }
    const r = await acknowledgeNotification(n.id);
    if (!r.ok) {
      setToastMessage(r.isNetworkError ? 'Connection required.' : r.problem.detail ?? 'Could not acknowledge.');
      return;
    }
    const now = new Date().toISOString();
    setItems(prev => prev.map(x => (x.id === n.id ? {...x, acknowledgedAt: now, readAt: x.readAt ?? now} : x)).filter(x => x.id !== n.id || tab !== 'needs_ack'));
    notificationCenter.scheduleRefresh(0);
    setToastMessage('Acknowledged.');
  };

  const confirmMute = async (): Promise<void> => {
    if (muteTarget == null || muteTarget.workspaceId == null || muteTarget.resourceId == null || muteBusy) {
      return;
    }
    setMuteBusy(true);
    const r = await muteItem({
      workspaceId: muteTarget.workspaceId,
      resourceType: (muteTarget.resourceType ?? '').toUpperCase() as MutableResourceType,
      resourceId: muteTarget.resourceId,
    });
    setMuteBusy(false);
    setMuteTarget(null);
    setToastMessage(r.ok ? 'Muted optional updates for this item.' : r.isNetworkError ? 'Connection required.' : r.problem.detail ?? 'Could not mute item.');
  };

  const handleSnoozeOption = async (n: AppNotification, until: Date | null): Promise<void> => {
    if (!online) {
      setToastMessage('Snoozing requires a connection.');
      return;
    }
    const r = await snoozeNotification(n.id, until);
    if (r.ok) {
      if (until == null) {
        await loadFirst();
        setToastMessage('Snooze removed.');
      } else {
        setItems(prev => prev.filter(x => x.id !== n.id));
        notificationCenter.scheduleRefresh(0);
        setToastMessage('Notification snoozed.');
      }
    } else {
      setToastMessage(r.isNetworkError ? 'Connection required.' : r.problem.detail ?? 'Could not snooze notification.');
    }
  };

  const confirmReadAll = async (): Promise<void> => {
    if (readAllBusy) {
      return;
    }
    setReadAllBusy(true);
    const r = await markAllRead(onlyHere === 'here' ? scope.workspaceId : undefined);
    setReadAllBusy(false);
    setReadAllOpen(false);
    if (r.ok) {
      setToastMessage('All marked as read.');
      notificationCenter.scheduleRefresh(0);
      void loadFirst();
    } else {
      setToastMessage(r.isNetworkError ? 'Connection required.' : r.problem.detail ?? 'Could not mark all read.');
    }
  };

  const open = async (n: AppNotification): Promise<void> => {
    if (n.readAt == null) {
      void act(n, 'read');
    }
    if (isInvitationNotification(n)) {
      (rootNavigation.navigate as (name: 'TenantAccount', params: object) => void)('TenantAccount', {screen: 'ReceivedInvitations'});
      return;
    }
    let resolved = notificationTarget(n);
    if (online) {
      const r = await openNotification(n.id);
      if (!r.ok && (r.status === 403 || r.status === 404)) {
        setToastMessage(r.problem.detail ?? 'You no longer have access to this item.');
        return;
      }
      if (r.ok) {
        const deepLinkTarget = r.data.deepLink != null ? parseDeepLink(r.data.deepLink) : null;
        if (deepLinkTarget != null) {
          resolved = deepLinkTarget;
        } else {
          resolved = notificationTarget({
            ...n,
            workspaceId: r.data.workspaceId ?? n.workspaceId,
            resourceType: r.data.resourceType ?? n.resourceType,
            resourceId: r.data.resourceId ?? n.resourceId,
          });
        }
      }
    }
    if (resolved == null) {
      return;
    }
    openAcrossWorkspaces(resolved, scope, shell.phase === 'ready' ? shell.snapshot : null);
  };

  const unreadHere = counts.byWorkspace[scope.workspaceId] ?? 0;
  const hasSecondaryFilters = category != null || onlyHere !== 'here' || (tab !== 'all' && tab !== 'unread');
  const activeSummaryParts = [
    tab !== 'all' && tab !== 'unread' ? VIEW_LABELS[tab] : null,
    onlyHere === 'all' ? 'All workspaces' : null,
    category != null ? categoryLabel(category) : null,
  ].filter(Boolean);

  const header = (
    <View style={styles.header}>
      <Text variant="caption" color="muted" accessibilityLiveRegion="polite">
        {counts.at == null ? 'Updating unread count…' : `${unreadHere} unread here · ${counts.total} in all workspaces`}
      </Text>
      <View style={styles.toolbarRow}>
        <View style={styles.flex}>
          <Segmented
            options={[
              {value: 'unread', label: 'Unread'},
              {value: 'all', label: 'All'},
            ]}
            value={tab === 'unread' ? 'unread' : 'all'}
            onChange={v => setTab(v as InboxTab)}
          />
        </View>
        <IconButton
          icon="filter"
          label={hasSecondaryFilters ? 'Filter notifications, active filters set' : 'Filter notifications'}
          active={hasSecondaryFilters}
          onPress={() => setFilterSheetOpen(true)}
        />
        <IconButton
          icon="check-circle"
          label="Mark all notifications as read"
          disabled={!online || tab === 'archived'}
          onPress={() => setReadAllOpen(true)}
        />
      </View>
      {activeSummaryParts.length > 0 && (
        <View style={styles.activeStrip}>
          <Text variant="caption" color="brand" style={styles.flex}>
            Filter: {activeSummaryParts.join(' · ')}
          </Text>
          <Button
            label="Reset"
            size="sm"
            variant="ghost"
            onPress={() => {
              setTab('all');
              setCategory(null);
              setOnlyHere('here');
            }}
          />
        </View>
      )}
      {stale != null && <SyncNotice stale syncedAt={stale} offline={!online} />}
    </View>
  );

  if (status === 'loading' && items.length === 0) {
    return (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        {header}
        <SkeletonList rows={6} leading="circle" label="Loading notifications" />
      </View>
    );
  }
  if (items.length === 0 && (status === 'offline' || status === 'error')) {
    return <ScreenState kind={status} onRetry={() => void loadFirst()} />;
  }

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <FlatList
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.listContent}
        data={items}
        keyExtractor={n => n.id}
        ListHeaderComponent={header}
        ListEmptyComponent={<ScreenState kind="empty" message={tab === 'unread' ? 'You’re all caught up.' : tab === 'needs_ack' ? 'Nothing is waiting for you.' : 'Nothing here.'} />}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await loadFirst();
              notificationCenter.scheduleRefresh(0);
              setRefreshing(false);
            }}
          />
        }
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.4}
        ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.pad} /> : items.length < total ? <Button label="Show more" variant="ghost" onPress={() => void loadMore()} style={styles.pad} /> : null}
        renderItem={({item}) => (
          <InboxRow
            n={item}
            onOpen={() => void open(item)}
            onAct={a => void act(item, a)}
            onAcknowledge={() => void acknowledge(item)}
            onMore={() => setMenuItem(item)}
          />
        )}
      />

      {filterSheetOpen && (
        <Sheet title="Filter notifications" subtitle="Choose view, workspace scope, and category" onClose={() => setFilterSheetOpen(false)}>
          <View style={styles.sheetPad}>
            <Text variant="labelSm" color="secondary">
              View
            </Text>
            <View style={styles.chipWrap}>
              {ALL_VIEWS.map(v => (
                <Chip
                  key={v.value}
                  label={v.label}
                  selected={tab === v.value}
                  role="radio"
                  onPress={() => setTab(v.value)}
                />
              ))}
            </View>

            <Text variant="labelSm" color="secondary">
              Workspace scope
            </Text>
            <View style={styles.chipWrap}>
              <Chip label={scope.workspaceName} selected={onlyHere === 'here'} role="radio" onPress={() => setOnlyHere('here')} />
              <Chip label="All workspaces" selected={onlyHere === 'all'} role="radio" onPress={() => setOnlyHere('all')} />
            </View>

            {tab !== 'mentions' && (
              <>
                <Text variant="labelSm" color="secondary">
                  Category
                </Text>
                <View style={styles.chipWrap}>
                  <Chip label="Any" selected={category == null} role="radio" onPress={() => setCategory(null)} />
                  {NOTIFICATION_CATEGORIES.map(c => (
                    <Chip
                      key={c}
                      label={categoryLabel(c)}
                      selected={category === c}
                      role="radio"
                      onPress={() => setCategory(c)}
                    />
                  ))}
                </View>
              </>
            )}

            <View style={styles.sheetDone}>
              <Button label="Done" fullWidth onPress={() => setFilterSheetOpen(false)} />
            </View>
          </View>
        </Sheet>
      )}

      <ActionMenuSheet
        visible={menuItem !== null}
        title={menuItem?.title ?? 'Notification actions'}
        subtitle={menuItem != null ? categoryLabel(menuItem.category) : null}
        onClose={() => setMenuItem(null)}
        items={
          menuItem != null
            ? [
                {
                  key: 'read',
                  label: menuItem.readAt == null ? 'Mark as read' : 'Mark as unread',
                  icon: 'check',
                  onPress: () => void act(menuItem, menuItem.readAt == null ? 'read' : 'unread'),
                },
                ...(needsAck(menuItem)
                  ? [
                      {
                        key: 'ack',
                        label: 'Acknowledge receipt',
                        icon: 'check-circle' as const,
                        onPress: () => void acknowledge(menuItem),
                      },
                    ]
                  : []),
                ...(menuItem.archivedAt == null
                  ? [
                      {
                        key: 'snooze',
                        label: 'Snooze until…',
                        icon: 'clock' as const,
                        onPress: () => {
                          if (!online) {
                            setToastMessage('Snoozing requires a connection.');
                            return;
                          }
                          setSnoozeTarget(menuItem);
                        },
                      },
                    ]
                  : []),
                ...(menuItem.archivedAt == null && canMute(menuItem) && menuItem.workspaceId != null && menuItem.resourceId != null
                  ? [
                      {
                        key: 'mute',
                        label: `Mute this ${(menuItem.resourceType ?? 'item').toLowerCase()}`,
                        icon: 'bell' as const,
                        onPress: () => setMuteTarget(menuItem),
                      },
                    ]
                  : []),
                {
                  key: 'archive',
                  label: menuItem.archivedAt != null ? 'Restore to inbox' : 'Archive',
                  icon: 'inbox',
                  onPress: () => void act(menuItem, menuItem.archivedAt != null ? 'restore' : 'archive'),
                },
              ]
            : []
        }
      />

      <ActionMenuSheet
        visible={snoozeTarget !== null}
        title="Snooze notification"
        subtitle={snoozeTarget?.title ?? null}
        onClose={() => setSnoozeTarget(null)}
        items={
          snoozeTarget != null
            ? [
                ...snoozeOptions(new Date()).map((o, idx) => ({
                  key: `snooze-${idx}`,
                  label: o.label,
                  icon: 'clock' as const,
                  onPress: () => void handleSnoozeOption(snoozeTarget, o.until),
                })),
                ...(snoozeTarget.snoozedUntil != null
                  ? [
                      {
                        key: 'unsnooze',
                        label: 'Remove snooze',
                        icon: 'close' as const,
                        destructive: true,
                        onPress: () => void handleSnoozeOption(snoozeTarget, null),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />

      <ConfirmActionSheet
        visible={muteTarget !== null}
        title={`Mute this ${(muteTarget?.resourceType ?? 'item').toLowerCase()}?`}
        summary="You won’t get optional notifications about it. Workspace-required alerts still arrive, and you can unmute anytime in settings."
        confirmLabel="Mute updates"
        busy={muteBusy}
        onClose={() => setMuteTarget(null)}
        onConfirm={confirmMute}
      />

      <ConfirmActionSheet
        visible={readAllOpen}
        title="Mark all as read?"
        summary={`Every unread notification in ${onlyHere === 'here' ? scope.workspaceName : 'every workspace'} will be marked as read.`}
        confirmLabel="Mark all read"
        busy={readAllBusy}
        onClose={() => setReadAllOpen(false)}
        onConfirm={confirmReadAll}
      />

      {toastMessage != null && <Toast message={toastMessage} />}
    </View>
  );
}

function InboxRow({
  n,
  onOpen,
  onAct,
  onAcknowledge,
  onMore,
}: {
  n: AppNotification;
  onOpen: () => void;
  onAct: (a: 'read' | 'unread' | 'archive' | 'restore') => void;
  onAcknowledge: () => void;
  onMore: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const unread = n.readAt == null;
  const archived = n.archivedAt != null;
  const readLabel = unread ? 'Mark read' : 'Mark unread';
  const archiveLabel = archived ? 'Restore' : 'Archive';
  const swipeAction = (label: string, onPress: () => void, color: string): React.JSX.Element => (
    <Pressable onPress={onPress} accessibilityRole="button" style={[styles.swipe, {backgroundColor: color}]}>
      <Text variant="labelSm" color="onBrand">
        {label}
      </Text>
    </Pressable>
  );
  return (
    <Swipeable
      renderLeftActions={() => swipeAction(readLabel, () => onAct(unread ? 'read' : 'unread'), tokens.brandFill)}
      renderRightActions={() => swipeAction(archiveLabel, () => onAct(archived ? 'restore' : 'archive'), tokens.semanticWarning)}
    >
      <View style={[styles.row, {backgroundColor: unread ? tokens.surface : tokens.canvas, borderBottomColor: tokens.hairline}]}>
        <View style={styles.rowTop}>
          <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${unread ? 'Unread. ' : ''}${n.title}. ${n.body ?? ''}`} style={[styles.main, styles.flex]}>
            <View style={styles.titleRow}>
              {unread && <View style={[styles.dot, {backgroundColor: tokens.brandFill}]} />}
              <Text variant={unread ? 'labelMd' : 'bodyMd'} numberOfLines={2} style={styles.flex}>
                {n.title}
              </Text>
            </View>
            {n.body != null && n.body !== '' && (
              <Text variant="bodySm" color="secondary" numberOfLines={2}>
                {n.body}
              </Text>
            )}
            <Text variant="caption" color="muted">
              {[
                n.priority === 'URGENT' ? 'Urgent' : n.priority === 'HIGH' ? 'High priority' : null,
                categoryLabel(n.category),
                new Date(n.createdAt).toLocaleString(),
                n.snoozedUntil != null ? `snoozed until ${new Date(n.snoozedUntil).toLocaleString()}` : null,
                n.requiresAck === true && n.acknowledgedAt != null ? 'acknowledged' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </Pressable>
          <IconButton
            icon="more"
            label={`More options for ${n.title}`}
            onPress={onMore}
          />
        </View>
        {needsAck(n) && (
          <View style={styles.ackRow}>
            <Button label="Acknowledge" size="sm" variant="secondary" accessibilityLabel={`Acknowledge: ${n.title}`} onPress={onAcknowledge} />
          </View>
        )}
      </View>
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  ackRow: {marginTop: spacing.xs, alignSelf: 'flex-start'},
  activeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  chipWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  dot: {width: 8, height: 8, borderRadius: radius.full},
  flex: {flex: 1},
  listContent: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  header: {padding: spacing.base, gap: spacing.sm, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  main: {gap: 2, minHeight: 44},
  pad: {margin: spacing.base},
  row: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: hairlineWidth},
  rowTop: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs},
  sheetDone: {marginTop: spacing.sm},
  sheetPad: {gap: spacing.md, paddingBottom: spacing.md},
  swipe: {justifyContent: 'center', paddingHorizontal: spacing.lg},
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  toolbarRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
});
