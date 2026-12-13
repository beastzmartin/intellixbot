/**
 * Repo unit 14 — My Work across workspaces (GET /me/my-work). Emphasizes the next
 * dated open task at the top, keeps workspace grouping and aligned due labels,
 * and asks before switching workspace when opening another workspace's task.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, RefreshControl, SectionList, StyleSheet, View} from 'react-native';

import {SyncNotice} from '../../../components/SyncNotice';
import {Icon} from '../../../design/components/Icon';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {ACCOUNT_DATA_PREFIXES} from '../../../infrastructure/offline/cacheStore';
import {getPersistentStorage} from '../../../infrastructure/offline/storageAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {dueLabel, explicitDueText} from '../../tasks/workspace/logic';
import {useScope, useShellState} from '../../workspaces';
import {openAcrossWorkspaces} from '../../workspaces/openAcrossWorkspaces';
import {loadMyWork} from '../api';
import {groupMyWork, pickNextDatedItem} from '../logic';
import {MyWorkSchema, type MyWork} from '../schemas';

/** Account-level cache (not workspace-scoped): keyed by account only. */
const cacheKey = (accountId: string): string => `${ACCOUNT_DATA_PREFIXES.myWork}${accountId}`;

function formatMyWorkDue(item: MyWork['items'][number]): {text: string; overdue: boolean} | null {
  if (item.dueDate == null) {
    return null;
  }
  const parsed = dueLabel({dueDate: item.dueDate, isAllDay: true, status: item.status ?? null, completedAt: null} as Parameters<typeof dueLabel>[0]);
  if (parsed == null) {
    return null;
  }
  return {text: explicitDueText(parsed) ?? parsed.text, overdue: parsed.overdue};
}

