/**
 * Repo unit 14 — workspace activity feed: category chips with server counts,
 * date and text filters, paging, a detail view, CSV export (online, shared
 * through the system share sheet) and analytics insights. The first page is
 * cached for offline viewing.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FlatList, RefreshControl, Share, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {openAcrossWorkspaces} from '../../workspaces/openAcrossWorkspaces';
import {exportActivityCsv, loadActivity, loadActivityCounts, loadActivityItem, loadInsights, type ActivityFilter} from '../api';
import {activityTarget, DATE_PRESETS} from '../logic';
import {ACTIVITY_CATEGORIES, ActivityPageSchema, type ActivityItem} from '../schemas';

const label = (c: string): string => c.charAt(0) + c.slice(1).toLowerCase().replace(/_/g, ' ');

export function ActivityFeedScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const online = useIsOnline();
  const canExport = useCapability('activity.export', scope) === 'allowed';
  const [filter, setFilter] = useState<ActivityFilter>({category: 'ALL', search: '', datePreset: null});
  const [searchText, setSearchText] = useState('');
  const [more, setMore] = useState<ActivityItem[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const ns = `activity:${filter.category}:${filter.datePreset ?? '*'}:${filter.search}`;

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);
  const first = useCachedScopedQuery({scope, key: ['activity', ns], enabled: true, namespace: ns, schema: ActivityPageSchema, load: useCallback((s: AbortSignal) => loadActivity(scope, filter, 0, s), [scope, filter])});
  const counts = useScopedQuery({scope, key: ['activity-counts', filter.datePreset ?? '*', filter.search], enabled: online, load: useCallback((s: AbortSignal) => loadActivityCounts(scope, {...filter, category: 'ALL'}, s), [scope, filter])});
  const insights = useScopedQuery({scope, key: ['insights'], enabled: online, load: useCallback((s: AbortSignal) => loadInsights(scope, s), [scope])});

  useEffect(() => setMore([]), [ns]);
  useEffect(() => {
    const t = setTimeout(() => setFilter(f => (f.search === searchText.trim() ? f : {...f, search: searchText.trim()})), 400);
    return () => clearTimeout(t);
  }, [searchText]);

  const items = useMemo(() => {
    const seen = new Set<string>();
    return [...(first.data?.items ?? []), ...more].filter(i => (seen.has(i.id) ? false : (seen.add(i.id), true)));
  }, [first.data, more]);
  const total = first.data?.total ?? 0;

  const loadMore = async (): Promise<void> => {
    if (loadingMore || items.length >= total || !online) {
      return;
    }
    setLoadingMore(true);
    const r = await loadActivity(scope, filter, items.length, undefined);
    setLoadingMore(false);
    if (r != null && r.ok) {
      setMore(prev => [...prev, ...r.data.items]);
    }
  };

  const exportCsv = async (): Promise<void> => {
    const r = await exportActivityCsv(scope, filter);
    if (!r.ok) {
      setToastMessage(r.message);
      return;
    }
    await Share.share({message: r.text, title: 'Workspace activity (CSV)'});
  };

  if (first.data == null) {
    if (first.status === 'loading') {
      return (
        <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
          <SkeletonList rows={6} leading="none" label="Loading workspace activity" />
        </View>
      );
    }
    return <ScreenState kind={first.status === 'denied' ? 'denied' : first.status === 'offline' ? 'offline' : 'error'} message={first.status === 'denied' ? 'The activity feed needs the activity permission.' : first.error} onRetry={first.refresh} />;
  }

  const header = (
    <View style={styles.header}>
      {first.stale && <SyncNotice stale syncedAt={first.syncedAt} offline={!online} />}
      {(insights.data?.insights ?? []).length > 0 && (
        <View>
          <SectionHeader title="Insights" />
          {(insights.data?.insights ?? []).map(i => (
            <ListRow key={i.id} title={i.title} subtitle={[i.description, i.recommendation].filter(Boolean).join(' ')} meta={i.type.toLowerCase()} />
          ))}
        </View>
      )}
      <SearchField value={searchText} onChangeText={setSearchText} placeholder="Search activity" accessibilityLabel="Search activity" />
      <Text variant="labelSm" color="secondary">
        When
      </Text>
      <View style={styles.chipRow}>
        {[{value: '*', label: 'Any time'}, ...DATE_PRESETS].map(opt => (
          <Chip
            key={opt.value}
            label={opt.label}
            selected={(filter.datePreset ?? '*') === opt.value}
            onPress={() => setFilter(f => ({...f, datePreset: opt.value === '*' ? null : opt.value}))}
          />
        ))}
      </View>
      <Text variant="labelSm" color="secondary">
        Type
      </Text>
      <View style={styles.chipRow}>
        {ACTIVITY_CATEGORIES.filter(c => c === 'ALL' || (counts.data?.[c] ?? 0) > 0 || c === filter.category).map(c => (
          <Chip
            key={c}
            label={`${label(c)}${counts.data?.[c] != null ? ` (${counts.data[c]})` : ''}`}
            selected={filter.category === c}
            onPress={() => setFilter(f => ({...f, category: c}))}
          />
        ))}
      </View>
      {canExport && <Button label="Export CSV" size="sm" variant="ghost" disabled={!online} onPress={() => void exportCsv()} style={styles.left} />}
    </View>
  );

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <FlatList
        data={items}
        keyExtractor={i => i.id}
        ListHeaderComponent={header}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={<ScreenState kind="empty" message="No activity matches these filters." />}
        refreshControl={<RefreshControl refreshing={first.refreshing} onRefresh={() => {setMore([]); first.refresh();}} />}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.4}
        ListFooterComponent={items.length < total && online ? <Button label={loadingMore ? 'Loading…' : 'Show more'} variant="ghost" onPress={() => void loadMore()} style={styles.left} /> : null}
        renderItem={({item}) => (
          <ListRow title={item.title} subtitle={[item.entityTitle, item.actor?.displayName, new Date(item.createdAt).toLocaleString()].filter(Boolean).join(' · ')} meta={label(item.category)} showChevron onPress={() => setDetail(item.id)} />
        )}
      />
      {detail != null && <ActivityDetail activityId={detail} onClose={() => setDetail(null)} />}
      {toastMessage != null && <Toast message={toastMessage} />}
    </View>
  );
}

function ActivityDetail({activityId, onClose}: {activityId: string; onClose: () => void}): React.JSX.Element {
  const scope = useScope();
  const q = useScopedQuery({scope, key: ['activity-item', activityId], enabled: true, load: useCallback((s: AbortSignal) => loadActivityItem(scope, activityId, s), [scope, activityId])});
  const a = q.data;
  const target = a != null ? activityTarget(a, scope.workspaceId) : null;
  return (
    <Sheet title="Activity" onClose={onClose}>
      <View style={styles.detailPad}>
      {a == null ? (
        q.status === 'loading' ? (
          <SkeletonList rows={3} leading="none" label="Loading activity details" />
        ) : (
          <Text variant="bodySm" color="muted">
            {q.status === 'denied' ? 'This item is no longer available to you.' : q.error ?? 'Could not load.'}
          </Text>
        )
      ) : (
        <>
          <Text variant="headingSm">{a.title}</Text>
          {a.description != null && <Text variant="bodyMd">{a.description}</Text>}
          <Text variant="caption" color="muted">
            {[a.actor?.displayName, new Date(a.createdAt).toLocaleString(), label(a.category)].filter(Boolean).join(' · ')}
          </Text>
          {target != null && (
            <Button
              label={`Open ${a.entityType ?? 'item'}`}
              variant="secondary"
              onPress={() => {
                onClose();
                openAcrossWorkspaces(target, scope, null);
              }}
            />
          )}
        </>
      )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {padding: spacing.base, gap: spacing.sm},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  listContent: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', paddingBottom: spacing['2xl']},
  detailPad: {paddingHorizontal: spacing.base, paddingBottom: spacing.xl, gap: spacing.sm},
  left: {alignSelf: 'flex-start', margin: spacing.base},
});
