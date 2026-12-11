/**
 * Virtualised, grouped task list. Groups reflect the rows loaded so far; a
 * "+" after a count says more pages exist.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, LayoutAnimation, Pressable, RefreshControl, SectionList, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Icon, type IconName} from '../../../design/components/Icon';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useReducedMotion} from '../../../navigation/useReducedMotion';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow} from '../api/schemas';
import type {BulkSelectionState} from '../views/BulkSelection';
import {TaskRowItem} from '../views/TaskRowItem';

import {queryTaskPage} from './api';
import {groupTasks, isClosed, scopeBody, todayProgress, type GroupKey, type TaskGroup} from './logic';
import type {useTaskActions} from './useTaskActions';
import type {useTaskList} from './useTaskList';

type List = ReturnType<typeof useTaskList>;
type Actions = ReturnType<typeof useTaskActions>;

interface Section extends TaskGroup {
  collapsed: boolean;
  count: string;
  data: TaskRow[];
}

interface Props {
  scope: ConfirmedScope;
  list: List;
  actions: Actions;
  group: GroupKey;
  /** My Tasks: due-date groups, completed work in its own collapsed section, today's progress. */
  personal: boolean;
  /** The server sorts open tasks first, so paging can stop at the first closed row. */
  openFirst: boolean;
  filtered: boolean;
  selection: BulkSelectionState | undefined;
  onOpen: (taskId: string) => void;
  onMore: (task: TaskRow) => void;
  onClearFilters: () => void;
}

function sectionIconName(key: string): IconName {
  switch (key) {
    case 'overdue':
      return 'alert';
    case 'today':
      return 'calendar';
    case 'upcoming':
      return 'clock';
    case 'completed':
      return 'check-circle';
    default:
      return 'list';
  }
}

