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
import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {SyncNotice} from '../../../components/SyncNotice';
import {ActionMenuSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {FloatingActionButton} from '../../../design/components/FloatingActionButton';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {bookmarkProject, fetchProjectSummary, fetchProjects, type ProjectSort, type QuickFilter} from '../api';
import {boardColumns, label, timeline, type Presentation} from '../logic';
import {ProjectListSchema, ProjectSummarySchema, type ProjectRow} from '../schemas';

import {ProjectFormSheet} from './ProjectFormSheet';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Projects'>;
type PrimarySegment = 'active' | 'favorites' | 'all';

const PRIMARY_SEGMENTS: ReadonlyArray<{value: PrimarySegment; label: string}> = [
  {value: 'active', label: 'Active'},
  {value: 'favorites', label: 'Starred'},
  {value: 'all', label: 'All'},
];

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
const PRESENTATIONS: ReadonlyArray<{value: Presentation; label: string}> = [
  {value: 'list', label: 'List'},
  {value: 'board', label: 'Board'},
  {value: 'timeline', label: 'Timeline'},
];

export function ProjectsHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canRead = useCapability('projects.read', scope) === 'allowed';
  const canCreate = useCapability('projects.create', scope) === 'allowed';
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<QuickFilter>('active');
  const [sort, setSort] = useState<ProjectSort>('updatedAt');
  const [view, setView] = useState<Presentation>('list');
  const [showKpiSummary, setShowKpiSummary] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [draftFilter, setDraftFilter] = useState<QuickFilter>('active');
  const [draftSort, setDraftSort] = useState<ProjectSort>('updatedAt');
  const [draftView, setDraftView] = useState<Presentation>('list');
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

  const hasExtraFilters = (filter !== 'active' && filter !== 'favorites' && filter !== 'all') || sort !== 'updatedAt' || view !== 'list';

  const moreItems = useMemo(
    () => [
      {
        key: 'kpi',
        icon: 'chart' as const,
        label: showKpiSummary ? 'Hide KPI summary' : 'Show KPI summary',
        detail: showKpiSummary ? 'Keep portfolio header compact' : 'Active, overdue & due soon metrics',
        onPress: () => setShowKpiSummary(v => !v),
      },
      {
        key: 'refresh',
        icon: 'refresh' as const,
        label: 'Refresh projects',
        onPress: reload,
      },
    ],
    [reload, showKpiSummary],
  );

  if (!canRead) {
    return <ScreenState kind="denied" message="Viewing projects needs the project read permission." />;
  }

  const rows = list.data ?? [];
  const s = summary.data;
  const primaryValue: PrimarySegment = filter === 'favorites' ? 'favorites' : filter === 'all' ? 'all' : 'active';

  const openFilterSheet = (): void => {
    setDraftFilter(filter);
    setDraftSort(sort);
    setDraftView(view);
    setFilterSheetOpen(true);
  };

  const header = (
    <View style={styles.header}>
      <SyncNotice stale={list.stale} syncedAt={list.syncedAt} offline={!online} />
      {showKpiSummary && s != null && (
        <MetricGrid>
          <MetricCard label="Active" value={s.activeProjects} />
          <MetricCard label="Overdue" value={s.overdueProjects} tone={s.overdueProjects > 0 ? 'danger' : 'default'} />
          <MetricCard label="Due soon" value={s.upcomingDeadlines} />
          <MetricCard label="Completed" value={s.completedProjects} hint={`of ${s.totalProjects}`} />
        </MetricGrid>
      )}
      <View style={styles.pad}>
        <View style={styles.searchRow}>
          <View style={styles.flex}>
            <SearchField
              value={search}
              onChangeText={setSearch}
              placeholder="Search projects"
              accessibilityLabel="Search projects"
            />
          </View>
          <IconButton
            icon="filter"
            label="Filter, sort and layout"
            active={hasExtraFilters}
            badge={hasExtraFilters}
            onPress={openFilterSheet}
          />
          <IconButton
            icon="more"
            label="More project options"
            onPress={() => setMoreMenuOpen(true)}
          />
        </View>
        <Segmented
          options={PRIMARY_SEGMENTS}
          value={primaryValue}
          onChange={v => setFilter(v)}
          accessibilityLabel="Project portfolio filter"
        />
        {hasExtraFilters && (
          <View style={styles.activeSummary}>
            {filter !== primaryValue && (
              <Chip label={FILTERS.find(f => f.value === filter)?.label ?? filter} selected onRemove={() => setFilter('active')} />
            )}
            {sort !== 'updatedAt' && (
              <Chip label={`Sort: ${SORTS.find(o => o.value === sort)?.label ?? sort}`} selected onRemove={() => setSort('updatedAt')} />
            )}
            {view !== 'list' && (
              <Chip label={`View: ${PRESENTATIONS.find(p => p.value === view)?.label ?? view}`} selected onRemove={() => setView('list')} />
            )}
          </View>
        )}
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
              <Text variant="bodyMd" numberOfLines={1}>
                {b.row.name}
              </Text>
              <View style={[styles.track, {backgroundColor: tokens.surfaceElevated}]}>
                {b.start != null && b.end != null ? (
                  <View
                    style={[
                      styles.bar,
                      {left: `${Math.round(b.start * 100)}%`, width: `${Math.max(2, Math.round((b.end - b.start) * 100))}%`, backgroundColor: b.overdue ? tokens.semanticDanger : tokens.brandFill},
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
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <FlatList
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.listContent}
        data={[0]}
        keyExtractor={() => 'body'}
        refreshing={list.refreshing}
        onRefresh={reload}
        ListHeaderComponent={header}
        renderItem={body}
      />

      {canCreate && online && (
        <FloatingActionButton
          icon="plus"
          accessibilityLabel="New project"
          onPress={() => setCreating(true)}
        />
      )}

      {filterSheetOpen && (
        <Sheet
          title="Filter & sort projects"
          onClose={() => setFilterSheetOpen(false)}
          footer={
            <View style={styles.sheetFooter}>
              <Button
                label="Reset"
                variant="secondary"
                size="lg"
                onPress={() => {
                  setDraftFilter('active');
                  setDraftSort('updatedAt');
                  setDraftView('list');
                }}
              />
              <Button
                label="Apply"
                size="lg"
                style={styles.flex}
                onPress={() => {
                  setFilter(draftFilter);
                  setSort(draftSort);
                  setView(draftView);
                  setFilterSheetOpen(false);
                }}
              />
            </View>
          }
        >
          <View style={styles.sheetSection}>
            <Text variant="labelSm" color="secondary">
              Status filter
            </Text>
            <View style={styles.chips}>
              {FILTERS.map(f => (
                <Chip key={f.value} label={f.label} selected={draftFilter === f.value} onPress={() => setDraftFilter(f.value)} />
              ))}
            </View>
          </View>
          <View style={styles.sheetSection}>
            <Text variant="labelSm" color="secondary">
              Sort by
            </Text>
            <View style={styles.chips}>
              {SORTS.map(o => (
                <Chip key={o.value} label={o.label} selected={draftSort === o.value} onPress={() => setDraftSort(o.value)} />
              ))}
            </View>
          </View>
          <View style={styles.sheetSection}>
            <Text variant="labelSm" color="secondary">
              Layout
            </Text>
            <Segmented options={PRESENTATIONS} value={draftView} onChange={setDraftView} />
          </View>
        </Sheet>
      )}

      <ActionMenuSheet
        visible={moreMenuOpen}
        title="Projects"
        items={moreItems}
        onClose={() => setMoreMenuOpen(false)}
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
    </View>
  );
}

export function ProjectCard({row, onOpen, onStar, busy}: {row: ProjectRow; onOpen: (id: string) => void; onStar: (r: ProjectRow) => void; busy: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const overdue = row.dueDate != null && Date.parse(row.dueDate) < Date.now() && row.status !== 'COMPLETED';
  const starred = row.isBookmarked === true;
  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <Pressable onPress={() => onOpen(row.id)} accessibilityRole="button" accessibilityLabel={`${row.name}, ${label(row.status)}, ${row.progress}% complete`} style={styles.cardBody}>
        <View style={styles.row}>
          <Text variant="labelMd" style={styles.flex} numberOfLines={1}>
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
      <View style={styles.starWrap}>
        <IconButton
          icon="star"
          label={starred ? `Unstar ${row.name}` : `Star ${row.name}`}
          color={starred ? tokens.semanticWarning : tokens.textMuted}
          disabled={busy}
          onPress={() => onStar(row)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {gap: spacing.xs, paddingTop: spacing.sm},
  pad: {paddingHorizontal: spacing.base, gap: spacing.xs, paddingBottom: spacing.sm},
  searchRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  activeSummary: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  listContent: {paddingBottom: spacing.xl * 3},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  flex: {flex: 1},
  card: {flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, overflow: 'hidden'},
  cardBody: {flex: 1, padding: spacing.sm, gap: 4},
  starWrap: {justifyContent: 'center', paddingRight: spacing.xs},
  column: {gap: spacing.xs, marginBottom: spacing.sm},
  tlRow: {minHeight: 44, gap: 2, paddingVertical: 4},
  track: {height: 14, borderRadius: 7, overflow: 'hidden', justifyContent: 'center'},
  bar: {position: 'absolute', top: 0, bottom: 0, borderRadius: 7},
  sheetSection: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm, gap: spacing.sm},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  sheetFooter: {flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
});
