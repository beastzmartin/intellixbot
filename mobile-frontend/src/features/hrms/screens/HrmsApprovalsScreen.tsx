import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {RefreshControl, SectionList, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {SectionHeader} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  decideHrmsLeave,
  decideHrmsWorkforceRequest,
  fetchHrmsLeaveRequests,
  fetchHrmsWorkforceRequests,
  type HrmsLeaveRequestItem,
  type HrmsWorkforceRequest,
} from '../api';

type ApprovalRow =
  | {kind: 'leave'; item: HrmsLeaveRequestItem}
  | {kind: 'workforce'; item: HrmsWorkforceRequest};

export function HrmsApprovalsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canLeaveApprove = useCapability('hrms.leaveApprove') === 'allowed';
  const canWfApprove = useCapability('hrms.workforceApprove') === 'allowed';
  const [leaves, setLeaves] = useState<HrmsLeaveRequestItem[]>([]);
  const [wfRequests, setWfRequests] = useState<HrmsWorkforceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<{
    kind: 'leave' | 'workforce';
    id: string;
    title: string;
    summary: string;
  } | null>(null);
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

  const handleApproveLeave = async (item: HrmsLeaveRequestItem): Promise<void> => {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await decideHrmsLeave(scope, item.id, 'approve');
      if (!res.result.ok) {
        setError(res.result.problem.detail ?? res.result.problem.title);
      } else {
        await load();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveWf = async (item: HrmsWorkforceRequest): Promise<void> => {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await decideHrmsWorkforceRequest(scope, item.id, 'approve');
      if (!res.result.ok) {
        setError(res.result.problem.detail ?? res.result.problem.title);
      } else {
        await load();
      }
    } finally {
      setBusyId(null);
    }
  };

  const sections = useMemo<Array<{key: string; title: string; emptyText: string; data: ApprovalRow[]}>>(() => {
    const out: Array<{key: string; title: string; emptyText: string; data: ApprovalRow[]}> = [];
    if (canLeaveApprove) {
      out.push({
        key: 'leave',
        title: `Pending leave approvals (${leaves.length})`,
        emptyText: 'No pending leave requests.',
        data: leaves.map(item => ({kind: 'leave', item})),
      });
    }
    if (canWfApprove) {
      out.push({
        key: 'workforce',
        title: `Pending workforce requests (${wfRequests.length})`,
        emptyText: 'No pending shift, overtime, or WFH approvals.',
        data: wfRequests.map(item => ({kind: 'workforce', item})),
      });
    }
    return out;
  }, [canLeaveApprove, canWfApprove, leaves, wfRequests]);

  if (!canLeaveApprove && !canWfApprove) {
    return (
      <ScreenContainer>
        <ScreenState kind="denied" message="HRMS approval inbox isn’t available for your role." />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer>
      <SectionList
        sections={sections}
        keyExtractor={row => `${row.kind}:${row.item.id}`}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.brandPrimary} />}
        ListHeaderComponent={
          <>
            {error != null && (
              <Panel title="Approval error">
                <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                  {error}
                </Text>
              </Panel>
            )}
            {loading && leaves.length === 0 && wfRequests.length === 0 && (
              <View style={styles.pad}>
                <SkeletonList rows={4} />
              </View>
            )}
          </>
        }
        renderSectionHeader={({section}) => <SectionHeader title={section.title} />}
        renderSectionFooter={({section}) =>
          !loading && section.data.length === 0 ? (
            <View style={styles.pad}>
              <Text variant="bodySm" color="muted">
                {section.emptyText}
              </Text>
            </View>
          ) : null
        }
        renderItem={({item: row}) => {
          if (row.kind === 'leave') {
            const l = row.item;
            const who = l.employee?.fullName ?? 'Employee';
            const typeName = l.leaveTypeConfig?.name ?? l.leaveType;
            return (
              <Panel title={`${who} · ${typeName}`}>
                <Text variant="bodySm" color="secondary">
                  {l.startDate.slice(0, 10)} → {l.endDate.slice(0, 10)} · {l.totalDays}d ({l.durationMode})
                </Text>
                <View style={styles.actions}>
                  <Button
                    label="Approve"
                    loading={busyId === l.id}
                    disabled={busyId != null}
                    accessibilityLabel={`Approve leave for ${who}`}
                    onPress={() => void handleApproveLeave(l)}
                  />
                  <Button
                    label="Reject"
                    variant="destructive"
                    disabled={busyId != null}
                    accessibilityLabel={`Reject leave for ${who}`}
                    onPress={() =>
                      setRejectTarget({
                        kind: 'leave',
                        id: l.id,
                        title: `Reject ${who}'s leave?`,
                        summary: `${typeName} · ${l.startDate.slice(0, 10)} → ${l.endDate.slice(0, 10)} (${l.totalDays}d)`,
                      })
                    }
                  />
                </View>
              </Panel>
            );
          }
          const w = row.item;
          const who = w.employee?.fullName ?? 'Employee';
          return (
            <Panel title={w.title}>
              <Text variant="bodySm" color="secondary">
                {who} · {w.requestType.replace(/_/g, ' ')}
              </Text>
              <View style={styles.actions}>
                <Button
                  label="Approve"
                  loading={busyId === w.id}
                  disabled={busyId != null}
                  accessibilityLabel={`Approve ${w.title} for ${who}`}
                  onPress={() => void handleApproveWf(w)}
                />
                <Button
                  label="Reject"
                  variant="destructive"
                  disabled={busyId != null}
                  accessibilityLabel={`Reject ${w.title} for ${who}`}
                  onPress={() =>
                    setRejectTarget({
                      kind: 'workforce',
                      id: w.id,
                      title: `Reject ${w.title}?`,
                      summary: `${who} · ${w.requestType.replace(/_/g, ' ')}`,
                    })
                  }
                />
              </View>
            </Panel>
          );
        }}
      />

      <ConfirmActionSheet
        visible={rejectTarget != null}
        title={rejectTarget?.title ?? 'Reject request?'}
        summary={rejectTarget?.summary}
        confirmLabel="Reject request"
        destructive
        reasonLabel={rejectTarget?.kind === 'leave' ? 'Rejection reason' : 'Confirmation note (optional)'}
        reasonRequired={rejectTarget?.kind === 'leave'}
        reasonMinLength={rejectTarget?.kind === 'leave' ? 3 : 0}
        busy={busyId != null}
        onClose={() => setRejectTarget(null)}
        onConfirm={async reasonText => {
          if (rejectTarget == null) {
            return;
          }
          const target = rejectTarget;
          const note = (reasonText ?? '').trim();
          setBusyId(target.id);
          setError(null);
          try {
            const res =
              target.kind === 'leave'
                ? await decideHrmsLeave(scope, target.id, 'reject', note)
                : await decideHrmsWorkforceRequest(scope, target.id, 'reject');
            if (!res.result.ok) {
              setError(res.result.problem.detail ?? res.result.problem.title);
            } else {
              setRejectTarget(null);
              await load();
            }
          } finally {
            setBusyId(null);
          }
        }}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  pad: {padding: spacing.base},
  actions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm},
});