export function TaskListView({scope, list, actions, group, personal, openFirst, filtered, selection, onOpen, onMore, onClearFilters}: Props): React.JSX.Element {
  const tokens = useTheme();
  const reduced = useReducedMotion();
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  const reachedClosed = personal && openFirst && list.items.some(isClosed);
  const canLoadMore = list.hasMore && !reachedClosed;

  const rows = useMemo(() => {
    const withStatus = list.items.map(t => {
      const status = actions.statusOverride[t.id];
      return status != null ? {...t, status, statusId: status.id} : t;
    });
    return personal ? withStatus.filter(t => !isClosed(t)) : withStatus;
  }, [list.items, actions.statusOverride, personal]);

  const sections: Section[] = useMemo(
    () =>
      groupTasks(rows, personal ? 'due' : group).map(g => {
        const collapsed = toggled[g.key] ?? g.closed;
        return {...g, collapsed, count: `${g.tasks.length}${canLoadMore ? '+' : ''}`, data: collapsed ? [] : g.tasks};
      }),
    [rows, personal, group, toggled, canLoadMore],
  );

  const toggleSection = useCallback(
    (key: string, collapsed: boolean) => {
      if (!reduced) {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      }
      setToggled(m => ({...m, [key]: !collapsed}));
    },
    [reduced],
  );

  const renderRow = useCallback(
    (task: TaskRow): React.JSX.Element => {
      const done = actions.doneOverride[task.id];
      return (
        <TaskRowItem
          task={task}
          done={done}
          onPress={onOpen}
          showStatus={personal || group !== 'status'}
          showProject={personal || group !== 'project'}
          onToggleDone={actions.canToggle(task, done) ? t => actions.toggle(t, done ?? isClosed(t)) : undefined}
          onMore={actions.canUpdate ? onMore : undefined}
          selection={selection != null ? {active: selection.active, selected: selection.selected.has(task.id), onToggle: selection.toggle, onStart: selection.start} : undefined}
        />
      );
    },
    [actions, onOpen, onMore, personal, group, selection],
  );

  if (list.status === 'loading' || list.status === 'disabled') {
    return <SkeletonList rows={8} leading="circle" label="Loading tasks" />;
  }
  if (list.status !== 'ready' && list.items.length === 0) {
    return <ScreenState kind={list.status} message={list.error} onRetry={list.refresh} />;
  }

  return (
    <SectionList
      sections={sections}
      keyExtractor={t => t.id}
      stickySectionHeadersEnabled
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={styles.content}
      initialNumToRender={14}
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={tokens.textMuted} />}
      onEndReachedThreshold={0.4}
      onEndReached={() => canLoadMore && list.loadMore()}
      renderItem={({item}) => renderRow(item)}
      renderSectionHeader={({section}) => (
        <Pressable
          onPress={() => toggleSection(section.key, section.collapsed)}
          accessibilityRole="button"
          accessibilityState={{expanded: !section.collapsed}}
          accessibilityLabel={`${section.title}, ${section.tasks.length} tasks`}
          style={[styles.section, {backgroundColor: tokens.canvas, borderBottomColor: tokens.hairline}]}
        >
          <View style={styles.chevron}>
            <Icon name={section.collapsed ? 'chevron-right' : 'chevron-down'} color={tokens.textMuted} size={16} />
          </View>
          <Icon
            name={sectionIconName(section.key)}
            color={section.key === 'overdue' ? tokens.semanticDanger : section.key === 'today' ? tokens.brandPrimary : tokens.textSecondary}
            size={14}
          />
          <Text variant="labelSm" color={section.key === 'overdue' ? 'danger' : 'primary'} style={styles.sectionTitle}>
            {section.title}
          </Text>
          <View style={[styles.countPill, {backgroundColor: section.key === 'overdue' ? tokens.semanticDangerSurface : tokens.surfaceSecondary}]}>
            <Text variant="monoSm" color={section.key === 'overdue' ? 'danger' : 'muted'}>
              {section.count}
            </Text>
          </View>
        </Pressable>
      )}
      ListHeaderComponent={personal && !filtered ? <TodayProgress scope={scope} version={list.items} /> : null}
      ListEmptyComponent={
        personal && !filtered ? (
          <ScreenState kind="empty" message="No open tasks are assigned to you." />
        ) : filtered ? (
          <View>
            <ScreenState kind="empty-search" message="No tasks match this search and these filters." />
            <View style={styles.centered}>
              <Button label="Clear search and filters" variant="secondary" onPress={onClearFilters} />
            </View>
          </View>
        ) : (
          <ScreenState kind="empty" message="Tasks you create or receive appear here." />
        )
      }
      ListFooterComponent={
        <View>
          {list.loadingMore && <ActivityIndicator style={styles.more} color={tokens.textMuted} />}
          {list.error != null && !list.loadingMore && (
            <View style={styles.centered}>
              <Text variant="bodySm" color="secondary">
                {list.error}
              </Text>
              <Button label="Try again" variant="ghost" onPress={canLoadMore ? list.loadMore : list.refresh} />
            </View>
          )}
          {personal && !filtered && <CompletedSection scope={scope} version={list.items} renderRow={renderRow} />}
        </View>
      }
    />
  );
}

/** "3 of 7 done today", from two server counts: completed today and still due today. */
function TodayProgress({scope, version}: {scope: ConfirmedScope; version: unknown}): React.JSX.Element | null {
  const tokens = useTheme();
  const [value, setValue] = useState<ReturnType<typeof todayProgress>>(null);
  useEffect(() => {
    let alive = true;
    const base = {...scopeBody('mine'), limit: 1, includeCounts: false};
    void Promise.all([queryTaskPage(scope, {...base, presetKey: 'COMPLETED_TODAY'}), queryTaskPage(scope, {...base, presetKey: 'DUE_TODAY'})]).then(([done, due]) => {
      if (alive && done?.ok === true && due?.ok === true) {
        setValue(todayProgress(done.data.meta.total, due.data.meta.total));
      }
    });
    return () => {
      alive = false;
    };
  }, [scope, version]);

  if (value == null) {
    return null;
  }
  return (
    <View style={[styles.progress, {backgroundColor: tokens.surfaceSecondary, borderBottomColor: tokens.hairline}]} accessible accessibilityRole="progressbar" accessibilityLabel={`${value.done} of ${value.total} tasks done today`}>
      <View style={styles.progressHead}>
        <View style={styles.progressTitleRow}>
          <Icon name="calendar" size={14} color={tokens.brandPrimary} />
          <Text variant="labelSm">Today</Text>
        </View>
        <Text variant="monoSm" color="secondary">
          {value.done} of {value.total} done
        </Text>
      </View>
      <View style={[styles.track, {backgroundColor: tokens.chartTrack}]}>
        <View style={[styles.fill, {backgroundColor: tokens.brandFill, width: `${Math.round(value.ratio * 100)}%`}]} />
      </View>
    </View>
  );
}

