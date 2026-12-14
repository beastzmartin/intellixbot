/**
 * Repo unit 14 — workspace search (GET /search?workspaceId&q), reached from
 * the Workspace home and `atmp://search?q=…`.
 *
 * - 300 ms debounce; each keystroke aborts the request in flight; answers for
 *   an older query, or after a workspace switch, are dropped (SearchRunner +
 *   scopedRead epoch check).
 * - Results are grouped (tasks, projects, lists, ideas, people, departments,
 *   clients, files). Rows with an in-app screen open it; a deleted or revoked
 *   entity lands on that screen's own not-found / denied state.
 * - Recent searches stay on this device per account and workspace; emails,
 *   phone numbers, codes and token-like input are never stored.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, SectionList, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import type {IconName} from '../../../design/components/Icon';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {getPersistentStorage} from '../../../infrastructure/offline/storageAdapter';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope, useShellState} from '../../workspaces';
import {openAcrossWorkspaces} from '../../workspaces/openAcrossWorkspaces';
import {searchWorkspace} from '../api';
import {RecentSearches, SEARCH_GROUP_LABELS, SearchRunner, searchRows, type SearchGroup, type SearchRow, type SearchStatus} from '../logic';
import type {SearchResults} from '../schemas';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Search'>;

const recent = new RecentSearches(getPersistentStorage());

const GROUP_ICONS: Readonly<Record<SearchGroup, IconName>> = {
  tasks: 'check-circle',
  projects: 'folder',
  taskLists: 'list-checks',
  ideas: 'sparkles',
  employees: 'users',
  departments: 'building',
  clients: 'briefcase',
  files: 'file-text',
};

export function SearchScreen({route}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const shell = useShellState();
  const canSearch = useCapability('search.read', scope) === 'allowed';
  const [text, setText] = useState(route.params?.q ?? '');
  const [groupFilter, setGroupFilter] = useState<SearchGroup | 'all'>('all');
  const [state, setState] = useState<{query: string; status: SearchStatus; data: SearchResults | null; message: string | null}>({query: '', status: 'idle', data: null, message: null});
  const [recents, setRecents] = useState<string[]>([]);
  const runner = useRef<SearchRunner<SearchResults> | null>(null);

  useEffect(() => {
    if (!canSearch) {
      runner.current?.dispose();
      runner.current = null;
      return;
    }
    const r = new SearchRunner<SearchResults>(
      async (q, signal) => {
        const res = await searchWorkspace(scope, q, signal);
        if (res == null) {
          return null;
        }
        return res.ok ? {ok: true, data: res.data} : {ok: false, message: res.isNetworkError ? 'You are offline. Search needs a connection.' : res.problem.detail ?? 'Search failed.'};
      },
      setState,
    );
    runner.current = r;
    return () => r.dispose();
  }, [canSearch, scope]);

  useEffect(() => {
    if (!canSearch) {
      setRecents([]);
      return;
    }
    void recent.list(scope.accountId, scope.workspaceId).then(setRecents);
  }, [canSearch, scope.accountId, scope.workspaceId]);

  useEffect(() => {
    if (!canSearch) {
      return;
    }
    runner.current?.update(text);
  }, [canSearch, text]);

  const sections = useMemo(() => {
    if (state.data == null) {
      return [];
    }
    const rows = searchRows(state.data, scope.workspaceId);
    const byGroup = new Map<SearchGroup, SearchRow[]>();
    for (const row of rows) {
      byGroup.set(row.group, [...(byGroup.get(row.group) ?? []), row]);
    }
    return [...byGroup.entries()].map(([group, data]) => ({
      group,
      title: SEARCH_GROUP_LABELS[group],
      data,
    }));
  }, [state.data, scope.workspaceId]);

  const visibleSections = useMemo(
    () => (groupFilter === 'all' ? sections : sections.filter(s => s.group === groupFilter)),
    [groupFilter, sections],
  );

  useEffect(() => {
    if (groupFilter !== 'all' && !sections.some(s => s.group === groupFilter)) {
      setGroupFilter('all');
    }
  }, [groupFilter, sections]);

  const open = (row: SearchRow): void => {
    void recent.add(scope.accountId, scope.workspaceId, state.query).then(setRecents);
    openAcrossWorkspaces(row.target, scope, shell.phase === 'ready' ? shell.snapshot : null);
  };

  const totalCount = sections.reduce((n, s) => n + s.data.length, 0);

  if (!canSearch) {
    return <ScreenState kind="denied" message="Search is not available for your role in this workspace." />;
  }

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={styles.column}>
        <View style={styles.searchWrap}>
          <SearchField
            value={text}
            onChangeText={setText}
            autoFocus
            placeholder={`Search ${scope.workspaceName}`}
            accessibilityLabel={`Search ${scope.workspaceName}`}
          />
        </View>
        <Text variant="caption" color="muted" style={styles.pad} accessibilityLiveRegion="polite">
          {state.status === 'loading' ? 'Searching…' : state.status === 'ready' ? `${totalCount} results in ${scope.workspaceName}` : `Searches ${scope.workspaceName} only.`}
        </Text>
        {state.status === 'ready' && sections.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipStrip}>
            <Chip label="All" count={totalCount} selected={groupFilter === 'all'} onPress={() => setGroupFilter('all')} />
            {sections.map(s => (
              <Chip
                key={s.group}
                label={s.title}
                count={s.data.length}
                selected={groupFilter === s.group}
                onPress={() => setGroupFilter(prev => (prev === s.group ? 'all' : s.group))}
              />
            ))}
          </ScrollView>
        )}
      </View>
      {state.status === 'loading' && sections.length === 0 && (
        <View style={styles.column}>
          <SkeletonList rows={4} leading="square" label="Searching workspace" />
        </View>
      )}
      {state.status === 'idle' && recents.length > 0 && (
        <View style={styles.column}>
          <SectionHeader title="Recent" />
          {recents.map(q => (
            <ListRow key={q} icon="clock" title={q} onPress={() => setText(q)} accessibilityHint="Search again" />
          ))}
          <Button label="Clear recent searches" size="sm" variant="ghost" style={styles.pad} onPress={() => void recent.clear(scope.accountId, scope.workspaceId).then(() => setRecents([]))} />
        </View>
      )}
      {state.status === 'error' && <ScreenState kind="error" message={state.message} onRetry={() => runner.current?.update(text)} />}
      {state.status === 'ready' && sections.length === 0 && <ScreenState kind="empty-search" message={`Nothing matches “${state.query}”.`} />}
      {state.status === 'ready' && visibleSections.length > 0 && (
        <SectionList
          sections={visibleSections}
          keyExtractor={r => `${r.group}:${r.id}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          renderSectionHeader={({section}) => <SectionHeader title={section.title} meta={String(section.data.length)} />}
          renderItem={({item}) => (
            <ListRow
              icon={GROUP_ICONS[item.group]}
              title={item.title}
              subtitle={item.detail}
              showChevron={item.target != null}
              onPress={item.target != null ? () => open(item) : undefined}
            />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  listContent: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', paddingBottom: spacing['2xl']},
  searchWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.base},
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  chipStrip: {paddingHorizontal: spacing.base, paddingBottom: spacing.xs, gap: spacing.xs},
});
