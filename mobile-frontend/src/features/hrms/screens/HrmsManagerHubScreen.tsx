import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {fetchHrmsManagerHub, submitHrmsTeamTransfer, type HrmsManagerHub} from '../api';

export function HrmsManagerHubScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.managerHub') === 'allowed';

  const [hub, setHub] = useState<HrmsManagerHub | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [transferReason, setTransferReason] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsManagerHub(scope);
    if (res?.ok) {
      setHub(res.data);
      if (res.data.availability.length > 0 && selectedEmpId === '') {
        setSelectedEmpId(res.data.availability[0]?.id ?? '');
      }
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope, selectedEmpId]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleTransfer = async (): Promise<void> => {
    if (selectedEmpId === '' || transferReason.trim() === '' || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const effectiveDate = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const res = await submitHrmsTeamTransfer(scope, {
      employeeId: selectedEmpId,
      effectiveDate,
      reason: transferReason.trim(),
    });
    setSubmitting(false);
    if (res.result.ok) {
      setTransferReason('');
      setNotice('Team transfer request submitted for HR approval.');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Manager Hub isn’t available for your role in this workspace." />;
  }

  const summary = hub?.summary;

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={(): void => {
            void load();
          }}
          tintColor={tokens.textMuted}
        />
      }
    >
      {error != null && (
        <Panel title="Manager hub notice">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </Panel>
      )}
      {notice != null && (
        <Panel title="Updated">
          <Text variant="bodySm" color="secondary">
            {notice}
          </Text>
        </Panel>
      )}

      {summary != null && (
        <Panel title={`Team availability today${(hub as {monthlyPeriodStatus?: {periodKey?: string; status?: string}} | null)?.monthlyPeriodStatus ? ` · Closing ${(hub as {monthlyPeriodStatus?: {periodKey?: string; status?: string}}).monthlyPeriodStatus?.status}` : ''}`}>
          <MetricGrid>
            <MetricCard label="Team size" value={String(summary.teamSize)} />
            <MetricCard label="Present" value={String(summary.presentToday)} />
            <MetricCard label="On leave" value={String(summary.onLeaveToday)} />
            <MetricCard label="Remote / On-Duty" value={`${String(summary.wfhToday)} / ${String((summary as {onDutyToday?: number}).onDutyToday ?? 0)}`} />
          </MetricGrid>
        </Panel>
      )}

      <SectionHeader title="Direct & scoped reports" />
      {(hub?.availability ?? []).length === 0 ? (
        <Panel title="No reports">
          <Text variant="bodySm" color="secondary">
            No direct or scoped team members found in this workspace.
          </Text>
        </Panel>
      ) : (
        (hub?.availability ?? []).slice(0, 12).map(m => (
          <ListRow
            key={m.id}
            title={`${m.fullName} (${m.employeeCode})`}
            subtitle={[m.designation ?? 'Member', m.department?.name].filter(Boolean).join(' · ')}
            meta={m.todayStatus}
            onPress={(): void => setSelectedEmpId(m.id)}
          />
        ))
      )}

      {hub != null && hub.probationPlans.length > 0 && (
        <>
          <SectionHeader title="Probations due (30d)" />
          {hub.probationPlans.map(p => (
            <ListRow
              key={p.id}
              title={p.employee?.fullName ?? 'Employee'}
              subtitle={p.probationEndDate != null ? `Ends ${p.probationEndDate.slice(0, 10)}` : 'Upcoming review'}
              meta={p.probationStatus}
            />
          ))}
        </>
      )}

      <SectionHeader title="Request team transfer" />
      <Panel title="Approval-backed transfer">
        <View style={styles.rowGap}>
          <Text variant="bodySm" color="secondary">
            Selected employee: {hub?.availability.find(m => m.id === selectedEmpId)?.fullName ?? 'Tap a team member above'}
          </Text>
          <TextInput
            value={transferReason}
            onChangeText={setTransferReason}
            placeholder="Transfer justification"
            placeholderTextColor={tokens.textMuted}
            style={[styles.input, {borderColor: tokens.hairline, color: tokens.textPrimary, backgroundColor: tokens.surface}]}
          />
          <Button
            label={submitting ? 'Submitting…' : 'Submit transfer request'}
            disabled={submitting || selectedEmpId === ''}
            onPress={(): void => {
              void handleTransfer();
            }}
          />
        </View>
      </Panel>

      {hub != null && hub.transferRequests.length > 0 && (
        <>
          <SectionHeader title="Transfer requests" />
          {hub.transferRequests.slice(0, 6).map(t => (
            <ListRow
              key={t.id}
              title={`${t.requestNumber} · ${t.employee?.fullName ?? 'Employee'}`}
              subtitle={t.reason}
              meta={t.status}
            />
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  rowGap: {gap: spacing.sm},
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 14,
  },
});