/** Recently completed work, read only when the section is opened. */
function CompletedSection({scope, version, renderRow}: {scope: ConfirmedScope; version: unknown; renderRow: (t: TaskRow) => React.JSX.Element}): React.JSX.Element {
  const tokens = useTheme();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{rows: TaskRow[]; total: number} | 'loading' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    // Closed: one row is enough for the count.
    void queryTaskPage(scope, {...scopeBody('mine'), statusFilter: 'COMPLETED', sortBy: 'RECENTLY_COMPLETED', limit: open ? 30 : 1, includeCounts: false}).then(r => {
      if (alive && r != null) {
        setState(r.ok ? {rows: r.data.data, total: r.data.meta.total} : 'error');
      }
    });
    return () => {
      alive = false;
    };
  }, [scope, open, version, attempt]);

  const total = typeof state === 'object' ? state.total : null;
  return (
    <View>
      <Pressable
        onPress={() => setOpen(v => !v)}
        accessibilityRole="button"
        accessibilityState={{expanded: open}}
        accessibilityLabel={total != null ? `Completed, ${total} tasks` : 'Completed'}
        style={[styles.section, {backgroundColor: tokens.canvas, borderBottomColor: tokens.hairline}]}
      >
        <View style={styles.chevron}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} color={tokens.textMuted} size={16} />
        </View>
        <Icon name="check-circle" color={tokens.semanticSuccess} size={14} />
        <Text variant="labelSm" style={styles.sectionTitle}>
          Completed
        </Text>
        {total != null && (
          <View style={[styles.countPill, {backgroundColor: tokens.surfaceSecondary}]}>
            <Text variant="monoSm" color="muted">
              {total}
            </Text>
          </View>
        )}
      </Pressable>
      {open && state === 'loading' && <ActivityIndicator style={styles.more} color={tokens.textMuted} />}
      {open && state === 'error' && (
        <View style={styles.centered}>
          <Button label="Could not load completed tasks. Try again" variant="ghost" onPress={() => setAttempt(a => a + 1)} />
        </View>
      )}
      {open && typeof state === 'object' && state.rows.map(t => <React.Fragment key={t.id}>{renderRow(t)}</React.Fragment>)}
      {open && typeof state === 'object' && state.total > state.rows.length && state.rows.length > 1 && (
        <Text variant="caption" color="muted" style={styles.note}>
          Showing the {state.rows.length} most recent
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: 96, flexGrow: 1, width: '100%', maxWidth: 760, alignSelf: 'center'},
  section: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: sizes.touch, paddingLeft: spacing.xs, paddingRight: spacing.base, borderBottomWidth: hairlineWidth},
  chevron: {width: 36, alignItems: 'center'},
  sectionTitle: {flex: 1},
  countPill: {paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.sm},
  centered: {alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.sm},
  more: {marginVertical: spacing.base},
  progress: {paddingHorizontal: spacing.base, paddingVertical: spacing.md, gap: spacing.sm, borderBottomWidth: hairlineWidth},
  progressHead: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  progressTitleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  track: {height: 6, borderRadius: radius.full, overflow: 'hidden'},
  fill: {height: 6, borderRadius: radius.full},
  note: {textAlign: 'center', paddingVertical: spacing.sm},
});
