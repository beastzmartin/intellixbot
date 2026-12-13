/**
 * Multi-select and bulk actions for task list views (repo unit 10, closes MOB4-004).
 *
 * - Selection starts from a visible "Select" button (no gesture needed) or a
 *   long press; every row then announces itself as a checkbox.
 * - Actions are offered from capabilities: complete, archive / unarchive,
 *   trash, assign, label, move to project. Online only.
 * - Results are per task (bulkOutcome.ts): tasks that failed, or that the
 *   server did not confirm, stay selected; only confirmed failures are offered
 *   for retry, after unconfirmed ones were re-read.
 * - Selection clears when the workspace changes (the list remounts with the scope).
 */

import React, {useCallback, useMemo, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {bulkMoveProject, bulkTasks} from '../api/collaboration';
import {fetchTaskDetail} from '../api/tasks';
import {describeSummary, remainingSelection, retryableIds, summarise, type BulkActionKind, type BulkTarget, type OutcomeMap} from '../collab/bulkOutcome';
import {MAX_BULK_SELECTION, runBulk} from '../collab/bulkRunner';
import {labelOptions, memberOptions, projectOptions} from '../collab/pickerState';
import {OptionPickerSheet} from '../pickers/OptionPickerSheet';
import {loadStateOf, usePickerContext} from '../pickers/TaskPickerFields';

export interface BulkSelectionState {
  active: boolean;
  selected: ReadonlySet<string>;
  toggle: (id: string) => void;
  start: (id?: string) => void;
  clear: () => void;
  setSelected: (ids: ReadonlyArray<string>) => void;
}

export function useBulkSelection(): BulkSelectionState {
  const [active, setActive] = useState(false);
  const [selected, setSel] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((id: string) => {
    setSel(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else if (next.size < MAX_BULK_SELECTION) {
        next.add(id);
      }
      return next;
    });
  }, []);
  const start = useCallback((id?: string) => {
    setActive(true);
    if (id != null) {
      setSel(new Set([id]));
    }
  }, []);
  const clear = useCallback(() => {
    setActive(false);
    setSel(new Set());
  }, []);
  const setSelected = useCallback((ids: ReadonlyArray<string>) => setSel(new Set(ids)), []);
  return {active, selected, toggle, start, clear, setSelected};
}

type Picker = 'assign' | 'label' | 'move' | null;

const CONFIRM: Partial<Record<BulkActionKind, string>> = {
  trash: 'Move the selected tasks to trash?',
  archive: 'Archive the selected tasks?',
};

