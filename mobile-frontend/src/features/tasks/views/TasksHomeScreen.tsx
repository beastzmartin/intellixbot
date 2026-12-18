/**
 * Tasks workspace: All Tasks, My Tasks and Created by Me over POST /tasks/query,
 * as a grouped list or a status board. Inbox, Archive, Trash, reviews, templates,
 * saved views and AI creation live in the "More" menu.
 */

import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {SyncNotice} from '../../../components/SyncNotice';
import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {FloatingActionButton} from '../../../design/components/FloatingActionButton';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {TasksStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow} from '../api/schemas';
import {CreateTaskSheet} from '../editor/CreateTaskSheet';
import {BoardView} from '../workspace/BoardView';
import {EMPTY_FILTERS, PRIMARY_SCOPE_TABS, SECONDARY_SCOPE_NAMES, buildQuery, filterChips, summaryFrom, type TaskScopeTab} from '../workspace/logic';
import {DEFAULT_PREFS, loadViewPrefs, saveViewPrefs, type ViewPrefs} from '../workspace/prefs';
import {FilterSheet, QuickActionsSheet} from '../workspace/sheets';
import {TaskListView} from '../workspace/TaskListView';
import {useTaskActions} from '../workspace/useTaskActions';
import {useTaskList} from '../workspace/useTaskList';

import {BulkActionBar, useBulkSelection} from './BulkSelection';

const TABS: ReadonlyArray<{value: TaskScopeTab; label: string}> = [
  {value: 'all', label: 'All Tasks'},
  {value: 'mine', label: 'My Tasks'},
  {value: 'created', label: 'Created by Me'},
];

const SEARCH_DEBOUNCE_MS = 350;

export function TasksHomeScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const [loaded, setLoaded] = useState<{workspaceId: string; prefs: ViewPrefs} | null>(null);

  useEffect(() => {
    if (scope == null) {
      return;
    }
    let alive = true;
    void loadViewPrefs(scope).then(prefs => alive && setLoaded({workspaceId: scope.workspaceId, prefs}));
    return () => {
      alive = false;
    };
  }, [scope]);

  if (scope == null || loaded?.workspaceId !== scope.workspaceId) {
    return (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        <SkeletonList rows={8} leading="circle" label="Loading tasks" />
      </View>
    );
  }
  return <Workspace key={scope.workspaceId} scope={scope} initial={loaded.prefs} />;
}

