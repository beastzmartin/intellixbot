/**
 * Repo unit 14 — saved views inside Tasks.
 *
 * SavedViewsScreen: the person's views (GET /workspaces/{w}/views), server
 * presets, create / rename / duplicate / delete, reorder with Up / Down
 * (PATCH …/views/reorder; the server's order is shown after it answers).
 * ViewTasksScreen: tasks of a view or a preset, paged, plus the table
 * preference (view mode and sort direction) for that view.
 *
 * Reads are cached for offline viewing; every edit is online only.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import type {ScopedWriteResult} from '../../../api/scoped';
import {SyncNotice} from '../../../components/SyncNotice';
import {ActionMenuSheet, ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {TasksStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {openAcrossWorkspaces} from '../../workspaces/openAcrossWorkspaces';
import {createView, deleteView, duplicateView, loadPreset, loadTablePreference, loadViews, loadViewTasks, reorderViews, saveTablePreference, updateView} from '../api';
import {moveItem} from '../logic';
import {SavedViewsSchema, TablePreferenceSchema, VIEW_PRESETS, VIEW_TYPES, type SavedView, type ViewTask} from '../schemas';

const presetLabel = (k: string): string => k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, ' ');

export function SavedViewsScreen({navigation}: NativeStackScreenProps<TasksStackParamList, 'SavedViews'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const isOnline = useIsOnline();
  const canManage = useCapability('views.manage') === 'allowed';
  // Editing needs both a connection and the view.manage grant.
  const online = isOnline && canManage;
  const q = useCachedScopedQuery({scope, key: ['saved-views'], enabled: true, namespace: 'saved-views', schema: SavedViewsSchema, load: useCallback((s: AbortSignal) => loadViews(scope, s), [scope])});
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{view: SavedView | null} | null>(null);
  const [menuView, setMenuView] = useState<SavedView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedView | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const write = async (work: () => Promise<ScopedWriteResult<unknown>>, after?: () => void): Promise<void> => {
    if (!online) {
      setToastMessage(canManage ? 'Changing views needs a connection.' : 'Your role can use views but not change them.');
      return;
    }
    setBusy(true);
    const r = await work();
    setBusy(false);
    if (!r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      setToastMessage(r.result.isNetworkError ? 'This needs a connection.' : r.result.problem.detail ?? 'Could not save change.');
    }
    after?.();
    q.refresh();
  };

  const views = q.data ?? [];
  if (q.data == null) {
    if (q.status === 'loading') {
      return (
        <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
          <SkeletonList rows={5} leading="none" label="Loading saved views" />
        </View>
      );
    }
    return <ScreenState kind={q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />;
  }

  const move = (index: number, dir: -1 | 1): void => {
    const next = moveItem(views, index, dir);
    void write(() => reorderViews(scope, next.map(v => v.id)));
  };

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <FlatList
        data={views}
        keyExtractor={v => v.id}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
        ListHeaderComponent={
          <View>
            {q.stale && <SyncNotice stale syncedAt={q.syncedAt} offline={!isOnline} />}
            <View style={styles.row}>
              <Button label="New view" size="sm" disabled={!online || busy} onPress={() => setEditing({view: null})} />
            </View>
            <SectionHeader title="Your views" meta={String(views.length)} />
            {views.length === 0 && (
              <Text variant="bodySm" color="muted" style={styles.pad}>
                No saved views yet.
              </Text>
            )}
          </View>
        }
        renderItem={({item, index}) => (
          <ListRow
            title={item.name}
            subtitle={[presetLabel(item.viewType), item.visibility === 'WORKSPACE' ? 'shared' : null, item.ownerId !== scope.accountId ? 'by someone else' : null].filter(Boolean).join(' · ')}
            onPress={() => navigation.navigate('ViewTasks', {viewId: item.id, name: item.name})}
            trailing={
              <View style={styles.inline}>
                <IconButton icon="chevron-up" label={`Move ${item.name} up`} disabled={index === 0 || busy || !online} onPress={() => move(index, -1)} />
                <IconButton icon="chevron-down" label={`Move ${item.name} down`} disabled={index === views.length - 1 || busy || !online} onPress={() => move(index, 1)} />
                <IconButton icon="more" label={`More actions for ${item.name}`} disabled={busy || !online} onPress={() => setMenuView(item)} />
              </View>
            }
          />
        )}
        ListFooterComponent={
          <View>
            <SectionHeader title="Ready-made" />
            {VIEW_PRESETS.map(p => (
              <ListRow key={p} title={presetLabel(p)} showChevron onPress={() => navigation.navigate('ViewTasks', {presetKey: p, name: presetLabel(p)})} />
            ))}
          </View>
        }
      />
      {editing != null && (
        <ViewForm
          view={editing.view}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(name, viewType) =>
            void write(
              () => (editing.view == null ? createView(scope, {name, viewType}) : updateView(scope, editing.view.id, {name, viewType})),
              () => setEditing(null),
            )
          }
        />
      )}
      <ActionMenuSheet
        visible={menuView !== null}
        title={menuView?.name ?? 'View actions'}
        onClose={() => setMenuView(null)}
        items={
          menuView != null
            ? [
                ...(menuView.ownerId === scope.accountId
                  ? [
                      {
                        key: 'rename',
                        label: 'Rename or change layout',
                        icon: 'edit' as const,
                        onPress: () => setEditing({view: menuView}),
                      },
                    ]
                  : []),
                {
                  key: 'duplicate',
                  label: 'Duplicate',
                  icon: 'copy',
                  onPress: () => void write(() => duplicateView(scope, menuView.id)),
                },
                ...(menuView.ownerId === scope.accountId
                  ? [
                      {
                        key: 'delete',
                        label: 'Delete view',
                        icon: 'trash' as const,
                        destructive: true,
                        onPress: () => setDeleteTarget(menuView),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />
      <ConfirmActionSheet
        visible={deleteTarget !== null}
        title={deleteTarget != null ? `Delete “${deleteTarget.name}”?` : 'Delete view?'}
        summary="Tasks in your workspace are not affected."
        confirmLabel="Delete view"
        destructive
        busy={busy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget == null) {
            return;
          }
          const target = deleteTarget;
          setDeleteTarget(null);
          void write(() => deleteView(scope, target.id));
        }}
      />
      {toastMessage != null && <Toast message={toastMessage} />}
    </View>
  );
}

function ViewForm({view, busy, onClose, onSave}: {view: SavedView | null; busy: boolean; onClose: () => void; onSave: (name: string, viewType: (typeof VIEW_TYPES)[number]) => void}): React.JSX.Element {
  const [name, setName] = useState(view?.name ?? '');
  const [type, setType] = useState<(typeof VIEW_TYPES)[number]>(((VIEW_TYPES as ReadonlyArray<string>).includes(view?.viewType ?? '') ? view?.viewType : 'LIST') as (typeof VIEW_TYPES)[number]);
  return (
    <Sheet
      title={view == null ? 'New view' : 'Edit view'}
      onClose={onClose}
      footer={
        <View style={styles.sheetFooter}>
          <Button
            label="Save"
            size="lg"
            loading={busy}
            disabled={busy || name.trim().length < 1}
            onPress={() => name.trim().length >= 1 && onSave(name.trim(), type)}
          />
        </View>
      }
    >
      <View style={styles.pad}>
        <TextField label="Name" value={name} onChangeText={setName} maxLength={100} />
        <Text variant="labelSm" color="secondary" style={styles.fieldLabel}>
          Layout
        </Text>
        <View style={styles.chipRow}>
          {VIEW_TYPES.map(t => (
            <Chip key={t} label={presetLabel(t)} selected={type === t} onPress={() => setType(t)} />
          ))}
        </View>
        <Text variant="caption" color="muted">
          Filters are kept from the web editor; on the phone you choose the name and layout.
        </Text>
      </View>
    </Sheet>
  );
}

export function ViewTasksScreen({route}: NativeStackScreenProps<TasksStackParamList, 'ViewTasks'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const online = useIsOnline();
  const {viewId, presetKey} = route.params;
  const contextKey = viewId != null ? `view:${viewId}` : `preset:${presetKey ?? ''}`;
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<ViewTask[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'denied' | 'offline' | 'error'>('loading');
  const pref = useCachedScopedQuery({
    scope,
    key: ['table-pref', contextKey],
    enabled: true,
    namespace: `table-pref:${contextKey}`,
    schema: TablePreferenceSchema,
    load: useCallback((s: AbortSignal) => loadTablePreference(scope, contextKey, s), [scope, contextKey]),
  });

  const load = useCallback(
    async (from: number) => {
      const ctl = new AbortController();
      if (presetKey != null) {
        const r = await loadPreset(scope, presetKey, ctl.signal);
        if (r == null) {
          return;
        }
        if (r.ok) {
          setRows(r.data.tasks);
          setTotal(r.data.count);
          setStatus('ready');
        } else {
          setStatus(r.status === 403 ? 'denied' : r.isNetworkError ? 'offline' : 'error');
        }
        return;
      }
      if (viewId == null) {
        return;
      }
      const r = await loadViewTasks(scope, viewId, from, ctl.signal);
      if (r == null) {
        return;
      }
      if (r.ok) {
        setRows(prev => (from === 0 ? r.data.data : [...prev, ...r.data.data.filter(t => !prev.some(p => p.id === t.id))]));
        setTotal(r.data.meta.total);
        setOffset(from + r.data.data.length);
        setStatus('ready');
      } else {
        // A deleted or unshared view answers 404: show the safe state, not stale tasks.
        setStatus(r.status === 403 || r.status === 404 ? 'denied' : r.isNetworkError ? 'offline' : 'error');
      }
    },
    [scope, viewId, presetKey],
  );

  React.useEffect(() => {
    void load(0);
  }, [load]);

  const direction = pref.data?.sortDirection ?? 'asc';
  const sorted = [...rows].sort((a, b) => {
    const da = a.dueDate != null ? Date.parse(a.dueDate) : Number.MAX_SAFE_INTEGER;
    const db = b.dueDate != null ? Date.parse(b.dueDate) : Number.MAX_SAFE_INTEGER;
    return direction === 'asc' ? da - db : db - da;
  });

  if (status !== 'ready' && rows.length === 0) {
    return <ScreenState kind={status === 'denied' ? 'denied' : status} message={status === 'denied' ? 'This view no longer exists or isn’t shared with you.' : null} onRetry={() => void load(0)} />;
  }
  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      data={sorted}
      keyExtractor={t => t.id}
      ListHeaderComponent={
        <View style={styles.pad}>
          <Text variant="caption" color="muted">
            {total} task{total === 1 ? '' : 's'} · sorted by due date
          </Text>
          <View style={styles.chipRow}>
            {(
              [
                {value: 'asc', label: 'Soonest first'},
                {value: 'desc', label: 'Latest first'},
              ] as const
            ).map(opt => (
              <Chip
                key={opt.value}
                label={opt.label}
                selected={direction === opt.value}
                disabled={!online}
                onPress={() => void saveTablePreference(scope, {contextKey, viewMode: 'LIST', sortDirection: opt.value, sortBy: 'dueDate'}).then(() => pref.refresh())}
              />
            ))}
          </View>
        </View>
      }
      ListEmptyComponent={<ScreenState kind="empty" message="No tasks match this view." />}
      onEndReached={() => viewId != null && rows.length < total && void load(offset)}
      onEndReachedThreshold={0.4}
      contentContainerStyle={styles.listContent}
      renderItem={({item}) => (
        <ListRow
          title={item.title}
          subtitle={[item.taskKey, item.status?.name, item.project?.name, item.dueDate != null ? `due ${new Date(item.dueDate).toLocaleDateString()}` : null].filter(Boolean).join(' · ') || null}
          showChevron
          onPress={() => openAcrossWorkspaces({kind: 'task', workspaceId: scope.workspaceId, taskId: item.id}, scope, null)}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm, gap: spacing.sm},
  row: {flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  inline: {flexDirection: 'row', alignItems: 'center'},
  fieldLabel: {marginTop: spacing.xs},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  sheetFooter: {paddingHorizontal: spacing.base, paddingTop: spacing.xs},
  listContent: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', paddingBottom: spacing['2xl']},
});
