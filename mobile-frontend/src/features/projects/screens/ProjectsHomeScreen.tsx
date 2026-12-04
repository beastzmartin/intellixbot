/**
 * Project portfolio (repo unit 12). Workspace → Projects.
 *
 * Summary (GET …/projects/summary), search, quick filters, sort and bookmarks
 * (GET …/projects with ProjectListQueryDto names), shown as a list, a board
 * by status or a timeline from the server's start / due dates. Offline, the
 * last portfolio answer for this scope is shown and labelled stale. Creating
 * a project opens ProjectFormSheet (template-aware).
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {FlatList, Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {bookmarkProject, fetchProjectSummary, fetchProjects, type ProjectSort, type QuickFilter} from '../api';
import {boardColumns, label, timeline, type Presentation} from '../logic';
import {ProjectListSchema, ProjectSummarySchema, type ProjectRow} from '../schemas';

import {ProjectFormSheet} from './ProjectFormSheet';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Projects'>;

const FILTERS: ReadonlyArray<{value: QuickFilter; label: string}> = [
  {value: 'all', label: 'All'},
  {value: 'my', label: 'Mine'},
  {value: 'active', label: 'Active'},
  {value: 'overdue', label: 'Overdue'},
  {value: 'favorites', label: 'Starred'},
  {value: 'completed', label: 'Done'},
  {value: 'archived', label: 'Archived'},
];
const SORTS: ReadonlyArray<{value: ProjectSort; label: string}> = [
  {value: 'updatedAt', label: 'Recent'},
  {value: 'dueDate', label: 'Due'},
  {value: 'name', label: 'Name'},
  {value: 'progress', label: 'Progress'},
];

export function ProjectsHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canRead = useCapability('projects.read', scope) === 'allowed';
  const canCreate = useCapability('projects.create', scope) === 'allowed';
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<QuickFilter>('all');
  const [sort, setSort] = useState<ProjectSort>('updatedAt');
  const [view, setView] = useState<Presentation>('list');
  const [creating, setCreating] = useState(false);
  const [starring, setStarring] = useState<string | null>(null);
  const q = search.trim();

  const summary = useCachedScopedQuery({
    scope,
    key: ['projects-summary'],
    enabled: canRead,
    namespace: 'projects-summary',
    schema: ProjectSummarySchema,
    load: useCallback((signal: AbortSignal) => fetchProjectSummary(scope, signal), [scope]),
  });
  const list = useCachedScopedQuery({
    scope,
    key: ['projects', filter, sort, q],
    enabled: canRead,
    namespace: `projects:${filter}:${sort}:${q}`,
    schema: ProjectListSchema,
    load: useCallback(
      (signal: AbortSignal) =>
        fetchProjects(scope, {quickFilter: filter, sortBy: sort, sortDirection: sort === 'name' || sort === 'dueDate' ? 'asc' : 'desc', includeArchived: filter === 'archived', ...(q !== '' ? {search: q} : {})}, signal),
      [scope, filter, sort, q],
    ),
  });

  const reload = useCallback(() => {
    invalidateScoped(['projects'], scope);
    invalidateScoped(['projects-summary'], scope);
    list.refresh();
    summary.refresh();
  }, [scope, list, summary]);

  const star = async (row: ProjectRow): Promise<void> => {
    if (starring != null) {
      return;
    }
    setStarring(row.id);
    try {
      await bookmarkProject(scope, row.id, row.isBookmarked !== true);
      reload();
    } finally {
      setStarring(null);
    }
  };

  const open = (id: string): void => navigation.navigate('ProjectDetail', {projectId: id, workspaceId: scope.workspaceId});

  if (!canRead) {
    return <ScreenState kind="denied" message="Viewing projects needs the project read permission." />;
  }

  const rows = list.data ?? [];
  const s = summary.data;

  const header = (
    <View style={styles.header}>
      <SyncNotice stale={list.stale} syncedAt={list.syncedAt} offline={!online} />
      {s != null && (
        <MetricGrid>
          <MetricCard label="Active" value={s.activeProjects} />
          <MetricCard label="Overdue" value={s.overdueProjects} tone={s.overdueProjects > 0 ? 'danger' : 'default'} />
          <MetricCard label="Due soon" value={s.upcomingDeadlines} />
          <MetricCard label="Completed" value={s.completedProjects} hint={`of ${s.totalProjects}`} />
        </MetricGrid>
      )}
      <View style={styles.pad}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search projects"
          placeholderTextColor={tokens.textDisabled}
          accessibilityLabel="Search projects"
          style={[styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {FILTERS.map(f => (
            <Chip key={f.value} label={f.label} on={filter === f.value} onPress={() => setFilter(f.value)} />
          ))}
        </ScrollView>
        <View style={styles.row}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {SORTS.map(o => (
              <Chip key={o.value} label={`Sort: ${o.label}`} on={sort === o.value} onPress={() => setSort(o.value)} />
            ))}
          </ScrollView>
        </View>
        <Segmented
          options={[
            {value: 'list', label: 'List'},
            {value: 'board', label: 'Board'},
            {value: 'timeline', label: 'Timeline'},
          ]}
          value={view}
          onChange={setView}
        />
        {canCreate && <Button label="New project" size="sm" disabled={!online} onPress={() => setCreating(true)} />}
      </View>
    </View>
  );

  const body = (): React.JSX.Element => {
    if (list.data == null) {
      return list.status === 'loading' ? <ScreenState kind="loading" /> : <ScreenState kind={list.status === 'denied' ? 'denied' : list.status === 'offline' ? 'offline' : 'error'} message={list.error} onRetry={reload} />;
    }
    if (rows.length === 0) {
      return <ScreenState kind={q !== '' ? 'empty-search' : 'empty'} message={filter === 'favorites' ? 'Star projects to find them here.' : 'No projects here yet.'} />;
    }
    if (view === 'board') {
      return (
        <View style={styles.pad}>
          {boardColumns(rows).map(c => (
            <View key={c.key} style={styles.column}>
              <Text variant="labelSm">
                {c.label} ({c.rows.length})
              </Text>
              {c.rows.map(r => (
                <ProjectCard key={r.id} row={r} onOpen={open} onStar={star} busy={starring === r.id} />
              ))}
            </View>
          ))}
        </View>
      );
    }
    if (view === 'timeline') {
      const t = timeline(rows);
      return (
        <View style={styles.pad}>
          <Text variant="bodySm" color="muted">
            {new Date(t.from).toLocaleDateString()} → {new Date(t.to).toLocaleDateString()}
          </Text>
          {t.bars.map(b => (
            <Pressable key={b.row.id} onPress={() => open(b.row.id)} accessibilityRole="button" accessibilityLabel={`${b.row.name}${b.row.dueDate != null ? `, due ${b.row.dueDate.slice(0, 10)}` : ', no dates'}${b.overdue ? ', overdue' : ''}`} style={styles.tlRow}>
              <Text numberOfLines={1}>{b.row.name}</Text>
              <View style={[styles.track, {backgroundColor: tokens.surfaceElevated}]}>
                {b.start != null && b.end != null ? (
                  <View
                    style={[
                      styles.bar,
                      {left: `${Math.round(b.start * 100)}%`, width: `${Math.max(2, Math.round((b.end - b.start) * 100))}%`, backgroundColor: b.overdue ? tokens.semanticDanger : tokens.brandPrimary},
                    ]}
                  />
                ) : (
                  <Text variant="bodySm" color="muted">
                    No dates
                  </Text>
                )}
              </View>
            </Pressable>
          ))}
        </View>
      );
    }
    return (
      <View style={styles.pad}>
        {rows.map(r => (
          <ProjectCard key={r.id} row={r} onOpen={open} onStar={star} busy={starring === r.id} />
        ))}
      </View>
    );
  };

  return (
    <>
      <FlatList
        style={{backgroundColor: tokens.canvas}}
        data={[0]}
        keyExtractor={() => 'body'}
        refreshing={list.refreshing}
        onRefresh={reload}
        ListHeaderComponent={header}
        renderItem={body}
      />
      {creating && (
        <ProjectFormSheet
          scope={scope}
          project={null}
          onClose={() => setCreating(false)}
          onSaved={id => {
            setCreating(false);
            reload();
            if (id != null) {
              open(id);
            }
          }}
        />
      )}
    </>
  );
}

function Chip({label: text, on, onPress}: {label: string; on: boolean; onPress: () => void}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{selected: on}} style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]}>
      <Text variant="bodySm" color={on ? 'onBrand' : 'secondary'}>
        {text}
      </Text>
    </Pressable>
  );
}

export function ProjectCard({row, onOpen, onStar, busy}: {row: ProjectRow; onOpen: (id: string) => void; onStar: (r: ProjectRow) => void; busy: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const overdue = row.dueDate != null && Date.parse(row.dueDate) < Date.now() && row.status !== 'COMPLETED';
  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <Pressable onPress={() => onOpen(row.id)} accessibilityRole="button" accessibilityLabel={`${row.name}, ${label(row.status)}, ${row.progress}% complete`} style={styles.cardBody}>
        <View style={styles.row}>
          <Text style={styles.flex} numberOfLines={1}>
            {row.name}
          </Text>
          <StatusTag label={label(row.status)} semantic={row.status === 'COMPLETED' ? 'success' : row.status === 'ON_HOLD' ? 'warning' : 'neutral'} />
        </View>
        <ProgressBar value={row.progress} max={100} valueLabel={`${row.progress}%`} tone={overdue ? 'danger' : 'brand'} />
        <Text variant="bodySm" color={overdue ? 'danger' : 'muted'}>
          {[row.identifierPrefix, row.dueDate != null ? `due ${row.dueDate.slice(0, 10)}` : null, row.taskCount != null ? `${row.taskCount} tasks` : null, row.nextMilestone != null ? `next: ${row.nextMilestone.title}` : null]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </Pressable>
      <Pressable onPress={() => onStar(row)} disabled={busy} accessibilityRole="button" accessibilityState={{selected: row.isBookmarked === true}} accessibilityLabel={row.isBookmarked === true ? `Unstar ${row.name}` : `Star ${row.name}`} style={styles.star}>
        <Text variant="bodySm" color={row.isBookmarked === true ? 'brand' : 'muted'}>
          {row.isBookmarked === true ? 'Starred' : 'Star'}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {gap: spacing.xs, paddingTop: spacing.sm},
  pad: {paddingHorizontal: spacing.base, gap: spacing.xs, paddingBottom: spacing.sm},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  chips: {gap: spacing.xs, paddingVertical: 4},
  chip: {minHeight: 36, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: spacing.sm, justifyContent: 'center'},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  flex: {flex: 1},
  card: {flexDirection: 'row', borderWidth: 0.5, borderRadius: radius.md, overflow: 'hidden'},
  cardBody: {flex: 1, padding: spacing.sm, gap: 4},
  star: {minWidth: 56, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  column: {gap: spacing.xs, marginBottom: spacing.sm},
  tlRow: {minHeight: 44, gap: 2, paddingVertical: 4},
  track: {height: 14, borderRadius: 7, overflow: 'hidden', justifyContent: 'center'},
  bar: {position: 'absolute', top: 0, bottom: 0, borderRadius: 7},
});
