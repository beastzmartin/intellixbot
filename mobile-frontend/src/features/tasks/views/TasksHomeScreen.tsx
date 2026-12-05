/**
 * Tasks workspace: All Tasks, My Tasks and Created by Me over POST /tasks/query,
 * as a grouped list or a status board. Inbox, Archive, Trash, reviews, templates,
 * saved views and AI creation live in the "More" menu.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {SyncNotice} from '../../../components/SyncNotice';
import {Chip} from '../../../design/components/Chip';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Text} from '../../../design/components/Text';
import {floatingShadow, sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {TasksStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow} from '../api/schemas';
import {CreateTaskSheet} from '../editor/CreateTaskSheet';
import {BoardView} from '../workspace/BoardView';
import {EMPTY_FILTERS, buildQuery, filterChips, summaryFrom, type TaskScopeTab} from '../workspace/logic';
import {DEFAULT_PREFS, loadViewPrefs, saveViewPrefs, type ViewPrefs} from '../workspace/prefs';
import {FilterSheet, QuickActionsSheet} from '../workspace/sheets';
import {TaskListView} from '../workspace/TaskListView';
import {Icon, IconButton, Sheet, SheetRow, Skeleton, Toast} from '../workspace/ui';
import {useTaskActions} from '../workspace/useTaskActions';
import {useTaskList} from '../workspace/useTaskList';

import {ArchiveView} from './ArchiveView';
import {BulkActionBar, useBulkSelection} from './BulkSelection';
import {InboxView} from './InboxView';
import {TrashView} from './TrashView';

const TABS: ReadonlyArray<{value: TaskScopeTab; label: string}> = [
  {value: 'all', label: 'All Tasks'},
  {value: 'mine', label: 'My Tasks'},
  {value: 'created', label: 'Created by Me'},
];

type Other = 'inbox' | 'archive' | 'trash';
const OTHER_TITLES: Record<Other, string> = {inbox: 'Inbox', archive: 'Archive', trash: 'Trash'};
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
        <Skeleton />
      </View>
    );
  }
  return <Workspace key={scope.workspaceId} scope={scope} initial={loaded.prefs} />;
}

function Workspace({scope, initial}: {scope: ConfirmedScope; initial: ViewPrefs}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList, 'TasksHome'>>();
  const [prefs, setPrefs] = useState<ViewPrefs>({...DEFAULT_PREFS, ...initial});
  const [searching, setSearching] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState<'filters' | 'menu' | null>(null);
  const [quick, setQuick] = useState<TaskRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [other, setOther] = useState<Other | null>(null);

  const canRead = useCapability('tasks.read') === 'allowed';
  const canCreate = useCapability('tasks.create') === 'allowed';
  const canAiTasks = useCapability('ai.tasks') === 'allowed';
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

  const go = (run: () => void) => () => {
    setSheet(null);
    run();
  };

  if (other != null) {
    return (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        <View style={[styles.otherBar, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
          <IconButton icon="arrow-left" label="Back to tasks" color={tokens.textPrimary} onPress={() => setOther(null)} />
          <Text variant="headingSm" accessibilityRole="header">
            {OTHER_TITLES[other]}
          </Text>
        </View>
        {other === 'inbox' && <InboxView scope={scope} />}
        {other === 'archive' && <ArchiveView scope={scope} />}
        {other === 'trash' && <TrashView scope={scope} />}
      </View>
    );
  }

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={[styles.header, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
        <View style={styles.tabs} accessibilityRole="tablist">
          {TABS.map(t => {
            const on = t.value === tab;
            return (
              <Pressable key={t.value} onPress={() => selectTab(t.value)} accessibilityRole="tab" accessibilityState={{selected: on}} style={[styles.tab, {borderBottomColor: on ? tokens.brandPrimary : 'transparent'}]}>
                <Text variant={on ? 'labelMd' : 'bodyMd'} color={on ? 'primary' : 'secondary'} numberOfLines={1}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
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
                <Text variant="labelSm" color="secondary" style={styles.num}>
                  {summary.completed} completed
                </Text>
              </View>
            )}
          </View>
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
          <IconButton icon="filter" label="Filter and sort" active={chips.length > 0} onPress={() => setSheet('filters')} />
          <IconButton icon={layout === 'list' ? 'board' : 'list'} label={layout === 'list' ? 'Show as board' : 'Show as list'} onPress={() => { selection.clear(); update({layout: layout === 'list' ? 'board' : 'list'}); }} />
          <IconButton icon="more" label="More task options" onPress={() => setSheet('menu')} />
        </View>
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

      {canCreate && !selection.active && actions.notice == null && (
        <Pressable onPress={() => setCreating(true)} accessibilityRole="button" accessibilityLabel="New task" style={({pressed}) => [styles.fab, floatingShadow(tokens), {backgroundColor: pressed ? tokens.brandFillPressed : tokens.brandFill}]}>
          <Icon name="plus" color={tokens.textOnBrand} size={22} />
        </Pressable>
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

      {sheet === 'menu' && (
        <Sheet title="Tasks" onClose={() => setSheet(null)}>
          {canAiTasks && <SheetRow icon="mic" label="Create with AI or voice" onPress={go(() => navigation.navigate('AiTaskCreator'))} />}
          {canBulk && layout === 'list' && <SheetRow icon="check" label="Select several tasks" onPress={go(() => selection.start())} />}
          {canInbox && <SheetRow icon="inbox" label="Inbox" onPress={go(() => setOther('inbox'))} />}
          {canViews && <SheetRow icon="filter" label="Saved views" onPress={go(() => navigation.navigate('SavedViews'))} />}
          {canTemplates && <SheetRow icon="list" label="Templates" onPress={go(() => navigation.navigate('TaskTemplates'))} />}
          {canReviewQueue && <SheetRow icon="check" label="Checklist reviews" onPress={go(() => navigation.navigate('ChecklistReview'))} />}
          {canArchive && <SheetRow icon="folder" label="Archive" onPress={go(() => setOther('archive'))} />}
          {canTrash && <SheetRow icon="trash" label="Trash" onPress={go(() => setOther('trash'))} />}
          <SheetRow label="Refresh" onPress={go(list.refresh)} />
        </Sheet>
      )}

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
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {borderBottomWidth: StyleSheet.hairlineWidth},
  tabs: {flexDirection: 'row', paddingHorizontal: spacing.sm},
  tab: {minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm, marginRight: spacing.sm, borderBottomWidth: 2, flexShrink: 1},
  toolbar: {flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.base, paddingRight: spacing.xs},
  summary: {flex: 1},
  summaryRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  num: {fontVariant: ['tabular-nums']},
  search: {marginHorizontal: spacing.base, marginBottom: spacing.sm},
  chips: {paddingHorizontal: spacing.base, gap: spacing.sm},
  otherBar: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth},
  fab: {position: 'absolute', right: spacing.base, bottom: spacing.base, width: sizes.fab, height: sizes.fab, borderRadius: sizes.fab / 2, alignItems: 'center', justifyContent: 'center'},
});