export function BulkActionBar({
  scope,
  selection,
  visibleIds,
  variant,
  onDone,
}: {
  scope: ConfirmedScope;
  selection: BulkSelectionState;
  visibleIds: ReadonlyArray<string>;
  /** 'archive' offers unarchive instead of complete/archive. */
  variant: 'active' | 'archive';
  /** Re-read the list (and anything showing these tasks). */
  onDone: () => void;
}): React.JSX.Element | null {
  const tokens = useTheme();
  const online = useIsOnline();
  const canBulk = useCapability('tasks.bulk', scope) === 'allowed';
  const canComplete = useCapability('tasks.complete', scope) === 'allowed';
  const canArchive = useCapability('tasks.archive', scope) === 'allowed';
  const canRestore = useCapability('tasks.restore', scope) === 'allowed';
  const canTrash = useCapability('tasks.trash', scope) === 'allowed';
  const canAssign = useCapability('tasks.assign', scope) === 'allowed';
  const canLabel = useCapability('labels.attach', scope) === 'allowed';
  const canMove = useCapability('tasks.bulkMove', scope) === 'allowed';
  const [running, setRunning] = useState<BulkActionKind | null>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [pendingConfirm, setPendingConfirm] = useState<BulkActionKind | null>(null);
  const [last, setLast] = useState<{target: BulkTarget; outcomes: OutcomeMap} | null>(null);
  const ctx = usePickerContext(scope, null, picker != null);

  const ids = useMemo(() => [...selection.selected], [selection.selected]);

  const run = useCallback(
    async (target: BulkTarget, taskIds: string[]) => {
      if (running != null || taskIds.length === 0) {
        return; // double-tap guard
      }
      setRunning(target.kind);
      try {
        const {outcomes, abandoned} = await runBulk(
          {
            bulk: body => bulkTasks(scope, body),
            bulkMove: body => bulkMoveProject(scope, body),
            readTask: async id => {
              const r = await fetchTaskDetail(scope, id, new AbortController().signal);
              if (r == null) {
                return {row: null, gone: false};
              }
              return r.ok ? {row: r.data, gone: false} : {row: null, gone: r.status === 404};
            },
          },
          target,
          taskIds,
        );
        if (abandoned) {
          return;
        }
        setLast({target, outcomes});
        const remaining = remainingSelection(outcomes);
        selection.setSelected(remaining);
        invalidateScoped(['me-tasks'], scope);
        invalidateScoped(['workload'], scope);
        for (const id of taskIds) {
          invalidateScoped(['task-detail', id], scope);
        }
        onDone();
      } finally {
        setRunning(null);
      }
    },
    [running, scope, selection, onDone],
  );

  const confirmAndRun = (kind: BulkActionKind): void => {
    const msg = CONFIRM[kind];
    if (msg == null) {
      void run({kind}, ids);
      return;
    }
    setPendingConfirm(kind);
  };

  if (!selection.active) {
    return null;
  }

  const summary = last != null ? summarise(last.outcomes) : null;
  const retry = last != null ? retryableIds(last.outcomes) : [];
  const failedLines = last != null ? Object.entries(last.outcomes).filter(([, o]) => o.status !== 'succeeded') : [];
  const disabled = !online || !canBulk || ids.length === 0 || running != null;

  return (
    <View style={[styles.bar, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline}]} accessibilityRole="toolbar">
      <View style={styles.head}>
        <Text variant="labelSm" accessibilityLiveRegion="polite">
          {ids.length} selected
        </Text>
        <View style={styles.row}>
          <Button label="All" variant="ghost" size="sm" onPress={() => selection.setSelected(visibleIds.slice(0, MAX_BULK_SELECTION))} accessibilityLabel="Select all shown tasks" />
          <Button label="Done" variant="ghost" size="sm" onPress={() => { setLast(null); selection.clear(); }} accessibilityLabel="Leave selection" />
        </View>
      </View>

      {summary != null && last != null && (
        <View style={[styles.result, {backgroundColor: summary.failed + summary.unknown > 0 ? tokens.semanticWarningSurface : tokens.surfaceSecondary}]} accessibilityLiveRegion="polite">
          <Text variant="bodySm">{describeSummary(last.target.kind, summary)}</Text>
          {failedLines.slice(0, 5).map(([id, o]) => (
            <Text key={id} variant="bodySm" color={o.status === 'failed' ? 'danger' : 'muted'} numberOfLines={2}>
              {o.status === 'failed' ? o.message : 'Not confirmed by the server: check this task before trying again.'}
            </Text>
          ))}
          {retry.length > 0 && <Button label={`Retry ${retry.length} failed`} size="sm" variant="secondary" disabled={disabled} onPress={() => void run(last.target, retry)} />}
        </View>
      )}

      {!online && (
        <Text variant="bodySm" color="muted">
          Bulk actions need a connection.
        </Text>
      )}
      {online && !canBulk && (
        <Text variant="bodySm" color="muted">
          You can select tasks, but changing several at once needs the “update tasks” permission.
        </Text>
      )}

      <View style={styles.actions}>
        {variant === 'active' && canComplete && <Button label="Complete" size="sm" loading={running === 'complete'} disabled={disabled} onPress={() => confirmAndRun('complete')} />}
        {variant === 'active' && canArchive && <Button label="Archive" size="sm" variant="secondary" loading={running === 'archive'} disabled={disabled} onPress={() => confirmAndRun('archive')} />}
        {variant === 'archive' && canRestore && <Button label="Unarchive" size="sm" loading={running === 'unarchive'} disabled={disabled} onPress={() => confirmAndRun('unarchive')} />}
        {canTrash && <Button label="Trash" size="sm" variant="destructive" loading={running === 'trash'} disabled={disabled} onPress={() => confirmAndRun('trash')} />}
        {variant === 'active' && canAssign && <Button label="Assign" size="sm" variant="secondary" loading={running === 'assign'} disabled={disabled} onPress={() => setPicker('assign')} />}
        {variant === 'active' && canLabel && <Button label="Label" size="sm" variant="secondary" loading={running === 'label'} disabled={disabled} onPress={() => setPicker('label')} />}
        {variant === 'active' && canMove && <Button label="Move" size="sm" variant="secondary" loading={running === 'move'} disabled={disabled} onPress={() => setPicker('move')} />}
      </View>

      {picker != null && (
        <OptionPickerSheet
          visible
          title={picker === 'assign' ? 'Assign to' : picker === 'label' ? 'Add label' : 'Move to project'}
          options={ctx.data == null ? [] : picker === 'assign' ? memberOptions(ctx.data.eligibleMembers) : picker === 'label' ? labelOptions(ctx.data) : projectOptions(ctx.data)}
          state={loadStateOf(ctx)}
          errorMessage={ctx.error}
          onRetry={ctx.refresh}
          mode="single"
          selected={[]}
          allowClear={picker === 'move'}
          onDismiss={() => setPicker(null)}
          onConfirm={chosen => {
            const kind: BulkActionKind = picker === 'assign' ? 'assign' : picker === 'label' ? 'label' : 'move';
            setPicker(null);
            const targetId = chosen[0] ?? null;
            if (kind !== 'move' && targetId == null) {
              return;
            }
            void run({kind, targetId}, ids);
          }}
        />
      )}

      {pendingConfirm != null && (
        <ConfirmActionSheet
          visible
          title={CONFIRM[pendingConfirm] ?? 'Confirm action'}
          summary={`${ids.length} selected task${ids.length === 1 ? '' : 's'} will be ${pendingConfirm === 'trash' ? 'moved to trash' : 'archived'}.`}
          confirmLabel={pendingConfirm === 'trash' ? 'Move to trash' : 'Archive'}
          destructive={pendingConfirm === 'trash'}
          busy={running === pendingConfirm}
          onClose={() => setPendingConfirm(null)}
          onConfirm={() => {
            const targetKind = pendingConfirm;
            setPendingConfirm(null);
            void run({kind: targetKind}, ids);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {borderTopWidth: 0.5, padding: spacing.sm, gap: spacing.xs},
  head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  row: {flexDirection: 'row', gap: spacing.xs},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  result: {borderRadius: radius.md, padding: spacing.sm, gap: 2},
});
