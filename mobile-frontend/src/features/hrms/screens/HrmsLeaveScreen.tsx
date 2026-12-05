import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  applyHrmsLeave,
  decideHrmsLeave,
  fetchHrmsLeaveDashboard,
  fetchHrmsLeaveRequests,
  type HrmsLeaveDashboard,
  type HrmsLeaveRequestItem,
} from '../api';

export function HrmsLeaveScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.leave') === 'allowed';
  const canApply = useCapability('hrms.leaveApply') === 'allowed';
  const [dash, setDash] = useState<HrmsLeaveDashboard | null>(null);
  const [requests, setRequests] = useState<HrmsLeaveRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedTypeId, setSelectedTypeId] = useState('');
  const [durationMode, setDurationMode] = useState<'FULL_DAY' | 'HALF_DAY'>('FULL_DAY');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const [dRes, rRes] = await Promise.all([
      fetchHrmsLeaveDashboard(scope),
      fetchHrmsLeaveRequests(scope),
    ]);
    if (dRes?.ok) {
      setDash(dRes.data);
      if (!selectedTypeId && dRes.data.leaveTypes.length > 0) {
        const firstType = dRes.data.leaveTypes[0];
        if (firstType) {
          setSelectedTypeId(firstType.id);
        }
      }
    } else if (dRes && !dRes.ok) {
      setError(dRes.problem.detail ?? dRes.problem.title);
    }
    if (rRes?.ok) {
      setRequests(rRes.data);
    }
    setLoading(false);
  }, [scope, selectedTypeId]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleApply = async (): Promise<void> => {
    if (!selectedTypeId || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    const trimmed = reason.trim();
    const res = await applyHrmsLeave(scope, {
      leaveTypeId: selectedTypeId,
      startDate,
      endDate: durationMode === 'HALF_DAY' ? startDate : endDate,
      durationMode,
      ...(trimmed !== '' ? {reason: trimmed} : {}),
    });
    setSubmitting(false);
    if (res.result.ok) {
      setReason('');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Leave management isn’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Leave notice">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </Panel>
      )}

      {dash != null && (
        <Panel title="Leave summary">
          <MetricGrid>
            <MetricCard label="Available" value={`${dash.summary.totalAvailableDays}d`} />
            <MetricCard label="Pending" value={String(dash.summary.pendingCount)} />
            <MetricCard label="Team out today" value={String(dash.summary.onLeaveTodayCount)} />
            <MetricCard label="Upcoming 14d" value={String(dash.summary.upcomingCount)} />
          </MetricGrid>
        </Panel>
      )}

      {dash != null && dash.myBalances.length > 0 && (
        <View>
          <SectionHeader title="Balances" />
          {dash.myBalances.map(b => (
            <ListRow
              key={b.id}
              title={b.leaveType?.name ?? 'Leave'}
              subtitle={`Used ${b.used}d · Pending ${b.pending}d`}
              meta={`${b.available}d left`}
            />
          ))}
        </View>
      )}

      {canApply && dash != null && dash.leaveTypes.length > 0 && (
        <Panel title="Quick apply">
          <View style={styles.form}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {dash.leaveTypes.map(lt => {
                const active = selectedTypeId === lt.id;
                return (
                  <Pressable
                    key={lt.id}
                    onPress={(): void => setSelectedTypeId(lt.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                      },
                    ]}
                  >
                    <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                      {lt.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={styles.row}>
              {(['FULL_DAY', 'HALF_DAY'] as const).map(mode => {
                const active = durationMode === mode;
                return (
                  <Pressable
                    key={mode}
                    onPress={(): void => setDurationMode(mode)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                      },
                    ]}
                  >
                    <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                      {mode === 'FULL_DAY' ? 'Full day' : 'Half day'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              value={startDate}
              onChangeText={setStartDate}
              placeholder="Start YYYY-MM-DD"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            {durationMode === 'FULL_DAY' && (
              <TextInput
                value={endDate}
                onChangeText={setEndDate}
                placeholder="End YYYY-MM-DD"
                placeholderTextColor={tokens.textMuted}
                style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
              />
            )}
            <TextInput
              value={reason}
              onChangeText={setReason}
              placeholder="Reason (optional)"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <Button label={submitting ? 'Submitting...' : 'Submit leave request'} onPress={() => void handleApply()} />
          </View>
        </Panel>
      )}

      <SectionHeader title={`Requests (${requests.length})`} />
      {requests.length === 0 && !loading ? (
        <ScreenState kind="empty" message="No leave requests recorded." />
      ) : (
        requests.map(r => (
          <ListRow
            key={r.id}
            title={`${r.leaveTypeConfig?.name ?? r.leaveType} (${r.totalDays}d)`}
            subtitle={`${r.employee?.fullName ?? 'Employee'} · ${r.startDate.slice(0, 10)} → ${r.endDate.slice(0, 10)}${r.sandwichDaysCount > 0 ? ` · +${r.sandwichDaysCount}d sandwich` : ''}`}
            meta={r.status === 'PENDING' ? 'Tap to cancel' : r.status}
            onPress={
              r.status === 'PENDING'
                ? (): void => {
                    void decideHrmsLeave(scope, r.id, 'cancel').then(load);
                  }
                : undefined
            }
          />
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  form: {gap: spacing.sm},
  row: {flexDirection: 'row', gap: spacing.xs},
  chips: {gap: spacing.xs},
  chip: {borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 6},
  input: {borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 14},
});
