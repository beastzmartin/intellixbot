/**
 * Repo unit 14 — My Work across workspaces (GET /me/my-work). Each row names
 * its workspace; opening a row from another workspace asks before switching
 * (openAcrossWorkspaces). Offline, the last answer is shown, labelled.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {RefreshControl, SectionList, StyleSheet} from 'react-native';

import {SyncNotice} from '../../../components/SyncNotice';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {useTheme} from '../../../design/theme';
import {ACCOUNT_DATA_PREFIXES} from '../../../infrastructure/offline/cacheStore';
import {getPersistentStorage} from '../../../infrastructure/offline/storageAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope, useShellState} from '../../workspaces';
import {openAcrossWorkspaces} from '../../workspaces/openAcrossWorkspaces';
import {loadMyWork} from '../api';
import {groupMyWork} from '../logic';
import {MyWorkSchema, type MyWork} from '../schemas';

/** Account-level cache (not workspace-scoped): keyed by account only. */
const cacheKey = (accountId: string): string => `${ACCOUNT_DATA_PREFIXES.myWork}${accountId}`;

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
    return status === 'loading' ? <ScreenState kind="loading" /> : <ScreenState kind={status === 'ready' ? 'error' : status} onRetry={() => void load()} />;
  }
  const groups = groupMyWork(work, scope.workspaceId);
  return (
    <SectionList
      style={{backgroundColor: tokens.canvas}}
      sections={groups.map(g => ({title: g.isActive ? `${g.workspaceName} (current)` : g.workspaceName, data: g.items, workspaceId: g.workspaceId}))}
      keyExtractor={i => i.id}
      ListHeaderComponent={savedAt != null ? <SyncNotice stale syncedAt={savedAt} offline={!online} /> : null}
      ListEmptyComponent={<ScreenState kind="empty" message="Nothing is assigned to you right now." />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => {setRefreshing(true); await load(); setRefreshing(false);}} />}
      renderSectionHeader={({section}) => <SectionHeader title={section.title} meta={String(section.data.length)} />}
      renderItem={({item}) => (
        <ListRow
          title={item.title}
          subtitle={[item.taskKey, item.status?.name, item.project?.name, item.dueDate != null ? `due ${new Date(item.dueDate).toLocaleDateString()}` : null].filter(Boolean).join(' · ') || null}
          meta={item.workspace?.id !== scope.workspaceId ? item.workspace?.name ?? null : null}
          accessibilityHint={item.workspace?.id !== scope.workspaceId ? `In ${item.workspace?.name ?? 'another workspace'}; opening it asks to switch` : undefined}
          showChevron
          onPress={() => openAcrossWorkspaces({kind: 'task', workspaceId: item.workspace?.id ?? scope.workspaceId, taskId: item.id}, scope, shell.phase === 'ready' ? shell.snapshot : null)}
        />
      )}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.content}
    />
  );
}

const styles = StyleSheet.create({content: {paddingBottom: 48}});
