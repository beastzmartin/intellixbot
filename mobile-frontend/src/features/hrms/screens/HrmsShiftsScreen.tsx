import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  fetchHrmsRoster,
  fetchHrmsWorkforceRequests,
  submitHrmsWorkforceRequest,
  type HrmsRoster,
  type HrmsWorkforceRequest,
} from '../api';

export function HrmsShiftsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.shifts') === 'allowed';
  const canRequest = useCapability('hrms.workforceRequest') === 'allowed';
  const [roster, setRoster] = useState<HrmsRoster | null>(null);
  const [requests, setRequests] = useState<HrmsWorkforceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [requestType, setRequestType] = useState<'WORK_FROM_HOME' | 'OVERTIME' | 'ATTENDANCE_REGULARIZATION'>('WORK_FROM_HOME');
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const [rosRes, reqRes] = await Promise.all([
      fetchHrmsRoster(scope),
      fetchHrmsWorkforceRequests(scope),
    ]);
    if (rosRes?.ok) {
      setRoster(rosRes.data);
    } else if (rosRes && !rosRes.ok) {
      setError(rosRes.problem.detail ?? rosRes.problem.title);
    }
    if (reqRes?.ok) {
      setRequests(reqRes.data);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleSubmit = async (): Promise<void> => {
    setError(null);
    const trimmed = reason.trim();
    const res = await submitHrmsWorkforceRequest(scope, {
      requestType,
      targetDate,
      ...(trimmed !== '' ? {reason: trimmed} : {}),
      ...(requestType === 'OVERTIME' ? {requestedMinutes: 120, grantCompOff: true} : {}),
    });
    if (res.result.ok) {
      setReason('');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Shift planner isn’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Notice">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </Panel>
      )}

      {canRequest && (
        <Panel title="Submit WFH / Overtime / Regularization">
          <View style={styles.form}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {(
                [
                  ['WORK_FROM_HOME', 'WFH / Remote'],
                  ['OVERTIME', 'Overtime (+Comp-Off)'],
                  ['ATTENDANCE_REGULARIZATION', 'Regularize'],
                ] as const
              ).map(([k, label]) => {
                const active = requestType === k;
                return (
                  <Pressable
                    key={k}
                    onPress={(): void => setRequestType(k)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                      },
                    ]}
                  >
                    <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <TextInput
              value={targetDate}
              onChangeText={setTargetDate}
              placeholder="Date YYYY-MM-DD"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <TextInput
              value={reason}
              onChangeText={setReason}
              placeholder="Reason"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <Button label="Submit request" onPress={() => void handleSubmit()} />
          </View>
        </Panel>
      )}

      {roster != null && (
        <View>
          <SectionHeader title={`Weekly roster (${roster.from} → ${roster.to})`} />
          {roster.rows.slice(0, 20).map((row: {employee: {id: string; fullName: string}; days: Array<{date: string; status: string; shift?: {code: string} | null}>}) => (
            <ListRow
              key={row.employee.id}
              title={row.employee.fullName}
              subtitle={row.days.map(d => `${d.date.slice(5)}: ${d.shift?.code ?? d.status}`).join(' · ')}
            />
          ))}
        </View>
      )}

      <SectionHeader title={`Workforce requests (${requests.length})`} />
      {requests.map(r => (
        <ListRow
          key={r.id}
          title={r.title}
          subtitle={`${r.employee?.fullName ?? 'Employee'} · ${r.requestType}`}
          meta={r.status}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  form: {gap: spacing.sm},
  chips: {gap: spacing.xs},
  chip: {borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 6},
  input: {borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 14},
});
