/**
 * Checklists on the task detail screen.
 *
 * Part 4: list, tick, add item, add checklist.
 * Repo unit 11: rename, duplicate, delete and reorder checklists; reorder
 * items with Up / Down buttons (the accessible alternative to drag); item
 * edit, duplicate, archive / restore, delete, proof, submissions and review
 * (ChecklistItemPanel); show archived items.
 *
 * Offline (DEC-137): ticking an item and reordering items are queued and
 * replayed only if the list still matches (checklistOrder.ts). Items that need
 * proof or review cannot be ticked offline. Everything else is online only.
 * After any write, or a replay conflict, the canonical list is re-read.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {addChecklistItem, createChecklist} from '../api/tasks';
import {
  deleteChecklist,
  duplicateChecklist,
  fetchChecklistsFull,
  renameChecklist,
  reorderChecklistItems,
  reorderChecklists,
  updateChecklistItem,
} from '../api/unit11';
import type {ChecklistFull, ChecklistItemFull} from '../api/unit11Schemas';
import {moveId} from '../collab/checklistOrder';
import {proofStatusLabel} from '../collab/completionRules';

import {ChecklistItemPanel} from './ChecklistItemPanel';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
}

type Write = Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>;

export function ChecklistsSection({scope, taskId}: Props): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canToggle = useCapability('checklist.toggle');
  const canEdit = useCapability('checklist.edit');
  const [showArchived, setShowArchived] = useState(false);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [newItem, setNewItem] = useState('');
  const [newList, setNewList] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{id: string; title: string} | null>(null);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [confirmDeleteListId, setConfirmDeleteListId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<ReadonlyArray<OutboxMutation>>([]);

  const query = useScopedQuery<ChecklistFull[]>({
    scope,
    key: ['task-checklists', taskId, showArchived ? 'all' : 'active'],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchChecklistsFull(scope, taskId, showArchived, signal), [scope, taskId, showArchived]),
  });

  useEffect(() => {
    void outboxQueue.ensureLoaded().then(() => setQueued(outboxQueue.getForScope(scope)));
    return outboxQueue.subscribe(() => setQueued(outboxQueue.getForScope(scope)));
  }, [scope]);
  const mine = queued.filter(
    (m): m is Extract<OutboxMutation, {kind: 'checklist.toggle' | 'checklist.reorder'}> =>
      (m.kind === 'checklist.toggle' || m.kind === 'checklist.reorder') && m.payload.taskId === taskId,
  );

  const reload = useCallback(() => {
    invalidateScoped(['task-checklists', taskId], scope);
    invalidateScoped(['task-readiness', taskId], scope);
    query.refresh();
  }, [scope, taskId, query]);

  const run = async (name: string, op: () => Write, done?: () => void): Promise<void> => {
    if (acting != null) {
      return;
    }
    setActing(name);
    setError(null);
    try {
      const {result, stillCurrent} = await op();
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        done?.();
      } else {
        setError(result.problem?.detail ?? 'Checklist not changed.');
      }
      reload();
    } finally {
      setActing(null);
    }
  };

  const toggle = async (checklist: ChecklistFull, item: ChecklistItemFull): Promise<void> => {
    if (canToggle !== 'allowed' || item.isArchived === true) {
      return;
    }
    if (!item.isCompleted && (item.proofRequired === true || item.approvalRequired === true)) {
      setOpenItem(item.id);
      return; // ticking needs proof / review: open the item instead
    }
    if (!online) {
      await outboxQueue.enqueueChecklistToggle(scope, {taskId, checklistId: checklist.id, itemId: item.id, isCompleted: !item.isCompleted});
      return;
    }
    await run(item.id, () => updateChecklistItem(scope, item.id, {isCompleted: !item.isCompleted}));
  };

  const moveItem = async (checklist: ChecklistFull, itemId: string, dir: 'up' | 'down'): Promise<void> => {
    const active = checklist.items.filter(i => i.isArchived !== true).map(i => i.id);
    const next = moveId(active, itemId, dir);
    if (next == null) {
      return;
    }
    if (!online) {
      await outboxQueue.enqueueChecklistReorder(scope, {taskId, checklistId: checklist.id, orderedItemIds: next});
      return;
    }
    await run(`move-${itemId}`, () => reorderChecklistItems(scope, checklist.id, next));
  };

  const moveList = async (ids: string[], id: string, dir: 'up' | 'down'): Promise<void> => {
    const next = moveId(ids, id, dir);
    if (next != null) {
      await run(`list-${id}`, () => reorderChecklists(scope, taskId, next));
    }
  };

  const checklists = [...(query.data ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const listIds = checklists.map(c => c.id);

  if (checklists.length === 0 && canEdit !== 'allowed') {
    return <></>;
  }

  return (
    <View style={styles.gap}>
      <View style={styles.topRow}>
        <Text variant="labelSm">Checklists</Text>
        <View style={styles.inline}>
          <Text variant="bodySm" color="secondary">
            Show archived
          </Text>
          <Switch value={showArchived} onValueChange={setShowArchived} accessibilityLabel="Show archived checklist items" />
        </View>
      </View>
      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}

      {mine.length > 0 && (
        <View style={[styles.notice, {backgroundColor: tokens.semanticWarningSurface}]} accessibilityLiveRegion="polite">
          {mine.map(m => (
            <Text key={m.localMutationId} variant="bodySm">
              {m.kind === 'checklist.toggle' ? 'Tick' : 'New order'}: {m.status === 'queued' || m.status === 'syncing' ? 'waiting to sync' : m.lastError ?? 'not applied'}
              {(m.status === 'conflict' || m.status === 'failed') && ' The list below is the current one.'}
            </Text>
          ))}
          {mine.some(m => m.status === 'conflict' || m.status === 'failed') && (
            <Button
              label="Dismiss"
              variant="ghost"
              size="sm"
              onPress={() => void Promise.all(mine.filter(m => m.status === 'conflict' || m.status === 'failed').map(m => outboxQueue.remove(m.localMutationId)))}
            />
          )}
        </View>
      )}

      {checklists.map(checklist => {
        const active = checklist.items.filter(i => i.isArchived !== true);
        const doneCount = active.filter(i => i.isCompleted).length;
        return (
          <View key={checklist.id} style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
            <View style={styles.headerRow}>
              {renaming?.id === checklist.id ? (
                <>
                  <View style={styles.flex}>
                    <TextField
                      value={renaming.title}
                      onChangeText={t => setRenaming({id: checklist.id, title: t})}
                      maxLength={100}
                      autoFocus
                      accessibilityLabel="Checklist name"
                    />
                  </View>
                  <Button
                    label="Save"
                    size="sm"
                    disabled={!online || renaming.title.trim() === ''}
                    onPress={() => void run('rename', () => renameChecklist(scope, checklist.id, renaming.title.trim()), () => setRenaming(null))}
                  />
                </>
              ) : (
                <>
                  <Text variant="labelMd" style={styles.flex}>
                    {checklist.title}
                  </Text>
                  <Text variant="codeRegular" color="muted" accessibilityLabel={`${doneCount} of ${active.length} done`}>
                    {doneCount}/{active.length}
                  </Text>
                </>
              )}
            </View>
            {canEdit === 'allowed' && renaming?.id !== checklist.id && (
              <View style={[styles.listActions, {borderTopColor: tokens.hairline}]}>
                <SmallBtn label="Rename" disabled={!online} onPress={() => setRenaming({id: checklist.id, title: checklist.title})} />
                <SmallBtn label="Up" a11y={`Move ${checklist.title} up`} disabled={!online || listIds[0] === checklist.id} onPress={() => void moveList(listIds, checklist.id, 'up')} />
                <SmallBtn label="Down" a11y={`Move ${checklist.title} down`} disabled={!online || listIds[listIds.length - 1] === checklist.id} onPress={() => void moveList(listIds, checklist.id, 'down')} />
                <SmallBtn label="Duplicate" disabled={!online} onPress={() => void run('dup-list', () => duplicateChecklist(scope, checklist.id))} />
                <SmallBtn
                  label="Delete"
                  danger
                  disabled={!online}
                  onPress={() => setConfirmDeleteListId(checklist.id)}
                />
              </View>
            )}

            {checklist.items.map(item => {
              const activeIdx = active.findIndex(a => a.id === item.id);
              const status =
                item.approvalStatus != null && item.approvalStatus !== 'NOT_REQUIRED' ? proofStatusLabel(item.approvalStatus) : null;
              return (
                <View key={item.id}>
                  <View style={[styles.itemRow, {borderTopColor: tokens.hairline, opacity: item.isArchived === true ? 0.6 : 1}]}>
                    <Pressable
                      onPress={() => void toggle(checklist, item)}
                      disabled={acting === item.id || canToggle !== 'allowed' || item.isArchived === true}
                      accessibilityRole="checkbox"
                      accessibilityState={{checked: item.isCompleted, disabled: canToggle !== 'allowed' || item.isArchived === true}}
                      accessibilityLabel={`${item.title}${item.isRequired === true ? ', required' : ''}${item.proofRequired === true ? ', needs proof' : ''}`}
                      style={styles.checkHit}
                    >
                      <View
                        style={[
                          styles.checkbox,
                          {borderColor: item.isCompleted ? tokens.semanticSuccess : tokens.borderDefault, backgroundColor: item.isCompleted ? tokens.semanticSuccess : 'transparent'},
                        ]}
                      >
                        {item.isCompleted && <Icon name="check" color={tokens.textOnBrand} size={12} />}
                      </View>
                    </Pressable>
                    <Pressable onPress={() => setOpenItem(o => (o === item.id ? null : item.id))} style={styles.itemBody} accessibilityRole="button" accessibilityLabel={`More for ${item.title}`}>
                      <Text variant="bodySm" color={item.isCompleted ? 'muted' : 'primary'} style={item.isCompleted ? styles.struck : null}>
                        {item.title}
                        {item.isRequired === true ? ' *' : ''}
                      </Text>
                      <View style={styles.inline}>
                        {item.proofRequired === true && <StatusTag label="Proof" semantic="info" />}
                        {status != null && <StatusTag label={status.label} semantic={status.tone} />}
                        {item.isArchived === true && <StatusTag label="Archived" semantic="neutral" />}
                      </View>
                    </Pressable>
                    {canEdit === 'allowed' && item.isArchived !== true && (
                      <>
                        <SmallBtn label="Up" a11y={`Move ${item.title} up`} disabled={activeIdx <= 0 || acting != null} onPress={() => void moveItem(checklist, item.id, 'up')} />
                        <SmallBtn
                          label="Down"
                          a11y={`Move ${item.title} down`}
                          disabled={activeIdx < 0 || activeIdx >= active.length - 1 || acting != null}
                          onPress={() => void moveItem(checklist, item.id, 'down')}
                        />
                      </>
                    )}
                  </View>
                  {openItem === item.id && <ChecklistItemPanel scope={scope} item={item} onChanged={reload} />}
                </View>
              );
            })}

            {canEdit === 'allowed' &&
              (addingTo === checklist.id ? (
                <View style={[styles.addRow, {borderTopColor: tokens.hairline}]}>
                  <View style={styles.flex}>
                    <TextField
                      placeholder="New item"
                      value={newItem}
                      onChangeText={setNewItem}
                      autoFocus
                      returnKeyType="done"
                      maxLength={255}
                      accessibilityLabel="New item"
                    />
                  </View>
                  <Button
                    label="Add"
                    size="sm"
                    disabled={!online || newItem.trim() === '' || acting != null}
                    onPress={() =>
                      void run(
                        `add-${checklist.id}`,
                        () => addChecklistItem(scope, checklist.id, newItem.trim()),
                        () => {
                          setNewItem('');
                          setAddingTo(null);
                        },
                      )
                    }
                  />
                </View>
              ) : (
                <Pressable
                  onPress={() => {
                    setAddingTo(checklist.id);
                    setNewItem('');
                  }}
                  disabled={!online}
                  style={[styles.addTrigger, {borderTopColor: tokens.hairline}]}
                  accessibilityRole="button"
                >
                  <Text variant="bodySm" color={online ? 'brand' : 'disabled'}>
                    + Add item
                  </Text>
                </Pressable>
              ))}
          </View>
        );
      })}

      {canEdit === 'allowed' &&
        (newList != null ? (
          <View style={styles.addRow}>
            <View style={styles.flex}>
              <TextField
                value={newList}
                onChangeText={setNewList}
                placeholder="Checklist name"
                maxLength={100}
                autoFocus
                accessibilityLabel="New checklist name"
              />
            </View>
            <Button label="Create" size="sm" disabled={!online || newList.trim() === ''} onPress={() => void run('new-list', () => createChecklist(scope, taskId, newList.trim()), () => setNewList(null))} />
          </View>
        ) : (
          <Button label="Add checklist" variant="ghost" size="sm" disabled={!online} onPress={() => setNewList('')} />
        ))}

      <ConfirmActionSheet
        visible={confirmDeleteListId != null}
        title="Delete this checklist?"
        summary="All its items are removed. Required items need checklist configuration rights."
        confirmLabel="Delete"
        destructive
        busy={acting === 'del-list'}
        onClose={() => setConfirmDeleteListId(null)}
        onConfirm={() => {
          if (confirmDeleteListId == null) {
            return;
          }
          const targetId = confirmDeleteListId;
          setConfirmDeleteListId(null);
          void run('del-list', () => deleteChecklist(scope, targetId));
        }}
      />
    </View>
  );
}

function SmallBtn({label, a11y, onPress, disabled, danger}: {label: string; a11y?: string; onPress: () => void; disabled?: boolean; danger?: boolean}): React.JSX.Element {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{disabled: disabled === true}} style={styles.small}>
      <Text variant="bodySm" color={disabled === true ? 'disabled' : danger === true ? 'danger' : 'brand'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  gap: {gap: spacing.sm},
  topRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  inline: {flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap'},
  notice: {padding: spacing.sm, borderRadius: radius.md, gap: 2},
  card: {borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.base, gap: spacing.xs},
  listActions: {flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.sm},
  itemRow: {flexDirection: 'row', alignItems: 'center', paddingRight: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth},
  checkHit: {width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  checkbox: {width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  itemBody: {flex: 1, minHeight: 44, justifyContent: 'center', paddingVertical: 6, gap: 2},
  struck: {textDecorationLine: 'line-through'},
  addRow: {flexDirection: 'row', alignItems: 'center', padding: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm},
  addTrigger: {padding: spacing.base, borderTopWidth: StyleSheet.hairlineWidth},
  small: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4},
  flex: {flex: 1},
});
