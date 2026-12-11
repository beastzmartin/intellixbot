/**
 * Project milestones (repo unit 12): list in server order, create, reorder
 * (Up / Down → POST …/milestones/reorder with the full list), status,
 * dependencies, task assignment, delete.
 *
 * Status changes are the one milestone write that may be queued offline
 * (DEC-141): the replay applies only if the milestone still has the status it
 * was changed from. Completing with open tasks is refused by the server; the
 * person can then explicitly complete anyway (forceCompleteWithPendingTasks).
 */

import React, {useCallback, useEffect, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {ProgressBar} from '../../../components/charts';
import {DateField} from '../../../components/DateField';
import {SyncNotice} from '../../../components/SyncNotice';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {queryWorkspaceTasks} from '../../tasks/api/collaboration';
import {OptionPickerSheet} from '../../tasks/pickers/OptionPickerSheet';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  addMilestoneDependency,
  assignMilestoneTasks,
  createMilestone,
  deleteMilestone,
  fetchMilestones,
  MILESTONE_STATUSES,
  removeMilestoneDependency,
  reorderMilestones,
  updateMilestone,
} from '../api';
import {canProject, label} from '../logic';
import {MilestonesSchema, type Milestone, type ProjectDetail, type ProjectPermissions} from '../schemas';

type Write = Promise<{result: {ok: boolean; status?: number; problem?: {detail?: string | undefined; code?: string | undefined}}; stillCurrent: boolean}>;