export function MyWorkScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const shell = useShellState();
  const online = useIsOnline();
  const [work, setWork] = useState<MyWork | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'offline' | 'error'>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const load = useCallback(async () => {
    const r = await loadMyWork(null);
    if (!mounted.current) {
      return;
    }
    if (r.ok) {
      setWork(r.data);
      setSavedAt(null);
      setStatus('ready');
      void getPersistentStorage().setItem(cacheKey(scope.accountId), JSON.stringify({at: Date.now(), data: r.data})).catch(() => undefined);
      return;
    }
    try {
      const raw = await getPersistentStorage().getItem(cacheKey(scope.accountId));
      const parsed = raw != null ? (JSON.parse(raw) as {at: number; data: unknown}) : null;
      const ok = parsed != null ? MyWorkSchema.safeParse(parsed.data) : null;
      if (parsed != null && ok?.success === true && mounted.current) {
        setWork(ok.data);
        setSavedAt(parsed.at);
      }
    } catch {
      // No usable copy.
    }
    if (mounted.current) {
      setStatus(r.isNetworkError ? 'offline' : 'error');
    }
  }, [scope.accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (work == null) {
    return status === 'loading' ? (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        <SkeletonList rows={6} leading="circle" label="Loading my work" />
      </View>
    ) : (
      <ScreenState kind={status === 'ready' ? 'error' : status} onRetry={() => void load()} />
    );
  }
  const groups = groupMyWork(work, scope.workspaceId);
  const nextItem = pickNextDatedItem(work.items);
  const nextDue = nextItem != null ? formatMyWorkDue(nextItem) : null;

  return (
    <SectionList
      style={{backgroundColor: tokens.canvas}}
      sections={groups.map(g => ({title: g.isActive ? `${g.workspaceName} (current)` : g.workspaceName, data: g.items, workspaceId: g.workspaceId}))}
      keyExtractor={i => i.id}
      ListHeaderComponent={
        <View>
          {savedAt != null && <SyncNotice stale syncedAt={savedAt} offline={!online} />}
          {nextItem != null && (
            <View style={styles.focusWrap}>
              <Pressable
                onPress={() =>
                  openAcrossWorkspaces(
                    {kind: 'task', workspaceId: nextItem.workspace?.id ?? scope.workspaceId, taskId: nextItem.id},
                    scope,
                    shell.phase === 'ready' ? shell.snapshot : null,
                  )
                }
                accessibilityRole="button"
                accessibilityLabel={`Next dated task: ${nextItem.title}${nextDue != null ? `, ${nextDue.text}` : ''}`}
                style={({pressed}) => [
                  styles.focusCard,
                  {
                    backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary,
                    borderColor: nextDue?.overdue ? tokens.semanticDanger : tokens.borderDefault,
                  },
                ]}
              >
                <View style={styles.focusHead}>
                  <View style={styles.focusLabel}>
                    <Icon name={nextDue?.overdue ? 'alert' : 'calendar'} size={14} color={nextDue?.overdue ? tokens.semanticDanger : tokens.brandPrimary} />
                    <Text variant="labelSm" color={nextDue?.overdue ? 'danger' : 'brand'}>
                      Next dated
                    </Text>
                  </View>
                  {nextDue != null && (
                    <Text variant="monoSm" color={nextDue.overdue ? 'danger' : 'secondary'}>
                      {nextDue.text}
                    </Text>
                  )}
                </View>
                <Text variant="headingSm" numberOfLines={2}>
                  {nextItem.title}
                </Text>
                <View style={styles.focusFoot}>
                  {(nextItem.priority === 'URGENT' || nextItem.priority === 'HIGH') && (
                    <View accessible accessibilityLabel={nextItem.priority === 'URGENT' ? 'Urgent priority' : 'High priority'}>
                      <Icon
                        name={nextItem.priority === 'URGENT' ? 'alert' : 'chevron-up'}
                        size={13}
                        color={nextItem.priority === 'URGENT' ? tokens.semanticDanger : tokens.semanticWarning}
                      />
                    </View>
                  )}
                  <Text variant="caption" color="secondary" numberOfLines={1} style={styles.flex}>
                    {[nextItem.workspace?.name, nextItem.project?.name, nextItem.status?.name, nextItem.taskKey].filter(Boolean).join(' · ')}
                  </Text>
                  <Icon name="chevron-right" size={14} color={tokens.textMuted} />
                </View>
              </Pressable>
            </View>
          )}
        </View>
      }
      ListEmptyComponent={<ScreenState kind="empty" message="Nothing is assigned to you right now." />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => {setRefreshing(true); await load(); setRefreshing(false);}} />}
      renderSectionHeader={({section}) => <SectionHeader title={section.title} meta={String(section.data.length)} />}
      renderItem={({item}) => {
        const due = formatMyWorkDue(item);
        const context = [item.project?.name, item.status?.name, item.taskKey].filter(Boolean).join(' · ') || null;
        return (
          <ListRow
            title={item.title}
            subtitle={context}
            leading={
              item.priority === 'URGENT' || item.priority === 'HIGH' ? (
                <View style={styles.priorityLead} accessible accessibilityLabel={item.priority === 'URGENT' ? 'Urgent priority' : 'High priority'}>
                  <Icon
                    name={item.priority === 'URGENT' ? 'alert' : 'chevron-up'}
                    size={16}
                    color={item.priority === 'URGENT' ? tokens.semanticDanger : tokens.semanticWarning}
                  />
                </View>
              ) : undefined
            }
            trailing={
              due != null ? (
                <Text variant="monoSm" color={due.overdue ? 'danger' : 'secondary'}>
                  {due.text}
                </Text>
              ) : item.workspace?.id !== scope.workspaceId && item.workspace?.name != null ? (
                <Text variant="caption" color="muted">
                  {item.workspace.name}
                </Text>
              ) : null
            }
            accessibilityHint={item.workspace?.id !== scope.workspaceId ? `In ${item.workspace?.name ?? 'another workspace'}; opening it asks to switch` : undefined}
            showChevron
            onPress={() => openAcrossWorkspaces({kind: 'task', workspaceId: item.workspace?.id ?? scope.workspaceId, taskId: item.id}, scope, shell.phase === 'ready' ? shell.snapshot : null)}
          />
        );
      }}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.content}
    />
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {
    paddingBottom: 48,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  focusWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.md, paddingBottom: spacing.xs},
  focusCard: {
    padding: spacing.base,
    borderRadius: radius.lg,
    borderWidth: hairlineWidth,
    gap: spacing.xs,
  },
  focusHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  focusLabel: {flexDirection: 'row', alignItems: 'center', gap: 6},
  focusFoot: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingTop: 2},
  priorityLead: {width: 20, alignItems: 'center'},
});