function Workspace({scope, initial}: {scope: ConfirmedScope; initial: ViewPrefs}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList, 'TasksHome'>>();
  // Organisation views make no sense in a personal workspace; a saved one falls back to My Tasks.
  const [prefs, setPrefs] = useState<ViewPrefs>(() => {
    const merged = {...DEFAULT_PREFS, ...initial};
    const orgOnly = merged.tab === 'team' || merged.tab === 'assigned_by_me';
    return scope.isPersonal && orgOnly ? {...merged, tab: 'mine'} : merged;
  });
  const [searching, setSearching] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState<'filters' | 'menu' | null>(null);
  const [quick, setQuick] = useState<TaskRow | null>(null);
  const [creating, setCreating] = useState(false);
  const route = useRoute<RouteProp<TasksStackParamList, 'TasksHome'>>();

  const canRead = useCapability('tasks.read') === 'allowed';
  const canCreate = useCapability('tasks.create') === 'allowed';
  const canBulk = useCapability('tasks.bulk') === 'allowed';
  const canReviewQueue = useCapability('checklist.reviewQueue') === 'allowed';
  const canTemplates = useCapability('templates.read') === 'allowed';
  const canViews = useCapability('views.read') === 'allowed';
  const canInbox = useCapability('tasks.inbox') === 'allowed';
  const canArchive = useCapability('tasks.archiveView') === 'allowed';
  const canTrash = useCapability('tasks.trashView') === 'allowed';

  const update = useCallback(
    (next: Partial<ViewPrefs>) => {
      setPrefs(prev => {
        const merged = {...prev, ...next};
        void saveViewPrefs(scope, merged);
        return merged;
      });
    },
    [scope],
  );

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchText]);

  const {tab, layout, group, sort, filters} = prefs;
  const body = useMemo(() => buildQuery({tab, filters, search, sort, offset: 0}), [tab, filters, search, sort]);
  const list = useTaskList(scope, body, canRead);
  const openTask = useCallback((taskId: string) => navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId}), [navigation, scope.workspaceId]);
  const actions = useTaskActions(scope, list.refresh, openTask);
  const selection = useBulkSelection();

  const {settle} = actions;
  useEffect(() => {
    settle();
  }, [list.items, settle]);

  const chips = filterChips(filters);
  const summary = summaryFrom(list.counts);
  const filtered = chips.length > 0 || search !== '';
  // Completed / overdue filters ask for exactly those rows, so My Tasks shows them in its groups.
  const personal = tab === 'mine' && filters.completion == null && filters.due == null;

  const selectTab = (value: TaskScopeTab): void => {
    selection.clear();
    update({tab: value});
  };

  // Old "Create with AI" links arrive with `compose`: open New task, where AI lives, then drop the param.
  useEffect(() => {
    if (route.params?.compose === true) {
      if (canCreate) {
        setCreating(true);
      }
      navigation.setParams({compose: undefined});
    }
  }, [route.params?.compose, canCreate, navigation]);

  const secondaryTab = PRIMARY_SCOPE_TABS.includes(tab) ? null : (tab as keyof typeof SECONDARY_SCOPE_NAMES);

  const menuItems = useMemo<ActionMenuItem[]>(() => {
    const viewItem = (value: keyof typeof SECONDARY_SCOPE_NAMES, icon: ActionMenuItem['icon'], detail: string): ActionMenuItem => ({
      key: `scope-${value}`,
      icon,
      label: SECONDARY_SCOPE_NAMES[value],
      detail: tab === value ? 'Showing now' : detail,
      onPress: () => {
        selection.clear();
        update({tab: value});
      },
    });
    const views: ActionMenuItem[] = [viewItem('watching', 'eye', 'Tasks you follow')];
    if (!scope.isPersonal) {
      views.unshift(viewItem('assigned_by_me', 'users', 'Work you handed to others'));
      views.push(viewItem('team', 'building', "Your departments' tasks you can see"));
    }
    const items: ActionMenuItem[] = [
      ...views,
      {
        key: 'layout',
        icon: layout === 'list' ? 'board' : 'list',
        label: layout === 'list' ? 'Switch to Board view' : 'Switch to List view',
        detail: layout === 'list' ? 'Columns by status' : 'Grouped rows',
        onPress: () => {
          selection.clear();
          update({layout: layout === 'list' ? 'board' : 'list'});
        },
      },
    ];
    if (canBulk && layout === 'list') {
      items.push({key: 'bulk', icon: 'check', label: 'Select several tasks', onPress: () => selection.start()});
    }
    if (canInbox) {
      items.push({key: 'inbox', icon: 'inbox', label: 'Inbox', onPress: () => navigation.navigate('TaskInbox')});
    }
    if (canViews) {
      items.push({key: 'views', icon: 'layers', label: 'Saved views', onPress: () => navigation.navigate('SavedViews')});
    }
    if (canTemplates) {
      items.push({key: 'templates', icon: 'list', label: 'Templates', onPress: () => navigation.navigate('TaskTemplates')});
    }
    if (canReviewQueue) {
      items.push({key: 'review', icon: 'check-circle', label: 'Checklist reviews', onPress: () => navigation.navigate('ChecklistReview')});
    }
    if (canArchive) {
      items.push({key: 'archive', icon: 'folder', label: 'Archive', onPress: () => navigation.navigate('TaskArchive')});
    }
    if (canTrash) {
      items.push({key: 'trash', icon: 'trash', label: 'Trash', onPress: () => navigation.navigate('TaskTrash')});
    }
    items.push({key: 'refresh', icon: 'refresh', label: 'Refresh tasks', onPress: list.refresh});
    return items;
  }, [canArchive, canBulk, canInbox, canReviewQueue, canTemplates, canTrash, canViews, layout, list.refresh, navigation, scope.isPersonal, selection, tab, update]);

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={[styles.header, {backgroundColor: tokens.canvas, borderBottomColor: tokens.hairline}]}>
        <View style={styles.headerInner}>
          <Segmented options={TABS} value={tab} onChange={selectTab} accessibilityLabel="Task scope" />
          {secondaryTab != null && (
            <View style={[styles.selectBanner, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]} accessibilityLiveRegion="polite">
              <Icon name="eye" size={16} color={tokens.textSecondary} />
              <Text variant="labelSm" style={styles.flex}>
                Showing: {SECONDARY_SCOPE_NAMES[secondaryTab]}
              </Text>
              <Button label="My Tasks" size="sm" variant="ghost" onPress={() => selectTab('mine')} />
            </View>
          )}
          <View style={styles.toolbar}>
            <View style={styles.summary} accessibilityLiveRegion="polite">
              {summary != null && (
                <View style={styles.summaryRow} accessible accessibilityLabel={`${summary.open} open, ${summary.overdue} overdue, ${summary.completed} completed`}>
                  <Text variant="labelSm" style={styles.num}>
                    {summary.open}
                    <Text variant="labelSm" color="secondary"> open</Text>
                  </Text>
                  {summary.overdue > 0 && (
                    <Text variant="labelSm" color="danger" style={styles.num}>
                      {summary.overdue} overdue
                    </Text>
                  )}
                </View>
              )}
            </View>
            <IconButton
              icon={layout === 'list' ? 'board' : 'list'}
              label={layout === 'list' ? 'Switch to board view' : 'Switch to list view'}
              onPress={() => {
                selection.clear();
                update({layout: layout === 'list' ? 'board' : 'list'});
              }}
            />
            {canViews && (
              <IconButton
                icon="layers"
                label="Saved views"
                onPress={() => navigation.navigate('SavedViews')}
              />
            )}
            {canBulk && layout === 'list' && (
              <IconButton
                icon="list-checks"
                label={selection.active ? 'Done selecting tasks' : 'Select several tasks'}
                active={selection.active}
                onPress={() => (selection.active ? selection.clear() : selection.start())}
              />
            )}
            <IconButton
              icon="search"
              label={searching ? 'Close search' : 'Search tasks'}
              active={searching}
              onPress={() => {
                setSearching(v => !v);
                setSearchText('');
                setSearch('');
              }}
            />
            <IconButton
              icon="filter"
              label={chips.length > 0 ? `Filter and sort (${chips.length} active)` : 'Filter and sort'}
              active={chips.length > 0}
              badge={chips.length > 0}
              onPress={() => setSheet('filters')}
            />
            <IconButton icon="more" label="View and more task options" onPress={() => setSheet('menu')} />
          </View>
          {selection.active && (
            <View style={[styles.selectBanner, {backgroundColor: tokens.selectionSurface, borderColor: tokens.borderDefault}]}>
              <Icon name="list-checks" size={16} color={tokens.brandPrimary} />
              <Text variant="labelSm" color="brand" style={styles.flex}>
                Selection mode · Tap rows to select
              </Text>
              <Button label="Done" size="sm" variant="ghost" onPress={() => selection.clear()} />
            </View>
          )}
          {searching && (
            <SearchField autoFocus value={searchText} onChangeText={setSearchText} placeholder="Search title, ID or label" accessibilityLabel="Search tasks" style={styles.search} />
          )}
          {chips.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {chips.map(c => (
                <Chip key={c.key} label={c.label} onRemove={() => update({filters: c.next})} />
              ))}
            </ScrollView>
          )}
        </View>
      </View>

      {!online && <SyncNotice stale offline syncedAt={null} />}

      {!canRead ? (
        <ScreenState kind="denied" message="You don’t have permission to view tasks in this workspace." />
      ) : layout === 'list' ? (
        <TaskListView
          scope={scope}
          list={list}
          actions={actions}
          group={group}
          personal={personal}
          openFirst={sort === 'OVERDUE_FIRST'}
          filtered={filtered}
          selection={canBulk ? selection : undefined}
          onOpen={openTask}
          onMore={setQuick}
          onClearFilters={() => {
            setSearchText('');
            setSearch('');
            update({filters: EMPTY_FILTERS});
          }}
        />
      ) : (
        <BoardView scope={scope} projectId={filters.project?.id ?? null} list={list} actions={actions} onOpen={openTask} onMove={setQuick} />
      )}

      <BulkActionBar scope={scope} selection={selection} visibleIds={list.items.map(i => i.id)} variant="active" onDone={list.refresh} />

      {actions.notice != null && <Toast message={actions.notice.message} actionLabel={actions.notice.actionLabel} onAction={actions.notice.onAction} />}

      {canCreate && !selection.active && (
        <FloatingActionButton
          icon="plus"
          accessibilityLabel="New task"
          onPress={() => setCreating(true)}
          toastActive={actions.notice != null}
        />
      )}

      {sheet === 'filters' && (
        <FilterSheet
          scope={scope}
          filters={filters}
          group={group}
          sort={sort}
          showAssignee={tab !== 'mine'}
          showGroup={layout === 'list' && !personal}
          onClose={() => setSheet(null)}
          onApply={next => {
            update(next);
            setSheet(null);
          }}
        />
      )}

      <ActionMenuSheet
        visible={sheet === 'menu'}
        title="View & more options"
        items={menuItems}
        onClose={() => setSheet(null)}
      />

      {quick != null && <QuickActionsSheet scope={scope} task={quick} actions={actions} onOpen={openTask} onClose={() => setQuick(null)} />}

      {creating && (
        <CreateTaskSheet
          scope={scope}
          visible
          onClose={() => setCreating(false)}
          onCreated={taskId => {
            setCreating(false);
            list.refresh();
            openTask(taskId);
          }}
          onReviewAiDrafts={prefill => {
            setCreating(false);
            navigation.navigate('AiTaskCreator', {prefill});
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {borderBottomWidth: StyleSheet.hairlineWidth},
  headerInner: {width: '100%', maxWidth: 760, alignSelf: 'center'},
  toolbar: {flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.base, paddingRight: spacing.xs},
  summary: {flex: 1},
  summaryRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  num: {fontVariant: ['tabular-nums']},
  selectBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.base,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
  },
  search: {marginHorizontal: spacing.base, marginBottom: spacing.sm},
  chips: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm, gap: spacing.sm},
});
