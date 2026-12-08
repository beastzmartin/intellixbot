import React, {useMemo, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow} from '../../../design/components/ListRow';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {markSupervisorCrew, type MobileSupervisorRoster} from '../api';

export interface MobileSupervisorCrewPanelProps {
  scope: ConfirmedScope;
  online: boolean;
  canEdit: boolean;
  roster: MobileSupervisorRoster | null;
  dayKey: string;
  onMarked: () => void;
}

const CREW_ACTIONS = [
  {key: 'CHECK_IN', label: 'Check in'},
  {key: 'CHECK_OUT', label: 'Check out'},
  {key: 'BREAK_START', label: 'Start break'},
  {key: 'BREAK_END', label: 'End break'},
  {key: 'MARK_STATUS', label: 'Mark status'},
] as const;

const WORK_MODES = ['ON_SITE', 'FIELD', 'HYBRID', 'REMOTE'] as const;
const MARK_STATUSES = ['PRESENT', 'HALF_DAY', 'ABSENT', 'ON_DUTY'] as const;

export function MobileSupervisorCrewPanel({
  scope,
  online,
  canEdit,
  roster,
  dayKey,
  onMarked,
}: MobileSupervisorCrewPanelProps): React.JSX.Element {
  const tokens = useTheme();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [action, setAction] = useState<(typeof CREW_ACTIONS)[number]['key']>('CHECK_IN');
  const [workMode, setWorkMode] = useState<(typeof WORK_MODES)[number]>('FIELD');
  const [markStatus, setMarkStatus] = useState<(typeof MARK_STATUSES)[number]>('PRESENT');
  const [crewFilter, setCrewFilter] = useState<'ALL' | 'ACCOUNTLESS' | 'STANDARD'>('ALL');
  const [reason, setReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{kind: 'success' | 'error'; text: string} | null>(null);

  const toggle = (id: string) => {
    setSelectedIds(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
    setConfirmOpen(false);
  };

  const crew = useMemo(() => roster?.crew ?? [], [roster]);
  const filteredCrew = useMemo(() => {
    if (crewFilter === 'ACCOUNTLESS') {
      return crew.filter(m => m.isAccountless);
    }
    if (crewFilter === 'STANDARD') {
      return crew.filter(m => !m.isAccountless);
    }
    return crew;
  }, [crew, crewFilter]);

  const selectedWorkers = useMemo(
    () => crew.filter(m => selectedIds.includes(m.id)),
    [crew, selectedIds],
  );
  const selectedAccountlessCount = selectedWorkers.filter(m => m.isAccountless).length;

  const executeSubmit = async (): Promise<void> => {
    if (!online || selectedIds.length === 0 || reason.trim().length < 2 || busy) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await markSupervisorCrew(scope, {
        employeeIds: selectedIds,
        date: dayKey,
        action,
        workMode,
        ...(action === 'MARK_STATUS' ? {status: markStatus} : {}),
        reason: reason.trim(),
      });
      if (res.result.ok) {
        setFeedback({
          kind: 'success',
          text: `Recorded ${action.replace(/_/g, ' ')} for ${selectedIds.length} worker(s).`,
        });
        setSelectedIds([]);
        setReason('');
        setConfirmOpen(false);
        onMarked();
      } else {
        setFeedback({
          kind: 'error',
          text: res.result.problem.detail ?? 'Could not apply supervisor crew mark.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <Panel title={`Supervisor & Crew Roster (${crew.length})`}>
        <Text variant="caption" color="muted">
          Entries made here are tagged with supervisor attribution separately from self-service punches.
        </Text>

        <View style={styles.chipRow}>
          {CREW_ACTIONS.map(a => (
            <Chip
              key={a.key}
              label={a.label}
              role="radio"
              selected={action === a.key}
              onPress={() => {
                setAction(a.key);
                setConfirmOpen(false);
              }}
            />
          ))}
        </View>

        <View style={styles.chipRow}>
          {WORK_MODES.map(m => (
            <Chip
              key={m}
              label={m.replace('_', ' ')}
              selected={workMode === m}
              onPress={() => setWorkMode(m)}
            />
          ))}
        </View>

        {action === 'MARK_STATUS' && (
          <View style={styles.chipRow}>
            {MARK_STATUSES.map(st => (
              <Chip
                key={st}
                label={st.replace('_', ' ')}
                selected={markStatus === st}
                onPress={() => setMarkStatus(st)}
              />
            ))}
          </View>
        )}

        <View style={styles.chipRow}>
          <Chip label={`All (${crew.length})`} selected={crewFilter === 'ALL'} onPress={() => setCrewFilter('ALL')} />
          <Chip
            label={`No-app (${crew.filter(c => c.isAccountless).length})`}
            selected={crewFilter === 'ACCOUNTLESS'}
            onPress={() => setCrewFilter('ACCOUNTLESS')}
          />
          <Chip
            label="Select visible"
            onPress={() => setSelectedIds(filteredCrew.map(c => c.id))}
          />
          {selectedIds.length > 0 && (
            <Chip label="Clear" onPress={() => setSelectedIds([])} />
          )}
        </View>

        {feedback != null && (
          <Text variant="bodySm" color={feedback.kind === 'error' ? 'danger' : 'success'}>
            {feedback.text}
          </Text>
        )}

        {canEdit && (
          <View style={styles.formGap}>
            <TextField
              value={reason}
              onChangeText={setReason}
              placeholder="Supervisor reason (e.g. Morning roll call on site)..."
              accessibilityLabel="Supervisor crew entry reason"
            />
            {!confirmOpen ? (
              <Button
                label={
                  selectedIds.length > 0
                    ? `Review & mark ${selectedIds.length} worker(s)`
                    : 'Select Workers Below'
                }
                size="sm"
                variant="primary"
                disabled={!online || selectedIds.length === 0 || reason.trim().length < 2}
                onPress={() => setConfirmOpen(true)}
              />
            ) : (
              <View style={[styles.confirmBox, {borderColor: tokens.borderDefault, backgroundColor: tokens.surfaceElevated}]}>
                <Text variant="labelSm">
                  Confirm {action.replace(/_/g, ' ')} ({workMode.replace('_', ' ')})
                  {action === 'MARK_STATUS' ? ` → ${markStatus}` : ''}
                </Text>
                <Text variant="caption" color="secondary">
                  Target: {selectedIds.length} worker(s) ({selectedAccountlessCount} accountless) on {dayKey}.
                </Text>
                <View style={styles.chipRow}>
                  <Button
                    label="Confirm & submit"
                    size="sm"
                    loading={busy}
                    disabled={busy}
                    onPress={() => void executeSubmit()}
                  />
                  <Button label="Cancel" size="sm" variant="ghost" onPress={() => setConfirmOpen(false)} />
                </View>
              </View>
            )}
          </View>
        )}

        {filteredCrew.map(member => {
          const picked = selectedIds.includes(member.id);
          return (
            <ListRow
              key={member.id}
              title={`${picked ? '[Picked] ' : ''}${member.fullName} (${member.employeeCode})`}
              subtitle={`${member.isAccountless ? 'Accountless crew' : 'Standard app user'} · ${
                member.attendance
                  ? `${member.attendance.status}${member.attendance.onBreak ? ' (Break)' : ''} · ${member.attendance.workMinutes}m`
                  : 'No log yet'
              }`}
              onPress={() => toggle(member.id)}
              trailing={
                <StatusTag
                  label={picked ? 'Picked' : member.isAccountless ? 'No App' : 'App'}
                  semantic={picked ? 'info' : member.isAccountless ? 'warning' : 'neutral'}
                />
              }
            />
          );
        })}
      </Panel>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {gap: spacing.sm, paddingHorizontal: spacing.base},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginVertical: spacing.xs},
  formGap: {gap: spacing.xs, marginBottom: spacing.sm},
  confirmBox: {borderWidth: hairlineWidth, borderRadius: radius.md, padding: spacing.sm, gap: spacing.xs},
});
