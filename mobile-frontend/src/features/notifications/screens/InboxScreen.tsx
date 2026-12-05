/**
 * Repo unit 13 — notification inbox: All / Unread / Mentions / Archived,
 * category and workspace filters, paging, read / unread, archive / restore,
 * snooze and read-all. Every row action has a button; swiping a row offers
 * the same two main actions (read toggle, archive toggle).
 *
 * - Counts come from the server (notificationCenter), never local arithmetic.
 * - Live events re-read the first page; rows merge by id, so a repeated event
 *   cannot duplicate a row.
 * - Offline: the last first page is shown (labelled), and only read / archive
 *   queue (idempotent). Everything else needs a connection.
 * - Tapping a row marks it read and opens its entity through the shared
 *   router, switching workspace only after the person agrees.
 */

import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';
import {Swipeable} from 'react-native-gesture-handler';

import {Chips} from '../../../components/forms';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {parseDeepLink} from '../../../infrastructure/deep-linking';
import {readScopedCache, writeScopedCache} from '../../../infrastructure/offline/cacheStore';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope, useShellState} from '../../workspaces';
import {openAcrossWorkspaces} from '../../workspaces/openAcrossWorkspaces';
import {acknowledgeNotification, actOnNotification, loadInbox, markAllRead, muteItem, openNotification, snoozeNotification, type MutableResourceType} from '../api';
import {applyLocal, belongsInTab, canMute, categoryLabel, INBOX_PAGE_SIZE, mergeNotifications, needsAck, NOTIFICATION_CATEGORIES, notificationTarget, snoozeOptions, tabQuery, type InboxTab} from '../logic';
import {notificationCenter} from '../notificationCenter';
import {queueNotificationAction} from '../notificationOfflineService';
import {NotificationPageSchema, type AppNotification} from '../schemas';

const TABS: ReadonlyArray<{value: InboxTab; label: string}> = [
  {value: 'all', label: 'All'},
  {value: 'unread', label: 'Unread'},
  {value: 'mentions', label: 'Mentions'},
  {value: 'important', label: 'Important'},
];

/** Less-used views stay one tap away so the segmented control fits a phone. */
const MORE_VIEWS: ReadonlyArray<{value: InboxTab; label: string}> = [
  {value: 'needs_ack', label: 'Needs acknowledgement'},
  {value: 'archived', label: 'Archived'},
];

export function InboxScreen(): React.JSX.Element {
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
  const gen = useRef(0);
  const cacheNs = `inbox:${tab}:${category ?? '*'}:${onlyHere}`;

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
      return;
    }
    const r = await actOnNotification(n.id, action);
    if (!r.ok) {
      if (r.isNetworkError && (action === 'read' || action === 'archive')) {
        await queueNotificationAction(scope, n.id, action);
        return;
      }
      Alert.alert('Not changed', r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
      void loadFirst();
      return;
    }
    notificationCenter.scheduleRefresh(0);
  };

  const acknowledge = async (n: AppNotification): Promise<void> => {
    if (!online) {
      Alert.alert('Offline', 'Acknowledging needs a connection.');
      return;
    }
    const r = await acknowledgeNotification(n.id);
    if (!r.ok) {
      Alert.alert('Not acknowledged', r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
      return;
    }
    const now = new Date().toISOString();
    setItems(prev => prev.map(x => (x.id === n.id ? {...x, acknowledgedAt: now, readAt: x.readAt ?? now} : x)).filter(x => x.id !== n.id || tab !== 'needs_ack'));
    notificationCenter.scheduleRefresh(0);
  };

  const mute = (n: AppNotification): void => {
    if (!canMute(n) || n.workspaceId == null || n.resourceId == null) {
      return;
    }
    const kind = (n.resourceType ?? 'item').toLowerCase();
    Alert.alert(`Mute this ${kind}?`, 'You won’t get optional notifications about it. Ones your workspace requires still arrive. You can unmute it in notification settings.', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Mute',
        onPress: async () => {
          const r = await muteItem({workspaceId: n.workspaceId as string, resourceType: (n.resourceType ?? '').toUpperCase() as MutableResourceType, resourceId: n.resourceId as string});
          if (!r.ok) {
            Alert.alert('Not muted', r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
          }
        },
      },
    ]);
  };

  const snooze = (n: AppNotification): void => {
    if (!online) {
      Alert.alert('Offline', 'Snoozing needs a connection.');
      return;
    }
    Alert.alert('Snooze until', undefined, [
      ...snoozeOptions(new Date()).map(o => ({
        text: o.label,
        onPress: async () => {
          const r = await snoozeNotification(n.id, o.until);
          if (r.ok) {
            setItems(prev => prev.filter(x => x.id !== n.id));
            notificationCenter.scheduleRefresh(0);
          } else {
            Alert.alert('Not snoozed', r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
          }
        },
      })),
      ...(n.snoozedUntil != null ? [{text: 'Remove snooze', onPress: () => void snoozeNotification(n.id, null).then(() => void loadFirst())}] : []),
      {text: 'Cancel', style: 'cancel' as const},
    ]);
  };

  const readAll = (): void => {
    const where = onlyHere === 'here' ? scope.workspaceName : 'every workspace';
    Alert.alert('Mark all as read?', `Every unread notification in ${where} will be marked read.`, [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Mark all read',
        onPress: async () => {
          const r = await markAllRead(onlyHere === 'here' ? scope.workspaceId : undefined);
          if (!r.ok) {
            Alert.alert('Not changed', r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
          }
          notificationCenter.scheduleRefresh(0);
          void loadFirst();
        },
      },
    ]);
  };

  const open = async (n: AppNotification): Promise<void> => {
    if (n.readAt == null) {
      void act(n, 'read');
    }
    let resolved = notificationTarget(n);
    if (online) {
      const r = await openNotification(n.id);
      if (!r.ok && (r.status === 403 || r.status === 404)) {
        Alert.alert('Not available', r.problem.detail ?? 'You no longer have access to this item.');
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

  const header = (
    <View style={styles.header}>
      <Text variant="caption" color="muted" accessibilityLiveRegion="polite">
        {counts.at == null ? 'Counting unread…' : `${unreadHere} unread here · ${counts.total} in all workspaces`}
      </Text>
      <Segmented options={TABS} value={TABS.some(t => t.value === tab) ? tab : 'all'} onChange={setTab} />
      <Chips label="More" options={[{value: '-', label: 'None'}, ...MORE_VIEWS]} value={MORE_VIEWS.some(v => v.value === tab) ? tab : '-'} onChange={v => setTab(v === '-' ? 'all' : (v as InboxTab))} />
      <Chips label="Show" options={[{value: 'here', label: scope.workspaceName}, {value: 'all', label: 'All workspaces'}]} value={onlyHere} onChange={setOnlyHere} />
      {tab !== 'mentions' && (
        <Chips
          label="Type"
          options={[{value: '*', label: 'Any'}, ...NOTIFICATION_CATEGORIES.map(c => ({value: c, label: categoryLabel(c)}))]}
          value={category ?? '*'}
          onChange={v => setCategory(v === '*' ? null : v)}
        />
      )}
      {stale != null && <SyncNotice stale syncedAt={stale} offline={!online} />}
      {tab !== 'archived' && <Button label="Mark all read" size="sm" variant="ghost" disabled={!online} onPress={readAll} style={styles.left} />}
    </View>
  );

  if (status === 'loading' && items.length === 0) {
    return <ScreenState kind="loading" />;
  }
  if (items.length === 0 && (status === 'offline' || status === 'error')) {
    return <ScreenState kind={status} onRetry={() => void loadFirst()} />;
  }

  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      data={items}
      keyExtractor={n => n.id}
      ListHeaderComponent={header}
      ListEmptyComponent={<ScreenState kind="empty" message={tab === 'unread' ? 'You’re all caught up.' : tab === 'needs_ack' ? 'Nothing is waiting for you.' : 'Nothing here.'} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => {setRefreshing(true); await loadFirst(); notificationCenter.scheduleRefresh(0); setRefreshing(false);}} />}
      onEndReached={() => void loadMore()}
      onEndReachedThreshold={0.4}
      ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.pad} /> : items.length < total ? <Button label="Show more" variant="ghost" onPress={() => void loadMore()} style={styles.pad} /> : null}
      renderItem={({item}) => (
        <InboxRow n={item} onOpen={() => open(item)} onAct={a => void act(item, a)} onSnooze={() => snooze(item)} onAcknowledge={() => void acknowledge(item)} onMute={() => mute(item)} />
      )}
    />
  );
}