export function MilestonesTab({scope, project, perms}: {scope: ConfirmedScope; project: ProjectDetail; perms: ProjectPermissions | undefined}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canManage = canProject(useCapability('projects.update', scope), perms, 'manage_milestones');
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<{title: string; date: string} | null>(null);
  const [picker, setPicker] = useState<{kind: 'dep' | 'tasks'; milestone: Milestone} | null>(null);
  const [confirmForce, setConfirmForce] = useState<{milestone: Milestone; status: string; detail: string} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Milestone | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [queued, setQueued] = useState<ReadonlyArray<OutboxMutation>>([]);
  const [taskOptions, setTaskOptions] = useState<Array<{id: string; label: string}>>([]);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const q = useCachedScopedQuery({
    scope,
    key: ['project-milestones', project.id],
    enabled: true,
    namespace: `project-milestones:${project.id}`,
    schema: MilestonesSchema,
    load: useCallback((signal: AbortSignal) => fetchMilestones(scope, project.id, signal), [scope, project.id]),
  });

  useEffect(() => {
    void outboxQueue.ensureLoaded().then(() => setQueued(outboxQueue.getForScope(scope)));
    return outboxQueue.subscribe(() => setQueued(outboxQueue.getForScope(scope)));
  }, [scope]);
  const pending = queued.filter((m): m is Extract<OutboxMutation, {kind: 'milestone.status'}> => m.kind === 'milestone.status' && m.payload.projectId === project.id);

  const reload = useCallback(() => {
    invalidateScoped(['project-milestones', project.id], scope);
    invalidateScoped(['project', project.id], scope);
    q.refresh();
  }, [scope, project.id, q]);

  const run = async (name: string, op: () => Write, after?: () => void, onRefused?: (code: string | undefined, detail: string | undefined) => boolean): Promise<void> => {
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
      } else if (onRefused?.(result.problem?.code, result.problem?.detail) !== true) {
        setNotice(result.problem?.detail ?? 'The server refused this.');
      }
      reload();
    } finally {
      setBusy(null);
    }
  };

  const setStatus = async (m: Milestone, status: string): Promise<void> => {
    if (!online) {
      await outboxQueue.enqueueMilestoneStatus(scope, {projectId: project.id, milestoneId: m.id, status, fromStatus: m.status});
      return;
    }
    await run(`status-${m.id}`, () => updateMilestone(scope, project.id, m.id, {status}), undefined, (code, detail) => {
      if (status === 'COMPLETED' && code != null && /PENDING|OPEN|INCOMPLETE/.test(code)) {
        setConfirmForce({
          milestone: m,
          status,
          detail: detail ?? 'Some tasks in this milestone are not done.',
        });
        return true;
      }
      return false;
    });
  };

  const move = (ids: string[], id: string, dir: 'up' | 'down'): void => {
    const i = ids.indexOf(id);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= ids.length) {
      return;
    }
    const next = [...ids];
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    void run('order', () => reorderMilestones(scope, project.id, next));
  };

  const openTaskPicker = async (m: Milestone): Promise<void> => {
    const r = await queryWorkspaceTasks(scope, {projectId: project.id, limit: 100});
    setTaskOptions(r != null && r.ok ? r.data.data.map(t => ({id: t.id, label: `${t.taskKey != null ? `${t.taskKey} · ` : ''}${t.title}`})) : []);
    setPicker({kind: 'tasks', milestone: m});
  };

  const milestones = [...(q.data ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const ids = milestones.map(m => m.id);

  return (
    <View style={styles.flex}>
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
      {pending.map(p => (
        <Text key={p.localMutationId} variant="bodySm" color={p.status === 'conflict' || p.status === 'failed' ? 'danger' : 'muted'}>
          Milestone status {label(p.payload.status)}: {p.status === 'queued' || p.status === 'syncing' ? 'waiting to sync' : p.lastError ?? 'not applied'}
        </Text>
      ))}
      {canManage &&
        (form != null ? (
          <View style={styles.form}>
            <TextField
              value={form.title}
              onChangeText={t => setForm({...form, title: t})}
              placeholder="Milestone title"
              maxLength={160}
              accessibilityLabel="Milestone title"
            />
            <DateField label="Target date" value={form.date} onChange={d => setForm({...form, date: d})} />
            <View style={styles.actions}>
              <Button label="Cancel" variant="ghost" size="sm" onPress={() => setForm(null)} />
              <Button
                label="Create"
                size="sm"
                disabled={!online || form.title.trim() === '' || !/^\d{4}-\d{2}-\d{2}$/.test(form.date)}
                loading={busy === 'create'}
                onPress={() => void run('create', () => createMilestone(scope, project.id, {title: form.title.trim(), targetDate: `${form.date}T00:00:00.000Z`}), () => setForm(null))}
              />
            </View>
          </View>
        ) : (
          <Button label="New milestone" variant="secondary" size="sm" disabled={!online} onPress={() => setForm({title: '', date: ''})} />
        ))}
      {q.data == null && (q.status === 'loading' ? <ScreenState kind="loading" /> : <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={reload} />)}
      {q.data != null && milestones.length === 0 && <ScreenState kind="empty" message="No milestones yet." />}
      {milestones.map((m, i) => {
        const late = m.status !== 'COMPLETED' && Date.parse(m.targetDate) < Date.now();
        return (
          <View key={m.id} style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
            <View style={styles.row}>
              <Text variant="labelMd" style={styles.flex}>
                {m.title}
              </Text>
              <StatusTag label={label(m.status)} semantic={m.status === 'COMPLETED' ? 'success' : late ? 'danger' : 'neutral'} />
            </View>
            <Text variant="bodySm" color={late ? 'danger' : 'muted'}>
              Target {m.targetDate.slice(0, 10)}
              {m.taskCount != null ? ` · ${m.completedTaskCount ?? 0}/${m.taskCount} tasks` : ''}
              {(m.dependencies ?? []).length > 0 ? ` · after ${(m.dependencies ?? []).map(d => milestones.find(x => x.id === d.dependsOnMilestoneId)?.title ?? 'another milestone').join(', ')}` : ''}
            </Text>
            <ProgressBar value={m.progress} max={100} valueLabel={`${m.progress}%`} />
            {canManage && (
              <>
                <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel="Milestone status">
                  {MILESTONE_STATUSES.map(s => (
                    <Chip
                      key={s}
                      label={label(s)}
                      selected={m.status === s}
                      role="radio"
                      disabled={m.status === s || busy != null}
                      onPress={() => void setStatus(m, s)}
                    />
                  ))}
                </View>
                <View style={styles.actions}>
                  <Button label="Up" variant="ghost" size="sm" accessibilityLabel={`Move ${m.title} up`} disabled={!online || i === 0} onPress={() => move(ids, m.id, 'up')} />
                  <Button label="Down" variant="ghost" size="sm" accessibilityLabel={`Move ${m.title} down`} disabled={!online || i === milestones.length - 1} onPress={() => move(ids, m.id, 'down')} />
                  <Button label="Depends on…" variant="ghost" size="sm" disabled={!online || milestones.length < 2} onPress={() => setPicker({kind: 'dep', milestone: m})} />
                  <Button label="Add tasks" variant="ghost" size="sm" disabled={!online} onPress={() => void openTaskPicker(m)} />
                  <Button
                    label="Delete"
                    variant="ghost"
                    size="sm"
                    disabled={!online}
                    onPress={() => setConfirmDelete(m)}
                  />
                </View>
                {(m.dependencies ?? []).map(d => (
                  <Button
                    key={d.dependsOnMilestoneId}
                    label={`Remove dependency on ${milestones.find(x => x.id === d.dependsOnMilestoneId)?.title ?? 'milestone'}`}
                    variant="ghost"
                    size="sm"
                    disabled={!online}
                    onPress={() => void run('undep', () => removeMilestoneDependency(scope, project.id, m.id, d.dependsOnMilestoneId))}
                  />
                ))}
              </>
            )}
          </View>
        );
      })}
      {picker != null && (
        <OptionPickerSheet
          visible
          title={picker.kind === 'dep' ? `“${picker.milestone.title}” depends on` : `Add tasks to “${picker.milestone.title}”`}
          options={picker.kind === 'dep' ? milestones.filter(x => x.id !== picker.milestone.id).map(x => ({id: x.id, label: x.title})) : taskOptions}
          state="ready"
          mode={picker.kind === 'dep' ? 'single' : 'multiple'}
          selected={[]}
          emptyMessage={picker.kind === 'dep' ? 'No other milestones.' : 'No tasks in this project yet.'}
          onDismiss={() => setPicker(null)}
          onConfirm={chosen => {
            const p = picker;
            setPicker(null);
            if (chosen.length === 0) {
              return;
            }
            if (p.kind === 'dep') {
              // The server rejects cycles; its message is shown.
              void run('dep', () => addMilestoneDependency(scope, project.id, p.milestone.id, chosen[0] as string));
            } else {
              void run('tasks', () => assignMilestoneTasks(scope, project.id, p.milestone.id, chosen));
            }
          }}
        />
      )}
    </ScrollView>

    {confirmForce != null && (
      <ConfirmActionSheet
        visible
        title="Open tasks remain"
        summary={confirmForce.detail}
        confirmLabel="Complete anyway"
        busy={busy === `force-${confirmForce.milestone.id}`}
        onClose={() => setConfirmForce(null)}
        onConfirm={() => {
          const target = confirmForce;
          setConfirmForce(null);
          void run(`force-${target.milestone.id}`, () =>
            updateMilestone(scope, project.id, target.milestone.id, {
              status: target.status,
              forceCompleteWithPendingTasks: true,
            }),
          );
        }}
      />
    )}

    {confirmDelete != null && (
      <ConfirmActionSheet
        visible
        title={`Delete milestone “${confirmDelete.title}”?`}
        summary="Its tasks stay in the project."
        confirmLabel="Delete"
        destructive
        busy={busy === 'del'}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          void run('del', () => deleteMilestone(scope, project.id, target.id));
        }}
      />
    )}

    {notice != null && <Toast message={notice} />}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    padding: spacing.base,
    gap: spacing.sm,
    paddingBottom: spacing.xl * 2,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  form: {gap: spacing.xs},
  card: {borderRadius: radius.md, padding: spacing.md, gap: 6},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  flex: {flex: 1},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
});
