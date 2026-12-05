import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  decideHrmsLeave,
  decideHrmsWorkforceRequest,
  fetchHrmsLeaveRequests,
  fetchHrmsWorkforceRequests,
  type HrmsLeaveRequestItem,
  type HrmsWorkforceRequest,
} from '../api';

export function HrmsApprovalsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canLeaveApprove = useCapability('hrms.leaveApprove') === 'allowed';
  const canWfApprove = useCapability('hrms.workforceApprove') === 'allowed';
  const [leaves, setLeaves] = useState<HrmsLeaveRequestItem[]>([]);
  const [wfRequests, setWfRequests] = useState<HrmsWorkforceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const [lRes, wRes] = await Promise.all([
      canLeaveApprove ? fetchHrmsLeaveRequests(scope) : Promise.resolve(null),
      canWfApprove ? fetchHrmsWorkforceRequests(scope) : Promise.resolve(null),
    ]);
    if (lRes?.ok) {
      setLeaves(lRes.data.filter(x => x.status === 'PENDING'));
    } else if (lRes && !lRes.ok) {
      setError(lRes.problem.detail ?? lRes.problem.title);
    }
    if (wRes?.ok) {
      setWfRequests(wRes.data.filter(x => x.status === 'PENDING'));
    }
    setLoading(false);
  }, [canLeaveApprove, canWfApprove, scope]);

  useEffect(() => {
    if (canLeaveApprove || canWfApprove) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canLeaveApprove, canWfApprove, load]);

  if (!canLeaveApprove && !canWfApprove) {
    return <ScreenState kind="denied" message="HRMS approval inbox isn’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Approval error">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </Panel>
      )}

      <SectionHeader title={`Pending leave approvals (${leaves.length})`} />
      {leaves.length === 0 && !loading ? (
        <View style={styles.pad}>
          <Text variant="bodySm" color="muted">
            No pending leave requests.
          </Text>
        </View>
      ) : (
        leaves.map(l => (
          <Panel key={l.id} title={`${l.employee?.fullName ?? 'Employee'} · ${l.leaveTypeConfig?.name ?? l.leaveType}`}>
            <Text variant="bodySm" color="secondary">
              {l.startDate.slice(0, 10)} → {l.endDate.slice(0, 10)} · {l.totalDays}d ({l.durationMode})
            </Text>
            <View style={styles.actions}>
              <Button
                label="Approve"
                onPress={(): void => {
                  void decideHrmsLeave(scope, l.id, 'approve').then(load);
                }}
              />
              <Button
                label="Reject"
                variant="secondary"
                onPress={(): void => {
                  void decideHrmsLeave(scope, l.id, 'reject', 'Declined').then(load);
                }}
              />
            </View>
          </Panel>
        ))
      )}

      <SectionHeader title={`Pending workforce requests (${wfRequests.length})`} />
      {wfRequests.length === 0 && !loading ? (
        <View style={styles.pad}>
          <Text variant="bodySm" color="muted">
            No pending shift, overtime, or WFH approvals.
          </Text>
        </View>
      ) : (
        wfRequests.map(w => (
          <Panel key={w.id} title={w.title}>
            <Text variant="bodySm" color="secondary">
              {w.employee?.fullName ?? 'Employee'} · {w.requestType}
            </Text>
            <View style={styles.actions}>
              <Button
                label="Approve"
                onPress={(): void => {
                  void decideHrmsWorkforceRequest(scope, w.id, 'approve').then(load);
                }}
              />
              <Button
                label="Reject"
                variant="secondary"
                onPress={(): void => {
                  void decideHrmsWorkforceRequest(scope, w.id, 'reject').then(load);
                }}
              />
            </View>
          </Panel>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  pad: {padding: spacing.md},
  actions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm},
});