function InboxRow({
  n,
  onOpen,
  onAct,
  onSnooze,
  onAcknowledge,
  onMute,
}: {
  n: AppNotification;
  onOpen: () => void;
  onAct: (a: 'read' | 'unread' | 'archive' | 'restore') => void;
  onSnooze: () => void;
  onAcknowledge: () => void;
  onMute: () => void;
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
      renderLeftActions={() => swipeAction(readLabel, () => onAct(unread ? 'read' : 'unread'), tokens.brandPrimary)}
      renderRightActions={() => swipeAction(archiveLabel, () => onAct(archived ? 'restore' : 'archive'), tokens.semanticWarning)}
    >
      <View style={[styles.row, {backgroundColor: unread ? tokens.surface : tokens.canvas, borderBottomColor: tokens.hairline}]}>
        <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${unread ? 'Unread. ' : ''}${n.title}. ${n.body ?? ''}`} style={styles.main}>
          <View style={styles.titleRow}>
            {unread && <View style={[styles.dot, {backgroundColor: tokens.brandPrimary}]} />}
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
        <View style={styles.actions}>
          <Button label={readLabel} size="sm" variant="ghost" accessibilityLabel={`${readLabel}: ${n.title}`} onPress={() => onAct(unread ? 'read' : 'unread')} />
          <Button label={archiveLabel} size="sm" variant="ghost" accessibilityLabel={`${archiveLabel}: ${n.title}`} onPress={() => onAct(archived ? 'restore' : 'archive')} />
          {needsAck(n) && <Button label="Acknowledge" size="sm" variant="secondary" accessibilityLabel={`Acknowledge: ${n.title}`} onPress={onAcknowledge} />}
          {!archived && <Button label="Snooze" size="sm" variant="ghost" accessibilityLabel={`Snooze: ${n.title}`} onPress={onSnooze} />}
          {!archived && canMute(n) && <Button label="Mute" size="sm" variant="ghost" accessibilityLabel={`Mute notifications about: ${n.title}`} onPress={onMute} />}
        </View>
      </View>
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {padding: spacing.base, gap: spacing.sm},
  left: {alignSelf: 'flex-start'},
  pad: {margin: spacing.base},
  row: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: 0.5},
  main: {gap: 2, minHeight: 44},
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  dot: {width: 8, height: 8, borderRadius: radius.full},
  actions: {flexDirection: 'row', flexWrap: 'wrap'},
  swipe: {justifyContent: 'center', paddingHorizontal: spacing.lg},
});
