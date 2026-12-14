import React, {useCallback, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Icon} from '../../../design/components/Icon';
import {ListRow} from '../../../design/components/ListRow';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag, type StatusSemantic} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  decideFieldAuthorizationMobile,
  fetchFieldAuthorizationsMobile,
  fetchFieldBoardMobile,
  fetchFieldTimelineMobile,
  supervisorVerifyFieldVisitMobile,
  type MobileFieldTimeline,
} from '../api';

const FIELD_STATE_FILTERS = [
  'ALL',
  'WORKING_CLIENT_SITE',
  'FIELD_DUTY_ACTIVE',
  'TRAVELLING',
  'LOCATION_UNAVAILABLE',
  'EXCEPTION_REVIEW',
  'WORKING_OFFICE',
  'WORKING_REMOTE',
] as const;

const FIELD_STATE_LABEL: Readonly<Record<string, string>> = {
  ALL: 'All states',
  WORKING_CLIENT_SITE: 'At client site',
  FIELD_DUTY_ACTIVE: 'Field duty',
  TRAVELLING: 'Travelling',
  LOCATION_UNAVAILABLE: 'Signal unavailable',
  EXCEPTION_REVIEW: 'Exception review',
  WORKING_OFFICE: 'In office',
  WORKING_REMOTE: 'Remote',
};

