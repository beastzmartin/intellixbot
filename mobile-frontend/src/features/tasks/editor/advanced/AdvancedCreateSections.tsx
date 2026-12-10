/**
 * Full Create sections of the create-task sheet (Part 02).
 *
 * Collapsed by default; Quick Create needs only a title. Each section edits a
 * slice of AdvancedCreateState (advancedCreate.ts), which turns into
 * CreateTaskDto fields on submit. The server re-validates everything:
 * workspace membership of watchers and linked tasks, dependency cycles,
 * location policy and the approval workflow.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, Switch, View} from 'react-native';

import {Button} from '../../../../design/components/Button';
import {Chip} from '../../../../design/components/Chip';
import {Icon} from '../../../../design/components/Icon';
import {SearchField} from '../../../../design/components/SearchField';
import {SkeletonList} from '../../../../design/components/Skeleton';
import {Text} from '../../../../design/components/Text';
import {TextField} from '../../../../design/components/TextField';
import {spacing, useTheme} from '../../../../design/theme';
import {getLocationAdapter} from '../../../../infrastructure/location/locationAdapter';
import type {ConfirmedScope} from '../../../workspaces/types';
import {queryTasks} from '../../api/tasks';
import {OptionPickerSheet} from '../../pickers/OptionPickerSheet';

import {
  PROOF_CHOICES,
  RADIUS_BOUNDS,
  REMINDER_CHOICES,
  WEEKDAY_CODES,
  addDays,
  recurrencePreview,
  type AdvancedCreateState,
  type AdvancedIssue,
  type DependencyDirection,
  type LocationMode,
  type RecurrenceKind,
} from './advancedCreate';

interface Member {
  userId: string;
  displayName: string | null;
}

interface Props {
  scope: ConfirmedScope;
  value: AdvancedCreateState;
  onChange: (next: AdvancedCreateState) => void;
  dueDate: string | null;
  today: string;
  members: ReadonlyArray<Member>;
  issues: ReadonlyArray<AdvancedIssue>;
  canManageDependencies: boolean;
}

type SectionKey = 'schedule' | 'structure' | 'repeat' | 'location' | 'evidence' | 'approval' | 'people';

// Declared at module level so a parent re-render never remounts them (keeps keyboard focus).

function OptionChip({text, active, onPress, a11y}: {text: string; active: boolean; onPress: () => void; a11y?: string}): React.JSX.Element {
  return <Chip label={text} selected={active} accessibilityLabel={a11y ?? text} onPress={onPress} />;
}

function ErrorText({msg}: {msg: string | undefined}): React.JSX.Element | null {
  return msg == null ? null : (
    <Text variant="caption" color="danger" style={styles.hint}>
      {msg}
    </Text>
  );
}

function Section({
  k,
  open,
  onToggle,
  title,
  summary,
  children,
}: {
  k: SectionKey;
  open: SectionKey | null;
  onToggle: (k: SectionKey | null) => void;
  title: string;
  summary: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const tokens = useTheme();
  const expanded = open === k;
  return (
    <View style={[styles.section, {borderColor: tokens.hairline}]}>
      <Pressable
        onPress={() => onToggle(expanded ? null : k)}
        accessibilityRole="button"
        accessibilityState={{expanded}}
        accessibilityLabel={`${title}${summary !== '' ? `, ${summary}` : ''}`}
        style={styles.sectionHead}
      >
        <Text variant="labelMd">{title}</Text>
        <View style={styles.sectionRight}>
          <Text variant="caption" color={summary !== '' ? 'brand' : 'muted'} numberOfLines={1} style={styles.sectionSummary}>
            {summary !== '' ? summary : 'Off'}
          </Text>
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} color={summary !== '' ? tokens.brandPrimary : tokens.textMuted} size={14} />
        </View>
      </Pressable>
      {expanded && <View style={styles.sectionBody}>{children}</View>}
    </View>
  );
}

function ListEditor({items, placeholder, onItems, a11y}: {items: string[]; placeholder: string; onItems: (xs: string[]) => void; a11y: string}): React.JSX.Element {
  const tokens = useTheme();
  const [draft, setDraft] = useState('');
  const add = (): void => {
    const t = draft.trim();
    if (t !== '') {
      onItems([...items, t]);
      setDraft('');
    }
  };
  return (
    <View>
      {items.map((it, i) => (
        <View key={`${i}-${it}`} style={[styles.row, {borderColor: tokens.hairline}]}>
          <Text variant="bodyMd" style={styles.flex}>
            {it}
          </Text>
          <Pressable onPress={() => onItems(items.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={`Remove ${it}`} style={styles.iconBtn}>
            <Icon name="close" color={tokens.textMuted} size={14} />
          </Pressable>
        </View>
      ))}
      <TextField
        placeholder={placeholder}
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={add}
        onBlur={add}
        returnKeyType="done"
        blurOnSubmit={false}
        maxLength={255}
        accessibilityLabel={a11y}
      />
    </View>
  );
}

export function AdvancedCreateSections({scope, value, onChange, dueDate, today, members, issues, canManageDependencies}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [open, setOpen] = useState<SectionKey | null>(null);
  const set = useCallback(<K extends keyof AdvancedCreateState>(k: K, v: AdvancedCreateState[K]) => onChange({...value, [k]: v}), [value, onChange]);
  const issueFor = (...fields: string[]): string | undefined => issues.find(i => fields.includes(i.field))?.message;

  // ------------------------------------------------------------ dependency search
  const [depDirection, setDepDirection] = useState<DependencyDirection>('BLOCKED_BY');
  const [depQuery, setDepQuery] = useState('');
  const [depResults, setDepResults] = useState<Array<{id: string; title: string; key: string | null}>>([]);
  const [depLoading, setDepLoading] = useState(false);
  const depSeq = useRef(0);
  useEffect(() => {
    const q = depQuery.trim();
    if (q.length < 2) {
      setDepResults([]);
      return;
    }
    const seq = ++depSeq.current;
    const t = setTimeout(() => {
      setDepLoading(true);
      void queryTasks(scope, {search: q, limit: 8}).then(res => {
        if (seq !== depSeq.current) {
          return; // a newer search replaced this one
        }
        setDepLoading(false);
        setDepResults(res?.ok === true ? res.data.data.map(r => ({id: r.id, title: r.title, key: r.taskKey ?? null})) : []);
      });
    }, 300);
    return () => clearTimeout(t);
  }, [depQuery, scope]);

  // ------------------------------------------------------------ location capture
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const pinCurrentLocation = useCallback(async () => {
    setLocating(true);
    setLocError(null);
    try {
      const c = await getLocationAdapter().captureOnce(20_000);
      if (c.kind === 'reading') {
        onChange({...value, location: {...value.location, latitude: c.latitude, longitude: c.longitude, label: value.location.label ?? 'Pinned location'}});
      } else if (c.kind === 'denied') {
        setLocError('Location permission is off. Allow it in Settings to pin this place.');
      } else if (c.kind === 'services_off') {
        setLocError('Location services are off on this device.');
      } else {
        setLocError(c.reason);
      }
    } finally {
      setLocating(false);
    }
  }, [value, onChange]);

  const [pickingWatchers, setPickingWatchers] = useState(false);

  // ------------------------------------------------------------ summaries
  const scheduleSummary = [
    value.startDate != null ? `Starts ${value.startDate}` : null,
    value.estimateMinutes.trim() !== '' ? `${value.estimateMinutes.trim()} min` : null,
    value.reminderOffsets.length > 0 ? `${value.reminderOffsets.length} reminder(s)` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const subtaskCount = value.subtasks.filter(s => s.trim() !== '').length;
  const itemCount = value.checklistItems.filter(s => s.trim() !== '').length;
  const structureSummary = [subtaskCount > 0 ? `${subtaskCount} subtask(s)` : null, itemCount > 0 ? `${itemCount} item(s)` : null].filter(Boolean).join(' · ');
  const repeatText = recurrencePreview(value.recurrence, dueDate);
  const repeatSummary = [repeatText !== '' ? repeatText : null, value.dependencies.length > 0 ? `${value.dependencies.length} link(s)` : null].filter(Boolean).join(' · ');
  const locationSummary = value.location.mode === 'NONE' ? '' : value.location.mode.replace(/_/g, ' ').toLowerCase();
  const evidenceSummary = value.proof.required ? value.proof.types.map(t => PROOF_CHOICES.find(c => c.type === t)?.label ?? t).join(', ') : '';
  const approvalSummary = value.approval.required ? (value.approval.submitOnCreate ? 'Submit on create' : 'Required to complete') : '';
  const peopleSummary = value.watcherIds.length > 0 ? `${value.watcherIds.length} follower(s)` : '';

  const setRecurrence = (patch: Partial<AdvancedCreateState['recurrence']>): void => set('recurrence', {...value.recurrence, ...patch});

  return (
    <View>
      <Section k="people" open={open} onToggle={setOpen} title="Followers" summary={peopleSummary}>
        <Text variant="caption" color="muted" style={styles.hint}>
          Followers get updates but are not responsible for the task. The owner is you; assignees do the work.
        </Text>
        <Pressable onPress={() => setPickingWatchers(true)} accessibilityRole="button" style={[styles.row, {borderColor: tokens.hairline}]}>
          <Text variant="bodySm" color="secondary">
            Followers
          </Text>
          <View style={styles.inlineRight}>
            <Text variant="bodyMd" color="brand">
              {value.watcherIds.length > 0
                ? value.watcherIds.map(id => members.find(m => m.userId === id)?.displayName ?? 'Member').join(', ')
                : 'Add followers'}
            </Text>
            <Icon name="chevron-right" color={tokens.brandPrimary} size={14} />
          </View>
        </Pressable>
        <ErrorText msg={issueFor('watcherIds')} />
      </Section>

      <Section k="schedule" open={open} onToggle={setOpen} title="Scheduling and reminders" summary={scheduleSummary}>
        <Text variant="labelSm" color="secondary">
          Start date
        </Text>
        <View style={styles.chips}>
          <OptionChip text="None" active={value.startDate == null} onPress={() => set('startDate', null)} />
          <OptionChip text="Today" active={value.startDate === today} onPress={() => set('startDate', today)} />
          <OptionChip text="Tomorrow" active={value.startDate === addDays(today, 1)} onPress={() => set('startDate', addDays(today, 1))} />
          {dueDate != null && <OptionChip text="Same as due" active={value.startDate === dueDate.slice(0, 10)} onPress={() => set('startDate', dueDate.slice(0, 10))} />}
        </View>
        <ErrorText msg={issueFor('startDate')} />
        <View style={styles.gap}>
          <TextField
            label="Estimated time (minutes)"
            keyboardType="number-pad"
            placeholder="e.g. 90"
            value={value.estimateMinutes}
            onChangeText={t => set('estimateMinutes', t.replace(/[^0-9]/g, ''))}
            accessibilityLabel="Estimated time in minutes"
            error={issueFor('estimatedMinutes')}
            maxLength={6}
          />
        </View>
        <Text variant="labelSm" color="secondary" style={styles.gap}>
          Reminders
        </Text>
        {dueDate == null && (
          <Text variant="caption" color="muted" style={styles.hint}>
            Set a due date to add reminders.
          </Text>
        )}
        <View style={styles.chips}>
          {REMINDER_CHOICES.map(r => {
            const on = value.reminderOffsets.includes(r.minutes);
            return (
              <OptionChip
                key={r.minutes}
                text={r.label}
                active={on}
                onPress={() => set('reminderOffsets', on ? value.reminderOffsets.filter(m => m !== r.minutes) : [...value.reminderOffsets, r.minutes])}
              />
            );
          })}
        </View>
        <ErrorText msg={issueFor('reminders')} />
      </Section>

      <Section k="structure" open={open} onToggle={setOpen} title="Subtasks and checklist" summary={structureSummary}>
        <Text variant="labelSm" color="secondary">
          Subtasks
        </Text>
        <ListEditor items={value.subtasks} placeholder="Add a subtask" onItems={xs => set('subtasks', xs)} a11y="New subtask title" />
        <Text variant="caption" color="muted" style={styles.hint}>
          Assign, prioritise or nest subtasks from the task after it is created.
        </Text>
        <Text variant="labelSm" color="secondary" style={styles.gap}>
          Checklist
        </Text>
        <ListEditor items={value.checklistItems} placeholder="Add a checklist item" onItems={xs => set('checklistItems', xs)} a11y="New checklist item" />
      </Section>

      <Section k="repeat" open={open} onToggle={setOpen} title="Recurrence and dependencies" summary={repeatSummary}>
        <Text variant="labelSm" color="secondary">
          Repeat
        </Text>
        <View style={styles.chips}>
          {(['NONE', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY'] as RecurrenceKind[]).map(k => (
            <OptionChip key={k} text={k === 'NONE' ? 'Never' : k[0] + k.slice(1).toLowerCase()} active={value.recurrence.kind === k} onPress={() => setRecurrence({kind: k})} />
          ))}
        </View>
        {(value.recurrence.kind === 'DAILY' || value.recurrence.kind === 'WEEKLY' || value.recurrence.kind === 'MONTHLY') && (
          <View style={[styles.row, {borderColor: tokens.hairline}]}>
            <Text variant="bodySm" color="secondary">
              Every
            </Text>
            <View style={styles.stepper}>
              <Button label="−" variant="secondary" size="sm" accessibilityLabel="Decrease interval" onPress={() => setRecurrence({interval: Math.max(1, value.recurrence.interval - 1)})} />
              <Text variant="numericTabular">{value.recurrence.interval}</Text>
              <Button label="+" variant="secondary" size="sm" accessibilityLabel="Increase interval" onPress={() => setRecurrence({interval: Math.min(365, value.recurrence.interval + 1)})} />
            </View>
          </View>
        )}
        {value.recurrence.kind === 'WEEKLY' && (
          <View style={styles.chips}>
            {WEEKDAY_CODES.map((code, i) => {
              const on = value.recurrence.weekdays.includes(i);
              return (
                <OptionChip
                  key={code}
                  text={code.slice(0, 2)}
                  a11y={code}
                  active={on}
                  onPress={() => setRecurrence({weekdays: on ? value.recurrence.weekdays.filter(d => d !== i) : [...value.recurrence.weekdays, i]})}
                />
              );
            })}
          </View>
        )}
        {value.recurrence.kind !== 'NONE' && (
          <>
            <View style={styles.chips}>
              <OptionChip text="No end" active={value.recurrence.count == null} onPress={() => setRecurrence({count: null})} />
              {[5, 10, 30].map(n => (
                <OptionChip key={n} text={`${n} times`} active={value.recurrence.count === n} onPress={() => setRecurrence({count: n})} />
              ))}
            </View>
            <Text variant="bodyMd" style={styles.gap} accessibilityLiveRegion="polite">
              {repeatText !== '' ? repeatText : 'Pick the repeat days'}
            </Text>
            <Text variant="caption" color="muted" style={styles.hint}>
              The next copy is created by the server once per occurrence, so a retry never doubles it.
            </Text>
          </>
        )}
        <ErrorText msg={issueFor('recurrenceRule')} />

        {canManageDependencies && (
          <>
            <Text variant="labelSm" color="secondary" style={styles.gap}>
              Dependencies
            </Text>
            {value.dependencies.map(d => (
              <View key={d.taskId} style={[styles.row, {borderColor: tokens.hairline}]}>
                <Text variant="bodyMd" style={styles.flex} numberOfLines={1}>
                  {d.direction === 'BLOCKED_BY' ? 'Waits for: ' : 'Blocks: '}
                  {d.title}
                </Text>
                <Pressable
                  onPress={() => set('dependencies', value.dependencies.filter(x => x.taskId !== d.taskId))}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove link to ${d.title}`}
                  style={styles.iconBtn}
                >
                  <Icon name="close" color={tokens.textMuted} size={14} />
                </Pressable>
              </View>
            ))}
            <View style={styles.chips}>
              <OptionChip text="This task waits for" active={depDirection === 'BLOCKED_BY'} onPress={() => setDepDirection('BLOCKED_BY')} />
              <OptionChip text="This task blocks" active={depDirection === 'BLOCKING'} onPress={() => setDepDirection('BLOCKING')} />
            </View>
            <View style={styles.gap}>
              <SearchField
                placeholder="Search tasks by title or key"
                value={depQuery}
                onChangeText={setDepQuery}
                accessibilityLabel="Search tasks to link"
              />
            </View>
            {depLoading && (
              <View style={styles.gap}>
                <SkeletonList rows={2} />
              </View>
            )}
            {depResults
              .filter(r => !value.dependencies.some(d => d.taskId === r.id))
              .map(r => (
                <Pressable
                  key={r.id}
                  onPress={() => {
                    set('dependencies', [...value.dependencies, {taskId: r.id, title: r.title, direction: depDirection}]);
                    setDepQuery('');
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Link ${r.title}`}
                  style={[styles.row, {borderColor: tokens.hairline}]}
                >
                  <Text variant="bodyMd" style={styles.flex} numberOfLines={1}>
                    {r.key != null ? `${r.key} · ` : ''}
                    {r.title}
                  </Text>
                  <Text variant="labelMd" color="brand">
                    Add
                  </Text>
                </Pressable>
              ))}
            <Text variant="caption" color="muted" style={styles.hint}>
              Circular links are rejected by the server before the task is created.
            </Text>
            <ErrorText msg={issueFor('dependencies')} />
          </>
        )}
      </Section>

      <Section k="location" open={open} onToggle={setOpen} title="Location requirements" summary={locationSummary}>
        <View style={styles.chips}>
          {(
            [
              ['NONE', 'Not required'],
              ['START', 'To start'],
              ['COMPLETION', 'To complete'],
              ['START_AND_COMPLETION', 'Start and complete'],
            ] as Array<[LocationMode, string]>
          ).map(([m, t]) => (
            <OptionChip key={m} text={t} active={value.location.mode === m} onPress={() => set('location', {...value.location, mode: m})} />
          ))}
        </View>
        {value.location.mode !== 'NONE' && (
          <>
            <View style={[styles.row, {borderColor: tokens.hairline}]}>
              <Text variant="bodyMd" style={styles.flex} numberOfLines={2}>
                {value.location.latitude != null && value.location.longitude != null
                  ? `${value.location.label ?? 'Site'} · ${value.location.latitude.toFixed(5)}, ${value.location.longitude.toFixed(5)}`
                  : 'No site set'}
              </Text>
              <Button
                label="Use my location"
                icon="pin"
                variant="ghost"
                size="sm"
                loading={locating}
                disabled={locating}
                onPress={() => void pinCurrentLocation()}
              />
            </View>
            {locError != null && (
              <Text variant="caption" color="warning" style={styles.hint}>
                {locError}
              </Text>
            )}
            <Text variant="labelSm" color="secondary" style={styles.gap}>
              Allowed radius
            </Text>
            <View style={styles.chips}>
              {[50, 100, 250, 500].map(r => (
                <OptionChip key={r} text={`${r} m`} active={value.location.radiusMeters === r} onPress={() => set('location', {...value.location, radiusMeters: r})} />
              ))}
            </View>
            <Text variant="caption" color="muted" style={styles.hint}>
              Radius {RADIUS_BOUNDS.min}–{RADIUS_BOUNDS.max} m. Saved sites, map pins and checkpoints can be set from the task after creating it.
            </Text>
          </>
        )}
        <ErrorText msg={issueFor('locationVerificationConfig', 'requiresLocationVerification')} />
      </Section>

      <Section k="evidence" open={open} onToggle={setOpen} title="Completion evidence" summary={evidenceSummary}>
        <View style={[styles.row, {borderColor: tokens.hairline}]}>
          <Text variant="bodySm" color="secondary" style={styles.flex}>
            Require evidence to complete
          </Text>
          <Switch
            value={value.proof.required}
            onValueChange={v => set('proof', {...value.proof, required: v})}
            accessibilityLabel="Require completion evidence"
          />
        </View>
        {value.proof.required && (
          <>
            <View style={styles.chips}>
              {PROOF_CHOICES.map(c => {
                const on = value.proof.types.includes(c.type);
                return (
                  <OptionChip
                    key={c.type}
                    text={c.label}
                    active={on}
                    onPress={() => set('proof', {...value.proof, types: on ? value.proof.types.filter(t => t !== c.type) : [...value.proof.types, c.type]})}
                  />
                );
              })}
            </View>
            {value.proof.types.length > 1 && (
              <View style={styles.chips}>
                <OptionChip text="Any one" active={value.proof.mode === 'ANY_ONE'} onPress={() => set('proof', {...value.proof, mode: 'ANY_ONE'})} />
                <OptionChip text="All of them" active={value.proof.mode === 'ALL_SELECTED'} onPress={() => set('proof', {...value.proof, mode: 'ALL_SELECTED'})} />
              </View>
            )}
            <View style={styles.gap}>
              <TextField
                placeholder="Instructions for the assignee (optional)"
                value={value.proof.prompt}
                onChangeText={t => set('proof', {...value.proof, prompt: t})}
                maxLength={1000}
                accessibilityLabel="Evidence instructions"
              />
            </View>
          </>
        )}
        <ErrorText msg={issueFor('completionProofTypes', 'completionProofType', 'requiresCompletionProof')} />
      </Section>

      <Section k="approval" open={open} onToggle={setOpen} title="Approval and workflow" summary={approvalSummary}>
        <View style={[styles.row, {borderColor: tokens.hairline}]}>
          <Text variant="bodySm" color="secondary" style={styles.flex}>
            Completion needs approval
          </Text>
          <Switch
            value={value.approval.required}
            onValueChange={v => set('approval', {required: v, submitOnCreate: v ? value.approval.submitOnCreate : false})}
            accessibilityLabel="Completion needs approval"
          />
        </View>
        {value.approval.required && (
          <View style={[styles.row, {borderColor: tokens.hairline}]}>
            <Text variant="bodySm" color="secondary" style={styles.flex}>
              Send for approval as soon as it is created
            </Text>
            <Switch
              value={value.approval.submitOnCreate}
              onValueChange={v => set('approval', {...value.approval, submitOnCreate: v})}
              accessibilityLabel="Submit for approval on create"
            />
          </View>
        )}
        <Text variant="caption" color="muted" style={styles.hint}>
          Approvers come from the workspace approval workflow. Marking the task done sends it for review instead of closing it.
        </Text>
        <ErrorText msg={issueFor('requiresApproval', 'submitForApprovalOnCreate', 'approvalWorkflowId')} />
      </Section>

      {pickingWatchers && (
        <OptionPickerSheet
          visible
          title="Followers"
          options={members.map(m => ({id: m.userId, label: m.displayName ?? 'Member', detail: null}))}
          state="ready"
          mode="multiple"
          selected={value.watcherIds}
          emptyMessage="No members available."
          onDismiss={() => setPickingWatchers(false)}
          onConfirm={ids => {
            set('watcherIds', ids);
            setPickingWatchers(false);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {borderBottomWidth: StyleSheet.hairlineWidth},
  sectionHead: {minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  sectionRight: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1},
  sectionSummary: {flexShrink: 1, textAlign: 'right'},
  sectionBody: {paddingBottom: spacing.base},
  hint: {marginTop: 4},
  gap: {marginTop: spacing.sm},
  flex: {flex: 1},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, borderBottomWidth: StyleSheet.hairlineWidth, gap: spacing.sm},
  inlineRight: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  iconBtn: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs},
  stepper: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
});
