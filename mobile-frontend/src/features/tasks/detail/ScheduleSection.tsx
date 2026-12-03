/**
 * Recurrence and reminders on the task Details tab (repo unit 11).
 *
 * Recurrence: GET/PUT/PATCH/DELETE /tasks/{id}/recurrence. Only DTO fields are
 * offered (recurrenceForm.ts). The next date shown is the one the server
 * returned (`nextOccurrenceAt`); the backend has no multi-date preview
 * (MOB11-001). POST …/recurrence/next creates the next task, so it is only
 * sent from an explicit, confirmed action. For an occurrence of a series the
 * person chooses the edit scope (this one / this and following / whole series).
 * Reminders: GET /tasks/{id}/reminders (with delivery logs), PUT to replace.
 * The server may cap or replace custom reminders without saying so, so the app
 * re-reads and explains the difference. Delivery logs come from
 * GET …/reminders/logs.
 * Everything here is online only.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Alert, Pressable, StyleSheet, Switch, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {DateField} from '../../../components/DateField';
import {Button} from '../../../design/components/Button';
import {Segmented} from '../../../design/components/Segmented';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskDetail} from '../api/schemas';
import {
  createNextOccurrence,
  deleteRecurrence,
  fetchRecurrence,
  fetchReminderLogs,
  fetchReminders,
  patchRecurrence,
  putRecurrence,
  putReminders,
  type RecurrenceBody,
} from '../api/unit11';
import type {RecurrenceRule, ReminderDeliveryLog, RemindersWithLogs} from '../api/unit11Schemas';
import {REMINDER_PRESETS, explainScheduled, reminderLabel, remindersBody} from '../collab/completionRules';
import {
  RECURRENCE_TYPES,
  WEEK_DAYS,
  bodyFromForm,
  describeRule,
  emptyForm,
  formFromRule,
  serverNextDates,
  validateForm,
  type FormIssue,
  type RecurrenceForm,
} from '../collab/recurrenceForm';

const TYPE_LABEL: Record<(typeof RECURRENCE_TYPES)[number], string> = {
  DAILY: 'Daily',
  WEEKDAYS: 'Weekdays',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  YEARLY: 'Yearly',
  CUSTOM: 'Every N days',
};

function todayKey(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

export function ScheduleSection({scope, task, onChanged}: {scope: ConfirmedScope; task: TaskDetail; onChanged: () => void}): React.JSX.Element {
  return (
    <View style={styles.wrap}>
      <RecurrenceCard scope={scope} task={task} onChanged={onChanged} />
      <RemindersCard scope={scope} task={task} />
    </View>
  );
}

function RecurrenceCard({scope, task, onChanged}: {scope: ConfirmedScope; task: TaskDetail; onChanged: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canEdit = useCapability('tasks.schedule', scope) === 'allowed';
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<RecurrenceForm>(emptyForm());
  const [issues, setIssues] = useState<FormIssue[]>([]);
  const [scopeChoice, setScopeChoice] = useState<NonNullable<RecurrenceBody['editScope']>>('ENTIRE_SERIES');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isOccurrence = task.isRecurrenceOccurrence === true || (task.recurrenceSeriesId != null && task.recurrenceSeriesId !== task.id);

  const q = useScopedQuery<RecurrenceRule | null>({
    scope,
    key: ['task-recurrence', task.id],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchRecurrence(scope, task.id, signal), [scope, task.id]),
  });
  const rule = q.data ?? null;
  const timezone = rule?.timezone ?? task.dueTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';

  const after = useCallback(() => {
    invalidateScoped(['task-recurrence', task.id], scope);
    invalidateScoped(['task-detail', task.id], scope);
    q.refresh();
    onChanged();
  }, [scope, task.id, q, onChanged]);

  const run = async (name: string, op: () => Promise<{result: {ok: boolean; problem?: {detail?: string | undefined; fieldIssues?: Array<{field?: string | undefined; message: string}> | undefined}}; stillCurrent: boolean}>, done?: () => void): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(name);
    setError(null);
    try {
      const {result, stillCurrent} = await op();
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        done?.();
      } else {
        const fi = result.problem?.fieldIssues ?? [];
        if (fi.length > 0) {
          setIssues(fi.map(i => ({field: (i.field as keyof RecurrenceForm) ?? 'recurrenceType', message: i.message})));
        }
        setError(result.problem?.detail ?? 'The repeat settings were not saved.');
      }
      after();
    } finally {
      setBusy(null);
    }
  };

  const save = (): void => {
    const found = validateForm(form, todayKey());
    setIssues(found);
    if (found.length > 0) {
      return;
    }
    void run('save', () => putRecurrence(scope, task.id, bodyFromForm(form, timezone, isOccurrence ? scopeChoice : undefined)), () => setEditing(false));
  };

  const issue = (f: keyof RecurrenceForm): string | null => issues.find(i => i.field === f)?.message ?? null;
  const next = rule != null ? serverNextDates(rule) : [];

  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <View style={styles.head}>
        <Text variant="labelSm">Repeat</Text>
        {canEdit && !editing && (
          <Button
            label={rule == null ? 'Set up' : 'Edit'}
            variant="ghost"
            size="sm"
            disabled={!online || q.status === 'loading'}
            onPress={() => {
              setForm(rule != null ? formFromRule(rule) : emptyForm());
              setIssues([]);
              setEditing(true);
            }}
          />
        )}
      </View>
      {q.status === 'loading' && q.data == null && <Text variant="bodySm" color="muted">Loading…</Text>}
      {q.data == null && q.status !== 'loading' && q.status !== 'ready' && <Text variant="bodySm" color="muted">{q.error ?? 'Repeat settings could not be loaded.'}</Text>}
      {!editing && q.status === 'ready' && rule == null && <Text variant="bodySm" color="muted">Does not repeat.</Text>}
      {!editing && rule != null && (
        <>
          <Text>{describeRule(rule)}</Text>
          {next.length > 0 ? (
            next.map(d => (
              <Text key={d} variant="bodySm" color="secondary">
                Next: {new Date(d).toLocaleString()}
              </Text>
            ))
          ) : (
            <Text variant="bodySm" color="muted">
              No next date scheduled.
            </Text>
          )}
          {rule.occurrenceCount != null && (
            <Text variant="bodySm" color="muted">
              {rule.occurrenceCount} created so far
            </Text>
          )}
          {canEdit && (
            <View style={styles.actions}>
              <Button
                label={rule.status === 'PAUSED' ? 'Resume' : 'Pause'}
                variant="secondary"
                size="sm"
                loading={busy === 'pause'}
                disabled={!online || busy != null || rule.status === 'COMPLETED'}
                onPress={() => void run('pause', () => patchRecurrence(scope, task.id, {status: rule.status === 'PAUSED' ? 'ACTIVE' : 'PAUSED'}))}
              />
              <Button
                label="Create next now"
                variant="secondary"
                size="sm"
                loading={busy === 'next'}
                disabled={!online || busy != null || rule.status !== 'ACTIVE'}
                onPress={() =>
                  Alert.alert('Create the next occurrence now?', 'A new task is created immediately for the next date in this series.', [
                    {text: 'Cancel', style: 'cancel'},
                    {text: 'Create', onPress: () => void run('next', () => createNextOccurrence(scope, task.id))},
                  ])
                }
              />
              <Button
                label="Stop repeating"
                variant="destructive"
                size="sm"
                loading={busy === 'delete'}
                disabled={!online || busy != null}
                onPress={() =>
                  Alert.alert('Stop repeating?', 'Tasks already created stay. No new ones will be created.', [
                    {text: 'Cancel', style: 'cancel'},
                    {text: 'Stop', style: 'destructive', onPress: () => void run('delete', () => deleteRecurrence(scope, task.id))},
                  ])
                }
              />
            </View>
          )}
        </>
      )}

      {editing && (
        <View style={styles.form}>
          <View style={styles.days} accessibilityRole="radiogroup">
            {RECURRENCE_TYPES.map(t => {
              const on = form.recurrenceType === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => setForm(f => ({...f, recurrenceType: t}))}
                  accessibilityRole="radio"
                  accessibilityState={{selected: on}}
                  accessibilityLabel={TYPE_LABEL[t]}
                  style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]}
                >
                  <Text variant="bodySm" color={on ? 'onBrand' : 'secondary'}>
                    {TYPE_LABEL[t]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {(form.recurrenceType === 'DAILY' || form.recurrenceType === 'WEEKLY' || form.recurrenceType === 'MONTHLY' || form.recurrenceType === 'YEARLY') && (
            <NumberField label="Repeat every" value={form.frequency} onChange={v => setForm(f => ({...f, frequency: v}))} error={issue('frequency')} />
          )}
          {form.recurrenceType === 'CUSTOM' && <NumberField label="Every how many days" value={form.intervalDays} onChange={v => setForm(f => ({...f, intervalDays: v}))} error={issue('intervalDays')} />}
          {form.recurrenceType === 'WEEKLY' && (
            <View>
              <View style={styles.days}>
                {WEEK_DAYS.map(d => {
                  const on = form.daysOfWeek.includes(d);
                  return (
                    <Pressable
                      key={d}
                      onPress={() => setForm(f => ({...f, daysOfWeek: on ? f.daysOfWeek.filter(x => x !== d) : [...f.daysOfWeek, d]}))}
                      accessibilityRole="checkbox"
                      accessibilityState={{checked: on}}
                      accessibilityLabel={d}
                      style={[styles.day, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]}
                    >
                      <Text variant="bodySm" color={on ? 'onBrand' : 'secondary'}>
                        {d.charAt(0) + d.slice(1).toLowerCase()}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {issue('daysOfWeek') != null && <Text variant="bodySm" color="danger">{issue('daysOfWeek')}</Text>}
            </View>
          )}
          {form.recurrenceType === 'MONTHLY' && (
            <>
              <NumberField label="Day of month (empty = due date's day)" value={form.dayOfMonth} onChange={v => setForm(f => ({...f, dayOfMonth: v}))} error={issue('dayOfMonth')} />
              <Text variant="bodySm" color="secondary">When a month is shorter</Text>
              <Segmented
                options={[
                  {value: 'CLAMP', label: 'Last possible day'},
                  {value: 'LAST_DAY', label: 'Always last day'},
                  {value: 'SKIP', label: 'Skip month'},
                ]}
                value={form.monthDayPolicy}
                onChange={v => setForm(f => ({...f, monthDayPolicy: v}))}
              />
            </>
          )}
          <Text variant="bodySm" color="secondary">Next task is created</Text>
          <Segmented
            options={[
              {value: 'SCHEDULE_BASED', label: 'On schedule'},
              {value: 'COMPLETION_BASED', label: 'After completion'},
            ]}
            value={form.behavior}
            onChange={v => setForm(f => ({...f, behavior: v}))}
          />
          <Text variant="bodySm" color="secondary">Ends</Text>
          <Segmented
            options={[
              {value: 'NEVER', label: 'Never'},
              {value: 'UNTIL_DATE', label: 'On a date'},
              {value: 'COUNT', label: 'After N times'},
            ]}
            value={form.endMode}
            onChange={v => setForm(f => ({...f, endMode: v}))}
          />
          {form.endMode === 'UNTIL_DATE' && <DateField label="End date" value={form.endsOn} onChange={v => setForm(f => ({...f, endsOn: v}))} error={issue('endsOn')} />}
          {form.endMode === 'COUNT' && <NumberField label="Number of times (1–500)" value={form.maxOccurrences} onChange={v => setForm(f => ({...f, maxOccurrences: v}))} error={issue('maxOccurrences')} />}
          <View style={styles.switchRow}>
            <Text style={styles.flex}>Skip dates missed while paused</Text>
            <Switch value={form.skipMissedOccurrences} onValueChange={v => setForm(f => ({...f, skipMissedOccurrences: v}))} accessibilityLabel="Skip missed dates" />
          </View>
          <Text variant="bodySm" color="muted">
            Time zone: {timezone}
          </Text>
          {isOccurrence && (
            <>
              <Text variant="bodySm" color="secondary">Apply to</Text>
              <Segmented
                options={[
                  {value: 'THIS_ONLY', label: 'This task'},
                  {value: 'THIS_AND_FOLLOWING', label: 'This and later'},
                  {value: 'ENTIRE_SERIES', label: 'Whole series'},
                ]}
                value={scopeChoice}
                onChange={setScopeChoice}
              />
            </>
          )}
          {error != null && <Text variant="bodySm" color="danger">{error}</Text>}
          <View style={styles.actions}>
            <Button label="Cancel" variant="ghost" size="sm" onPress={() => setEditing(false)} />
            <Button label="Save" size="sm" loading={busy === 'save'} disabled={!online || busy != null} onPress={save} />
          </View>
        </View>
      )}
      {!editing && error != null && <Text variant="bodySm" color="danger">{error}</Text>}
    </View>
  );
}

function NumberField({label, value, onChange, error}: {label: string; value: string; onChange: (v: string) => void; error: string | null}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={styles.field}>
      <Text variant="bodySm" color="secondary">
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={t => onChange(t.replace(/[^0-9]/g, '').slice(0, 4))}
        keyboardType="number-pad"
        accessibilityLabel={label}
        style={[styles.input, {borderColor: error != null ? tokens.semanticDanger : tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
      />
      {error != null && <Text variant="bodySm" color="danger">{error}</Text>}
    </View>
  );
}

function RemindersCard({scope, task}: {scope: ConfirmedScope; task: TaskDetail}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canEdit = useCapability('tasks.schedule', scope) === 'allowed';
  const [chosen, setChosen] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);

  const q = useScopedQuery<RemindersWithLogs>({
    scope,
    key: ['task-reminders', task.id],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchReminders(scope, task.id, signal), [scope, task.id]),
  });
  const logs = useScopedQuery<ReminderDeliveryLog[]>({
    scope,
    key: ['task-reminder-logs', task.id],
    enabled: showLogs,
    load: useCallback((signal: AbortSignal) => fetchReminderLogs(scope, task.id, signal), [scope, task.id]),
  });

  // Reminders are per recipient (assignees + assigned departments); show distinct times for everyone.
  const mine = useMemo(() => (q.data?.reminders ?? []).filter(r => r.isOverdueReminder !== true), [q.data]);
  const recipients = useMemo(() => [...new Set(mine.map(r => r.user?.displayName ?? 'Member'))], [mine]);
  const hasRecipients = (task.assignments ?? []).length > 0 || task.departmentId != null;
  const scheduledOffsets = useMemo(() => [...new Set(mine.filter(r => r.status === 'PENDING').map(r => r.offsetMinutes))].sort((a, b) => a - b), [mine]);
  useEffect(() => {
    if (chosen == null && q.data != null) {
      setChosen(scheduledOffsets);
    }
  }, [chosen, q.data, scheduledOffsets]);

  const save = async (disable?: boolean): Promise<void> => {
    if (busy || chosen == null) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const body = disable === true ? {remindersDisabled: true} : {reminders: remindersBody(chosen), remindersDisabled: false};
      const {result, stillCurrent} = await putReminders(scope, task.id, body);
      if (!stillCurrent) {
        return;
      }
      if (!result.ok) {
        setNotice(result.problem.fieldIssues?.[0]?.message ?? result.problem.detail ?? 'Reminders were not saved.');
        return;
      }
      invalidateScoped(['task-reminders', task.id], scope);
      const fresh = await fetchReminders(scope, task.id, undefined);
      if (fresh != null && fresh.ok && disable !== true) {
        setNotice(explainScheduled(chosen, fresh.data.reminders, task.dueDate != null, hasRecipients) ?? 'Reminders saved.');
      } else if (disable === true) {
        setNotice('Reminders turned off for this task.');
      }
      q.refresh();
      setChosen(null);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (offset: number): void => setChosen(c => (c == null ? [offset] : c.includes(offset) ? c.filter(x => x !== offset) : [...c, offset]));

  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <View style={styles.head}>
        <Text variant="labelSm">Reminders</Text>
        <Button label={showLogs ? 'Hide delivery log' : 'Delivery log'} variant="ghost" size="sm" onPress={() => setShowLogs(s => !s)} />
      </View>
      {task.remindersDisabled === true && <Text variant="bodySm" color="muted">Reminders are turned off for this task.</Text>}
      {task.dueDate == null && <Text variant="bodySm" color="muted">Add a due date to get reminders.</Text>}
      {mine.length > 0 && (
        <Text variant="bodySm" color="secondary">
          Scheduled: {[...new Set(mine.map(r => `${reminderLabel(r.offsetMinutes)} (${r.status.toLowerCase()})`))].join(', ')} · to {recipients.join(', ')}
        </Text>
      )}
      {canEdit && task.dueDate != null && chosen != null && (
        <>
          <View style={styles.days}>
            {REMINDER_PRESETS.map(p => {
              const on = chosen.includes(p.offset);
              return (
                <Pressable
                  key={p.offset}
                  onPress={() => toggle(p.offset)}
                  accessibilityRole="checkbox"
                  accessibilityState={{checked: on}}
                  accessibilityLabel={p.label}
                  style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]}
                >
                  <Text variant="bodySm" color={on ? 'onBrand' : 'secondary'}>
                    {p.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.actions}>
            <Button label="Save reminders" size="sm" loading={busy} disabled={!online || busy} onPress={() => void save()} />
            <Button label="Turn off" variant="ghost" size="sm" disabled={!online || busy} onPress={() => void save(true)} />
          </View>
        </>
      )}
      {notice != null && (
        <Text variant="bodySm" color="secondary" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      )}
      {showLogs && (
        <View style={styles.logs}>
          {logs.data == null && <Text variant="bodySm" color="muted">{logs.status === 'loading' ? 'Loading…' : logs.error ?? 'No log.'}</Text>}
          {logs.data != null && logs.data.length === 0 && <Text variant="bodySm" color="muted">No reminders sent yet.</Text>}
          {(logs.data ?? []).slice(0, 20).map(l => (
            <Text key={l.id} variant="bodySm" color={l.status === 'SENT' ? 'secondary' : 'warning'}>
              {new Date(l.deliveredAt ?? l.createdAt).toLocaleString()} · {l.channel.replace('_', ' ').toLowerCase()} · {l.status.toLowerCase()}
              {l.attempt != null && l.attempt > 1 ? ` (attempt ${l.attempt})` : ''}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  card: {padding: spacing.base, borderRadius: radius.md, borderWidth: 0.5, gap: spacing.xs},
  head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  form: {gap: spacing.xs},
  field: {gap: 2},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  days: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  day: {minWidth: 44, minHeight: 44, borderWidth: 1, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs},
  chip: {minHeight: 44, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: spacing.sm, justifyContent: 'center'},
  switchRow: {flexDirection: 'row', alignItems: 'center', minHeight: 44},
  flex: {flex: 1},
  logs: {gap: 2},
});
