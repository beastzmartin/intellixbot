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
import {Alert, Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {ProgressBar} from '../../../components/charts';
import {DateField} from '../../../components/DateField';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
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
  const [queued, setQueued] = useState<ReadonlyArray<OutboxMutation>>([]);
  const [taskOptions, setTaskOptions] = useState<Array<{id: string; label: string}>>([]);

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
        Alert.alert('Not changed', result.problem?.detail ?? 'The server refused this.');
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
        Alert.alert('Open tasks remain', detail ?? 'Some tasks in this milestone are not done.', [
          {text: 'Cancel', style: 'cancel'},
          {text: 'Complete anyway', onPress: () => void run(`force-${m.id}`, () => updateMilestone(scope, project.id, m.id, {status, forceCompleteWithPendingTasks: true}))},
        ]);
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
  const input = [styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}];

  return (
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
            <TextInput value={form.title} onChangeText={t => setForm({...form, title: t})} placeholder="Milestone title" placeholderTextColor={tokens.textDisabled} maxLength={160} accessibilityLabel="Milestone title" style={input} />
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
          <View key={m.id} style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
            <View style={styles.row}>
              <Text style={styles.flex}>{m.title}</Text>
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
                    <Pressable key={s} onPress={() => void setStatus(m, s)} disabled={m.status === s || busy != null} accessibilityRole="radio" accessibilityState={{selected: m.status === s}} style={[styles.chip, {borderColor: m.status === s ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: m.status === s ? tokens.brandPrimary : 'transparent'}]}>
                      <Text variant="bodySm" color={m.status === s ? 'onBrand' : 'secondary'}>
                        {label(s)}
                      </Text>
                    </Pressable>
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
                    onPress={() => Alert.alert(`Delete milestone “${m.title}”?`, 'Its tasks stay in the project.', [{text: 'Cancel', style: 'cancel'}, {text: 'Delete', style: 'destructive', onPress: () => void run('del', () => deleteMilestone(scope, project.id, m.id))}])}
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
  );
}

const styles = StyleSheet.create({
  body: {padding: spacing.base, gap: spacing.sm, paddingBottom: spacing.xl * 2},
  form: {gap: spacing.xs},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  card: {borderWidth: 0.5, borderRadius: radius.md, padding: spacing.sm, gap: 4},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  flex: {flex: 1},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  chip: {minHeight: 40, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: spacing.sm, justifyContent: 'center'},
});
