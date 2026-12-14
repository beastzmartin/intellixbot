/**
 * Project structure (repo unit 12): folders → task lists → tasks, plus task groups.
 *
 * - The tree is built only from server parent / order ids (logic.ts buildTree).
 * - Move offers only valid destinations (no cycles, depth ≤ 5, never the
 *   current parent, never for the Inbox list); the server still validates and
 *   its refusal (FOLDER_CYCLE_DETECTED, FOLDER_MAX_DEPTH_EXCEEDED,
 *   INVALID_TARGET_FOLDER, CANNOT_MOVE_INBOX) is shown.
 * - After a move both affected parents are re-read (the whole tree read
 *   covers them) and the moved row's new parent is taken from the server answer.
 * - Up / Down is the accessible alternative to drag; reorder sends the
 *   server's float sortOrder for a list.
 * - Structural changes are online only.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {queryWorkspaceTasks} from '../../tasks/api/collaboration';
import {sortOrderForMove} from '../../tasks/collab/structureOps';
import {CreateTaskSheet} from '../../tasks/editor/CreateTaskSheet';
import {OptionPickerSheet} from '../../tasks/pickers/OptionPickerSheet';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  createFolder,
  createTaskGroup,
  createTaskListIn,
  deleteFolder,
  deleteTaskGroup,
  deleteTaskList,
  fetchFolders,
  fetchTaskGroups,
  fetchTaskLists,
  moveFolder,
  moveTaskList,
  renameFolder,
  renameTaskList,
  reorderTaskGroups,
  reorderTaskList,
  updateTaskGroup,
} from '../api';
import {buildTree, canProject, folderDestinations, listDestinations, listSiblings, type Destination, type FolderNode} from '../logic';
import type {Folder, ProjectDetail, ProjectPermissions, TaskGroup, TaskListRow} from '../schemas';

type Write = Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>;
type Moving = {kind: 'folder'; id: string; name: string; destinations: Destination[]} | {kind: 'list'; row: TaskListRow; destinations: Destination[]};

export function StructureTab({
  scope,
  project,
  perms,
  onOpenTask,
}: {
  scope: ConfirmedScope;
  project: ProjectDetail;
  perms: ProjectPermissions | undefined;
  onOpenTask: (taskId: string) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canFolderCreate = canProject(useCapability('folders.create', scope), perms, 'create_edit_tasks');
  const canFolderUpdate = canProject(useCapability('folders.update', scope), perms, 'create_edit_tasks');
  const canFolderDelete = canProject(useCapability('folders.delete', scope), perms, 'create_edit_tasks');
  const canListCreate = canProject(useCapability('taskLists.create', scope), perms, 'create_edit_tasks');
  const canListUpdate = canProject(useCapability('taskLists.update', scope), perms, 'create_edit_tasks');
  const canListDelete = canProject(useCapability('taskLists.delete', scope), perms, 'create_edit_tasks');
  const canGroups = useCapability('projects.update', scope) === 'allowed' && perms?.manage_groups === true;
  const canCreateTaskWs = useCapability('tasks.create', scope) === 'allowed';
  const canTasks = canCreateTaskWs && perms?.create_edit_tasks === true;
  const [busy, setBusy] = useState<string | null>(null);
  const [naming, setNaming] = useState<{kind: 'folder' | 'list' | 'group' | 'renameFolder' | 'renameList'; parentId: string | null; id?: string; text: string} | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [openList, setOpenList] = useState<TaskListRow | null>(null);
  const [adding, setAdding] = useState<TaskListRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{kind: 'folder' | 'list' | 'group'; id: string; title: string; summary: string} | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const folders = useScopedQuery<Folder[]>({
    scope,
    key: ['project-folders', project.id],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchFolders(scope, project.id, signal), [scope, project.id]),
  });
  const lists = useScopedQuery<TaskListRow[]>({
    scope,
    key: ['project-lists', project.id],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchTaskLists(scope, project.id, signal), [scope, project.id]),
  });
  const groups = useScopedQuery<TaskGroup[]>({
    scope,
    key: ['project-groups', project.id],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchTaskGroups(scope, project.id, signal), [scope, project.id]),
  });
  const tasks = useScopedQuery({
    scope,
    key: ['project-list-tasks', openList?.id ?? null],
    enabled: openList != null,
    load: useCallback(async (_s: AbortSignal) => (openList == null ? null : queryWorkspaceTasks(scope, {taskListId: openList.id, limit: 100})), [scope, openList]),
  });

  const tree = useMemo(() => buildTree(folders.data ?? [], lists.data ?? []), [folders.data, lists.data]);

  /** Re-read both branches: folders and lists of this project (covers source and destination parents). */
  const reloadTree = useCallback(() => {
    invalidateScoped(['project-folders', project.id], scope);
    invalidateScoped(['project-lists', project.id], scope);
    invalidateScoped(['picker-context'], scope);
    folders.refresh();
    lists.refresh();
  }, [scope, project.id, folders, lists]);

  const run = async (name: string, op: () => Write, after?: () => void): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(name);
    try {
      const {result, stillCurrent} = await op();
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        after?.();
      } else {
        setNotice(result.problem?.detail ?? 'The server refused this change.');
      }
      reloadTree();
      groups.refresh();
    } finally {
      setBusy(null);
    }
  };

  const submitName = (): void => {
    if (naming == null || naming.text.trim() === '') {
      return;
    }
    const n = naming.text.trim();
    const done = (): void => setNaming(null);
    switch (naming.kind) {
      case 'folder':
        void run('name', () => createFolder(scope, project.id, {name: n, ...(naming.parentId != null ? {parentFolderId: naming.parentId} : {})}), done);
        break;
      case 'list':
        void run('name', () => createTaskListIn(scope, project.id, {name: n, ...(naming.parentId != null ? {folderId: naming.parentId} : {})}), done);
        break;
      case 'group':
        void run('name', () => createTaskGroup(scope, project.id, n), done);
        break;
      case 'renameFolder':
        void run('name', () => renameFolder(scope, naming.id as string, n), done);
        break;
      case 'renameList':
        void run('name', () => renameTaskList(scope, naming.id as string, n), done);
        break;
    }
  };

  const doMove = (dest: string | null): void => {
    if (moving == null) {
      return;
    }
    const m = moving;
    setMoving(null);
    if (m.kind === 'folder') {
      void run('move', () => moveFolder(scope, m.id, dest));
    } else {
      void run('move', async () => {
        const w = await moveTaskList(scope, m.row.id, dest);
        // The server answer names the new parent; a mismatch means the move did not land where asked.
        if (w.result.ok && (w.result.data.folderId ?? null) !== dest) {
          setNotice('The server placed the list differently; the tree shows its new location.');
        }
        return w;
      });
    }
  };

  const moveList = (row: TaskListRow, dir: 'up' | 'down'): void => {
    const sib = listSiblings(tree, row);
    const order = sortOrderForMove(sib, row.id, dir);
    if (order != null) {
      void run('order', () => reorderTaskList(scope, row.id, order));
    }
  };

  const moveGroup = (id: string, dir: 'up' | 'down'): void => {
    const ids = (groups.data ?? []).filter(g => g.isArchived !== true).map(g => g.id);
    const i = ids.indexOf(id);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= ids.length) {
      return;
    }
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
    void run('group-order', () => reorderTaskGroups(scope, project.id, ids));
  };

  const listRow = (l: TaskListRow, depth: number): React.JSX.Element => {
    const sib = listSiblings(tree, l);
    const idx = sib.findIndex(s => s.id === l.id);
    return (
      <View key={l.id} style={[styles.node, {marginLeft: depth * 12, borderColor: tokens.hairline}]}>
        <Pressable onPress={() => setOpenList(o => (o?.id === l.id ? null : l))} accessibilityRole="button" accessibilityLabel={`List ${l.name}, ${l._count?.tasks ?? 0} tasks`} style={styles.nodeHead}>
          <Text variant="bodyMd" style={styles.flex}>
            List · {l.name}
          </Text>
          <Text variant="bodySm" color="muted">
            {l._count?.tasks ?? 0}
          </Text>
          <Icon name={openList?.id === l.id ? 'chevron-down' : 'chevron-right'} color={tokens.textMuted} size={14} />
        </Pressable>
        <View style={styles.actions}>
          {canListUpdate && <Small label="Up" a11y={`Move ${l.name} up`} disabled={!online || idx <= 0} onPress={() => moveList(l, 'up')} />}
          {canListUpdate && <Small label="Down" a11y={`Move ${l.name} down`} disabled={!online || idx < 0 || idx >= sib.length - 1} onPress={() => moveList(l, 'down')} />}
          {canListUpdate && l.isInbox !== true && (
            <Small label="Move to…" disabled={!online} onPress={() => setMoving({kind: 'list', row: l, destinations: listDestinations(tree, l)})} />
          )}
          {canListUpdate && <Small label="Rename" disabled={!online} onPress={() => setNaming({kind: 'renameList', parentId: null, id: l.id, text: l.name})} />}
          {canListDelete && (
            <Small
              label="Delete"
              danger
              disabled={!online}
              onPress={() => setConfirmDelete({kind: 'list', id: l.id, title: `Delete list “${l.name}”?`, summary: `${l._count?.tasks ?? 0} task(s) in it are affected.`})}
            />
          )}
        </View>
        {openList?.id === l.id && (
          <View style={styles.tasks}>
            {tasks.data == null && (tasks.status === 'loading' ? <SkeletonList rows={3} /> : <Text variant="bodySm" color="muted">{tasks.error ?? 'Tasks could not be loaded.'}</Text>)}
            {tasks.data?.data.length === 0 && <Text variant="bodySm" color="muted">No tasks in this list.</Text>}
            {(tasks.data?.data ?? []).map(t => (
              <Pressable key={t.id} onPress={() => onOpenTask(t.id)} accessibilityRole="link" style={styles.taskRow}>
                <Text variant="bodySm" style={[styles.flex, t.completedAt != null ? {textDecorationLine: 'line-through'} : null]}>
                  {t.taskKey != null ? `${t.taskKey} · ` : ''}
                  {t.title}
                </Text>
                <Text variant="bodySm" color="muted">
                  {t.status?.name ?? ''}
                </Text>
              </Pressable>
            ))}
            {canTasks && <Button label="Add task to this list" variant="ghost" size="sm" disabled={!online} onPress={() => setAdding(l)} />}
          </View>
        )}
      </View>
    );
  };

  const folderNode = (n: FolderNode): React.JSX.Element => (
    <View key={n.folder.id} style={{marginLeft: (n.depth - 1) * 12}}>
      <View style={[styles.node, {borderColor: tokens.hairline}]}>
        <View style={styles.nodeHead}>
          <Text variant="labelMd" style={styles.flex}>
            Folder · {n.folder.name}
          </Text>
        </View>
        <View style={styles.actions}>
          {canListCreate && <Small label="+ List" disabled={!online} onPress={() => setNaming({kind: 'list', parentId: n.folder.id, text: ''})} />}
          {canFolderCreate && n.depth < 5 && <Small label="+ Folder" disabled={!online} onPress={() => setNaming({kind: 'folder', parentId: n.folder.id, text: ''})} />}
          {canFolderUpdate && <Small label="Move to…" disabled={!online} onPress={() => setMoving({kind: 'folder', id: n.folder.id, name: n.folder.name, destinations: folderDestinations(tree, n.folder.id)})} />}
          {canFolderUpdate && <Small label="Rename" disabled={!online} onPress={() => setNaming({kind: 'renameFolder', parentId: null, id: n.folder.id, text: n.folder.name})} />}
          {canFolderDelete && (
            <Small
              label="Delete"
              danger
              disabled={!online}
              onPress={() => setConfirmDelete({kind: 'folder', id: n.folder.id, title: `Delete folder “${n.folder.name}”?`, summary: 'Its lists and sub-folders are affected; the server decides what happens to them.'})}
            />
          )}
        </View>
      </View>
      {n.lists.map(l => listRow(l, 1))}
      {n.children.map(folderNode)}
    </View>
  );

  const loading = folders.data == null || lists.data == null;
  const failed = folders.status === 'denied' || lists.status === 'denied' || folders.status === 'offline' || lists.status === 'offline' || folders.status === 'error' || lists.status === 'error';

  return (
    <View style={styles.flex}>
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      {naming != null && (
        <View style={styles.actions}>
          <View style={styles.flex}>
            <TextField
              value={naming.text}
              onChangeText={t => setNaming({...naming, text: t})}
              autoFocus
              maxLength={80}
              placeholder="Name"
              accessibilityLabel="Name"
            />
          </View>
          <Button label="Save" size="sm" loading={busy === 'name'} disabled={!online || naming.text.trim() === ''} onPress={submitName} />
          <Button label="Cancel" variant="ghost" size="sm" onPress={() => setNaming(null)} />
        </View>
      )}
      <View style={styles.actions}>
        {canFolderCreate && <Button label="New folder" variant="secondary" size="sm" disabled={!online} onPress={() => setNaming({kind: 'folder', parentId: null, text: ''})} />}
        {canListCreate && <Button label="New list" variant="secondary" size="sm" disabled={!online} onPress={() => setNaming({kind: 'list', parentId: null, text: ''})} />}
      </View>
      {loading && !failed && <ScreenState kind="loading" />}
      {failed && loading && <ScreenState kind={folders.status === 'denied' || lists.status === 'denied' ? 'denied' : folders.status === 'offline' ? 'offline' : 'error'} message={folders.error ?? lists.error} onRetry={reloadTree} />}
      {!loading && tree.roots.length === 0 && tree.rootLists.length === 0 && <ScreenState kind="empty" message="No folders or lists yet." />}
      {tree.roots.map(folderNode)}
      {tree.rootLists.map(l => listRow(l, 0))}

      <Text variant="labelSm" style={styles.section}>
        Task groups
      </Text>
      {(groups.data ?? []).filter(g => g.isArchived !== true).length === 0 && <Text variant="bodySm" color="muted">No task groups.</Text>}
      {(groups.data ?? [])
        .filter(g => g.isArchived !== true)
        .map((g, i, arr) => (
          <View key={g.id} style={[styles.node, {borderColor: tokens.hairline}]}>
            <View style={styles.nodeHead}>
              <Text style={styles.flex}>{g.name}</Text>
              <Text variant="bodySm" color="muted">
                {g.completedTaskCount ?? 0}/{g.taskCount ?? 0}
              </Text>
            </View>
            {canGroups && (
              <View style={styles.actions}>
                <Small label="Up" a11y={`Move group ${g.name} up`} disabled={!online || i === 0} onPress={() => moveGroup(g.id, 'up')} />
                <Small label="Down" a11y={`Move group ${g.name} down`} disabled={!online || i === arr.length - 1} onPress={() => moveGroup(g.id, 'down')} />
                <Small label="Archive" disabled={!online} onPress={() => void run('garch', () => updateTaskGroup(scope, project.id, g.id, {isArchived: true}))} />
                <Small
                  label="Delete"
                  danger
                  disabled={!online}
                  onPress={() => setConfirmDelete({kind: 'group', id: g.id, title: `Delete group “${g.name}”?`, summary: `${g.taskCount ?? 0} task(s) lose this group.`})}
                />
              </View>
            )}
          </View>
        ))}
      {canGroups && <Button label="New task group" variant="ghost" size="sm" disabled={!online} onPress={() => setNaming({kind: 'group', parentId: null, text: ''})} />}
      {!online && <Text variant="bodySm" color="muted">Changing the structure needs a connection.</Text>}

      {moving != null && (
        <OptionPickerSheet
          visible
          title={moving.kind === 'folder' ? `Move folder “${moving.name}”` : `Move list “${moving.row.name}”`}
          options={moving.destinations.map(d => ({id: d.folderId ?? '__root__', label: d.label}))}
          state="ready"
          mode="single"
          selected={[]}
          emptyMessage="There is no valid place to move this to."
          onDismiss={() => setMoving(null)}
          onConfirm={ids => {
            const id = ids[0];
            if (id != null) {
              doMove(id === '__root__' ? null : id);
            }
          }}
        />
      )}
      {adding != null && (
        <CreateTaskSheet
          scope={scope}
          visible
          parent={{kind: 'list', id: adding.id}}
          onClose={() => setAdding(null)}
          onCreated={() => {
            setAdding(null);
            invalidateScoped(['project-list-tasks', adding.id], scope);
            tasks.refresh();
            reloadTree();
          }}
        />
      )}
    </ScrollView>

    {confirmDelete != null && (
      <ConfirmActionSheet
        visible
        title={confirmDelete.title}
        summary={confirmDelete.summary}
        confirmLabel="Delete"
        destructive
        busy={busy === 'del' || busy === 'gdel'}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          if (target.kind === 'list') {
            void run('del', () => deleteTaskList(scope, target.id));
          } else if (target.kind === 'folder') {
            void run('del', () => deleteFolder(scope, target.id));
          } else {
            void run('gdel', () => deleteTaskGroup(scope, project.id, target.id));
          }
        }}
      />
    )}

    {notice != null && <Toast message={notice} />}
    </View>
  );
}

function Small({label, a11y, onPress, disabled, danger}: {label: string; a11y?: string; onPress: () => void; disabled?: boolean; danger?: boolean}): React.JSX.Element {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{disabled: disabled === true}} style={styles.small}>
      <Text variant="bodySm" color={disabled === true ? 'disabled' : danger === true ? 'danger' : 'brand'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: {
    padding: spacing.base,
    gap: spacing.xs,
    paddingBottom: spacing.xl * 2,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  node: {borderBottomWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.sm, marginBottom: 4},
  nodeHead: {flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.xs},
  flex: {flex: 1},
  actions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 2},
  small: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4},
  tasks: {gap: 2, paddingBottom: spacing.xs},
  taskRow: {flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.xs},
  section: {marginTop: spacing.base},
});