function fieldStateLabel(state: string): string {
  return FIELD_STATE_LABEL[state] ?? state.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function availabilitySemantic(state: string): StatusSemantic {
  switch (state) {
    case 'WORKING_OFFICE':
    case 'WORKING_CLIENT_SITE':
    case 'FIELD_DUTY_ACTIVE':
      return 'success';
    case 'TRAVELLING':
    case 'WORKING_REMOTE':
      return 'info';
    case 'LOCATION_UNAVAILABLE':
    case 'EXCEPTION_REVIEW':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function MobileTeamFieldBoardPanel({
  scope,
  online,
  canView = true,
  canApprove,
  dayKey,
  onRefreshed,
}: {
  scope: ConfirmedScope;
  online: boolean;
  canView?: boolean;
  canApprove: boolean;
  dayKey: string;
  onRefreshed: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const [stateFilter, setStateFilter] = useState<(typeof FIELD_STATE_FILTERS)[number]>('ALL');
  const [comments, setComments] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [inspectedName, setInspectedName] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<MobileFieldTimeline | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);

  const boardQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-field-board', dayKey],
    enabled: online && canView,
    load: useCallback((signal: AbortSignal) => fetchFieldBoardMobile(scope, {date: dayKey}, signal), [scope, dayKey]),
  });

  const authsQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-field-pending-auths'],
    enabled: online && canView,
    load: useCallback((signal: AbortSignal) => fetchFieldAuthorizationsMobile(scope, {status: 'PENDING_APPROVAL'}, signal), [scope]),
  });

  const filteredRows = useMemo(() => {
    const rows = boardQ.data?.rows ?? [];
    if (stateFilter === 'ALL') {
      return rows;
    }
    return rows.filter(r => r.availabilityState === stateFilter);
  }, [boardQ.data, stateFilter]);

  const inspectEmployeeTimeline = async (employeeId: string, fullName: string): Promise<void> => {
    if (!online) {
      return;
    }
    setInspectedName(fullName);
    setTimeline(null);
    setTimelineLoading(true);
    try {
      const res = await fetchFieldTimelineMobile(scope, employeeId, {date: dayKey});
      if (res != null && res.ok) {
        setTimeline(res.data);
      }
    } finally {
      setTimelineLoading(false);
    }
  };

  const verifyVisit = async (visitId: string, employeeId: string, fullName: string): Promise<void> => {
    if (!online || !canApprove) {
      return;
    }
    setBusyId(visitId);
    try {
      const {result} = await supervisorVerifyFieldVisitMobile(scope, visitId);
      if (result.ok) {
        setNotice('Visit verified by supervisor.');
        void inspectEmployeeTimeline(employeeId, fullName);
        boardQ.refresh();
        onRefreshed();
      } else {
        setNotice(result.problem.detail ?? 'Could not verify visit.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const decide = async (authId: string, decision: 'APPROVE' | 'REJECT'): Promise<void> => {
    if (!online || !canApprove) {
      return;
    }
    setBusyId(authId);
    setNotice(null);
    try {
      const comment = (comments[authId] ?? '').trim();
      const {result} = await decideFieldAuthorizationMobile(
        scope,
        authId,
        decision,
        comment || (decision === 'APPROVE' ? 'Approved via mobile team hub' : 'Rejected via mobile team hub'),
      );
      if (result.ok) {
        setNotice(`Temporary geofence ${decision === 'APPROVE' ? 'approved' : 'rejected'}.`);
        authsQ.refresh();
        boardQ.refresh();
        onRefreshed();
      } else {
        setNotice(result.problem.detail ?? 'Could not apply decision.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const pendingAuths = authsQ.data ?? [];

  return (
    <View style={styles.root}>
      <Panel title={`Live Field Board (${filteredRows.length})`}>
        <View style={styles.panelBody}>
          {boardQ.data != null && !boardQ.data.locationIntelligence.moduleActive && (
            <Text variant="caption" color="muted">
              Location Intelligence module is inactive — showing authoritative attendance sessions, visits, and field time without live map GPS streams.
            </Text>
          )}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipWrap}
            accessibilityRole="radiogroup"
            accessibilityLabel="Filter by field availability state"
          >
            {FIELD_STATE_FILTERS.map(f => (
              <Chip
                key={f}
                label={fieldStateLabel(f)}
                role="radio"
                selected={stateFilter === f}
                onPress={() => setStateFilter(f)}
              />
            ))}
          </ScrollView>
          {!online ? (
            <Text variant="caption" color="muted">
              Connect to the network to view live team field status.
            </Text>
          ) : boardQ.status === 'loading' && boardQ.data == null ? (
            <SkeletonList rows={3} />
          ) : filteredRows.length === 0 ? (
            <Text variant="caption" color="muted">
              No employees match this availability state.
            </Text>
          ) : (
            filteredRows.slice(0, 30).map(row => (
              <Pressable
                key={row.employeeId}
                onPress={() => void inspectEmployeeTimeline(row.employeeId, row.fullName)}
                accessibilityRole="button"
                accessibilityLabel={`Inspect field timeline for ${row.fullName}`}
                style={({pressed}) => [
                  styles.card,
                  {
                    backgroundColor: pressed
                      ? tokens.surfacePressed
                      : tokens.surface === tokens.surfaceSecondary
                        ? tokens.surfaceElevated
                        : tokens.surface,
                  },
                ]}
              >
                <View style={styles.rowBetween}>
                  <Text variant="labelMd" style={styles.flexOne}>
                    {row.fullName}
                  </Text>
                  <StatusTag
                    label={fieldStateLabel(row.availabilityState)}
                    semantic={availabilitySemantic(row.availabilityState)}
                  />
                </View>
                <Text variant="caption" color="secondary">
                  {[
                    row.workMode,
                    row.activeLocationName ? `Site: ${row.activeLocationName}` : null,
                    row.activeVisit ? `Visit: ${row.activeVisit.title} (${row.activeVisit.status})` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <Text variant="numericTabular" color="muted">
                  Field {row.fieldWorkMinutes}m · Travel {row.travelMinutes}m · Office {row.officeMinutes}m
                  {row.waitingMinutes > 0 ? ` · Wait ${row.waitingMinutes}m` : ''}
                </Text>
                <View style={styles.rowBetween}>
                  <Text variant="caption" color="muted">
                    {row.liveLocation != null
                      ? `Live GPS (±${Math.round(row.liveLocation.accuracyMeters)}m)`
                      : `Visibility: ${row.locationVisibility.replace(/_/g, ' ')}`}
                  </Text>
                  <Icon name="chevron-right" size={14} color={tokens.textMuted} />
                </View>
              </Pressable>
            ))
          )}
        </View>
      </Panel>

      <Panel title={`Pending Temporary Geofences (${pendingAuths.length})`}>
        <View style={styles.panelBody}>
          {pendingAuths.length === 0 ? (
            <Text variant="caption" color="muted">
              No temporary geofence requests awaiting decision.
            </Text>
          ) : (
            pendingAuths.map(auth => (
              <View
                key={auth.id}
                style={[
                  styles.card,
                  {
                    backgroundColor:
                      tokens.surface === tokens.surfaceSecondary
                        ? tokens.surfaceElevated
                        : tokens.surface,
                  },
                ]}
              >
                <View style={styles.rowBetween}>
                  <Text variant="labelMd" style={styles.flexOne}>
                    {auth.label}
                  </Text>
                  <StatusTag label={auth.status} semantic="warning" />
                </View>
                <Text variant="caption" color="secondary">
                  {auth.employee?.fullName ?? 'Employee'} · Radius {auth.radiusMeters}m
                </Text>
                {auth.reason != null && auth.reason !== '' && (
                  <Text variant="caption" color="muted">
                    {auth.reason}
                  </Text>
                )}
                {canApprove && online && (
                  <>
                    <TextField
                      value={comments[auth.id] ?? ''}
                      onChangeText={t => setComments(prev => ({...prev, [auth.id]: t}))}
                      placeholder="Decision comment (optional)"
                      accessibilityLabel={`Decision comment for ${auth.label}`}
                    />
                    <View style={styles.btnRow}>
                      <Button
                        label="Approve"
                        size="sm"
                        loading={busyId === auth.id}
                        onPress={() => void decide(auth.id, 'APPROVE')}
                      />
                      <Button
                        label="Reject"
                        size="sm"
                        variant="destructive"
                        loading={busyId === auth.id}
                        onPress={() => void decide(auth.id, 'REJECT')}
                      />
                    </View>
                  </>
                )}
              </View>
            ))
          )}
          {notice != null && (
            <Text variant="bodySm" color="secondary">
              {notice}
            </Text>
          )}
        </View>
      </Panel>

      {inspectedName != null && (
        <Sheet
          title={`${inspectedName} — Field Timeline`}
          onClose={() => {
            setInspectedName(null);
            setTimeline(null);
          }}
        >
          <View style={styles.sheetPad}>
            {timelineLoading ? (
              <SkeletonList rows={3} />
            ) : timeline == null ? (
              <Text variant="bodySm" color="muted">
                Could not load field timeline.
              </Text>
            ) : (
              <>
                <StatusTag
                  label={timeline.locationIntelligence.moduleActive ? 'Location Intelligence Active' : 'Sessions & Visits Only'}
                  semantic={timeline.locationIntelligence.moduleActive ? 'success' : 'neutral'}
                />
                {timeline.locationIntelligence.note != null && (
                  <Text variant="caption" color="muted">
                    {timeline.locationIntelligence.note}
                  </Text>
                )}
                <Panel title={`Client Visits (${timeline.confirmedWorkVisits.length})`}>
                  {timeline.confirmedWorkVisits.length === 0 ? (
                    <Text variant="caption" color="muted">
                      No visits for {dayKey}.
                    </Text>
                  ) : (
                    timeline.confirmedWorkVisits.map((v, idx) => {
                      const vId = String(v.id ?? idx);
                      const vStatus = String(v.status ?? '');
                      const verified = Boolean(v.supervisorVerifiedAt);
                      return (
                        <View key={vId} style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
                          <ListRow title={String(v.title ?? 'Client Visit')} subtitle={`Status: ${vStatus}${verified ? ' · Verified' : ''}`} />
                          {canApprove && !verified && vStatus === 'COMPLETED' && (
                            <Button
                              label="Supervisor verify visit"
                              size="sm"
                              variant="secondary"
                              loading={busyId === vId}
                              onPress={() => void verifyVisit(vId, timeline.employee.id, inspectedName)}
                            />
                          )}
                        </View>
                      );
                    })
                  )}
                </Panel>
                {timeline.gapReports.length > 0 && (
                  <Panel title={`GPS Gap Reports (${timeline.gapReports.length})`}>
                    {timeline.gapReports.map((g, idx) => (
                      <ListRow
                        key={String(g.id ?? idx)}
                        title={String(g.reason ?? 'Location signal gap')}
                        subtitle={`${String(g.fromAt ?? '')} → ${String(g.toAt ?? '')}`}
                      />
                    ))}
                  </Panel>
                )}
              </>
            )}
          </View>
        </Sheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {gap: spacing.md},
  panelBody: {gap: spacing.sm},
  chipWrap: {flexDirection: 'row', gap: spacing.xs, paddingBottom: spacing.xs},
  card: {borderRadius: radius.md, padding: spacing.md, gap: spacing.xs},
  rowBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.xs},
  flexOne: {flex: 1},
  btnRow: {flexDirection: 'row', gap: spacing.sm},
  sheetPad: {padding: spacing.base, gap: spacing.sm},
});
