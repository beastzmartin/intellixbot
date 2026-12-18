import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow} from '../../../design/components/ListRow';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag, type StatusSemantic} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import {generateUuidV4, outboxQueue} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {
  captureVerifiedGpsWithGuidance,
  openAppPermissionSettings,
  type PermissionGuidance,
} from '../../../infrastructure/permissions/attendancePermissions';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  fetchFieldAuthorizationsMobile,
  fetchFieldLocationsMobile,
  fetchFieldOverviewMobile,
  fetchFieldTimelineMobile,
  fetchFieldVisitsMobile,
  requestFieldAuthorizationMobile,
  submitWorkModeCorrectionMobile,
  switchWorkModeMobile,
  transitionFieldVisitMobile,
  type MobileFieldAuthorization,
  type MobileFieldLocation,
  type MobileFieldOverview,
  type MobileFieldTimeline,
  type MobileFieldVisit,
} from '../api';

const MODE_OPTIONS: Array<{value: 'OFFICE' | 'FIELD' | 'TRAVEL' | 'WAITING' | 'REMOTE'; label: string}> = [
  {value: 'OFFICE', label: 'Office'},
  {value: 'FIELD', label: 'Field duty'},
  {value: 'TRAVEL', label: 'Travelling'},
  {value: 'WAITING', label: 'Waiting'},
  {value: 'REMOTE', label: 'WFH / Remote'},
];

const OUTCOME_OPTIONS = ['COMPLETED_AS_PLANNED', 'CLIENT_UNAVAILABLE', 'RESCHEDULED', 'PARTIAL'] as const;
const OUTCOME_LABEL: Readonly<Record<(typeof OUTCOME_OPTIONS)[number], string>> = {
  COMPLETED_AS_PLANNED: 'Completed as planned',
  CLIENT_UNAVAILABLE: 'Client unavailable',
  RESCHEDULED: 'Rescheduled',
  PARTIAL: 'Partial',
};

function visitStatusSemantic(status: string): StatusSemantic {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'IN_PROGRESS':
      return 'info';
    case 'EN_ROUTE':
      return 'warning';
    case 'CANCELLED':
    case 'MISSED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function MobileFieldDutyPanel({
  scope,
  currentWorkMode,
  employeeId,
  onChanged,
}: {
  scope: ConfirmedScope;
  currentWorkMode?: string | null | undefined;
  employeeId?: string | null | undefined;
  onChanged?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const navigation = useNavigation<NativeStackNavigationProp<WorkspaceStackParamList>>();

  const [overview, setOverview] = useState<MobileFieldOverview | null>(null);
  const [visits, setVisits] = useState<MobileFieldVisit[]>([]);
  const [auths, setAuths] = useState<MobileFieldAuthorization[]>([]);
  const [locations, setLocations] = useState<MobileFieldLocation[]>([]);
  const [timeline, setTimeline] = useState<MobileFieldTimeline | null>(null);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [locationsOpen, setLocationsOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{kind: 'info' | 'error' | 'success'; text: string} | null>(null);
  const [gpsGuidance, setGpsGuidance] = useState<PermissionGuidance | null>(null);

  const [tempOpen, setTempOpen] = useState(false);
  const [tempLabel, setTempLabel] = useState('');
  const [tempLat, setTempLat] = useState('');
  const [tempLon, setTempLon] = useState('');
  const [tempRadius, setTempRadius] = useState('150');
  const [tempReason, setTempReason] = useState('');
  const [tempCoordsOpen, setTempCoordsOpen] = useState(false);
  const [gpsFillBusy, setGpsFillBusy] = useState(false);

  const [wmReqOpen, setWmReqOpen] = useState(false);
  const [wmTarget, setWmTarget] = useState<'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD'>('FIELD');
  const [wmReason, setWmReason] = useState('');

  const [outcome, setOutcome] = useState<(typeof OUTCOME_OPTIONS)[number]>('COMPLETED_AS_PLANNED');

  const todayKey = new Date().toISOString().slice(0, 10);

  const refresh = useCallback(async () => {
    if (!online) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [ov, vs, au, locs] = await Promise.all([
        fetchFieldOverviewMobile(scope, {date: todayKey}),
        fetchFieldVisitsMobile(scope, {date: todayKey}),
        fetchFieldAuthorizationsMobile(scope),
        fetchFieldLocationsMobile(scope, {status: 'ACTIVE'}),
      ]);
      if (ov?.ok) {
        setOverview(ov.data);
      }
      if (vs?.ok) {
        setVisits(vs.data);
      }
      if (au?.ok) {
        setAuths(au.data);
      }
      if (locs?.ok) {
        setLocations(locs.data);
      }
    } finally {
      setLoading(false);
    }
  }, [online, scope, todayKey]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openMyTimeline = async (): Promise<void> => {
    if (!online || employeeId == null) {
      return;
    }
    setTimelineOpen(true);
    const res = await fetchFieldTimelineMobile(scope, employeeId, {date: todayKey});
    if (res?.ok) {
      setTimeline(res.data);
    }
  };

  const prefillGps = async (): Promise<void> => {
    setGpsFillBusy(true);
    setGpsGuidance(null);
    try {
      const assessment = await captureVerifiedGpsWithGuidance(10_000, 150);
      if (assessment.guidance != null) {
        setGpsGuidance(assessment.guidance);
      }
      if (assessment.capture.kind === 'reading') {
        setTempLat(assessment.capture.latitude.toFixed(6));
        setTempLon(assessment.capture.longitude.toFixed(6));
      }
    } finally {
      setGpsFillBusy(false);
    }
  };

  const switchMode = async (targetMode: 'OFFICE' | 'FIELD' | 'TRAVEL' | 'WAITING' | 'REMOTE'): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(true);
    setNotice(null);
    setGpsGuidance(null);
    try {
      const assessment = await captureVerifiedGpsWithGuidance(6_000, 150);
      if (assessment.guidance != null) {
        setGpsGuidance(assessment.guidance);
      }
      const gps = assessment.capture.kind === 'reading' ? assessment.capture : null;

      const occurredAt = new Date().toISOString();
      const key = `wm-${generateUuidV4()}`;
      if (!online) {
        try {
          await outboxQueue.enqueueAttendancePunch(
            scope,
            {
              eventType: 'WORK_MODE_SWITCH',
              occurredAt,
              clientEventId: key,
              sessionType: targetMode,
              isPayableTravel: targetMode === 'TRAVEL',
              latitude: gps?.latitude,
              longitude: gps?.longitude,
              accuracyMeters: gps?.accuracyMeters,
              isMocked: gps?.isMocked,
              clientRecordedAt: occurredAt,
            },
            {idempotencyKey: key},
          );
          setNotice({kind: 'info', text: `Offline: queued mode switch to ${targetMode}.`});
        } catch {
          setNotice({kind: 'error', text: 'Could not save offline mode switch to device storage.'});
        }
        return;
      }

      const {result} = await switchWorkModeMobile(scope, {
        targetMode,
        latitude: gps?.latitude,
        longitude: gps?.longitude,
        accuracyMeters: gps?.accuracyMeters,
      });
      if (result.ok) {
        setNotice({kind: 'success', text: `Switched session to ${targetMode.replace(/_/g, ' ')}.`});
        await refresh();
        onChanged?.();
      } else if (result.isNetworkError) {
        try {
          await outboxQueue.enqueueAttendancePunch(
            scope,
            {
              eventType: 'WORK_MODE_SWITCH',
              occurredAt,
              clientEventId: key,
              sessionType: targetMode,
              isPayableTravel: targetMode === 'TRAVEL',
              latitude: gps?.latitude,
              longitude: gps?.longitude,
              accuracyMeters: gps?.accuracyMeters,
              isMocked: gps?.isMocked,
              clientRecordedAt: occurredAt,
            },
            {idempotencyKey: key},
          );
          setNotice({kind: 'error', text: 'Connection lost; queued work mode switch offline.'});
        } catch {
          setNotice({kind: 'error', text: 'Connection lost and offline storage failed to save mode switch.'});
        }
      } else {
        setNotice({kind: 'error', text: result.problem.detail ?? 'Could not switch work mode.'});
      }
    } finally {
      setBusy(false);
    }
  };

  const actVisit = async (visitId: string, action: 'START_TRAVEL' | 'CHECK_IN' | 'COMPLETE'): Promise<void> => {
    if (busy) {
      return;
    }
    if (!online && action === 'START_TRAVEL') {
      setNotice({
        kind: 'info',
        text: 'Start travel requires live connectivity and cannot be queued offline — check in on arrival if offline.',
      });
      return;
    }

    setBusy(true);
    setNotice(null);
    setGpsGuidance(null);
    try {
      const assessment = await captureVerifiedGpsWithGuidance(6_000, 150);
      if (assessment.guidance != null) {
        setGpsGuidance(assessment.guidance);
      }
      const gps = assessment.capture.kind === 'reading' ? assessment.capture : null;

      const occurredAt = new Date().toISOString();
      const key = `fv-${generateUuidV4()}`;
      if (!online) {
        try {
          await outboxQueue.enqueueAttendancePunch(
            scope,
            {
              eventType: action === 'CHECK_IN' ? 'FIELD_VISIT_CHECK_IN' : 'FIELD_VISIT_COMPLETE',
              occurredAt,
              clientEventId: key,
              fieldVisitId: visitId,
              visitOutcome: action === 'COMPLETE' ? outcome : undefined,
              latitude: gps?.latitude,
              longitude: gps?.longitude,
              accuracyMeters: gps?.accuracyMeters,
              isMocked: gps?.isMocked,
              clientRecordedAt: occurredAt,
            },
            {idempotencyKey: key},
          );
          setNotice({kind: 'info', text: `Offline: queued visit ${action.toLowerCase().replace('_', ' ')}.`});
        } catch {
          setNotice({kind: 'error', text: 'Could not persist field visit action to device storage.'});
        }
        return;
      }

      const {result} = await transitionFieldVisitMobile(scope, visitId, action, {
        latitude: gps?.latitude,
        longitude: gps?.longitude,
        accuracyMeters: gps?.accuracyMeters,
        outcome: action === 'COMPLETE' ? outcome : undefined,
      });
      if (result.ok) {
        setNotice({kind: 'success', text: `Client visit ${action.toLowerCase().replace('_', ' ')} saved.`});
        await refresh();
        onChanged?.();
      } else if (result.isNetworkError) {
        if (action === 'START_TRAVEL') {
          setNotice({
            kind: 'error',
            text: 'Connection lost starting travel. Reconnect to update travel state or check in when on site.',
          });
          return;
        }
        try {
          await outboxQueue.enqueueAttendancePunch(
            scope,
            {
              eventType: action === 'CHECK_IN' ? 'FIELD_VISIT_CHECK_IN' : 'FIELD_VISIT_COMPLETE',
              occurredAt,
              clientEventId: key,
              fieldVisitId: visitId,
              visitOutcome: action === 'COMPLETE' ? outcome : undefined,
              latitude: gps?.latitude,
              longitude: gps?.longitude,
              accuracyMeters: gps?.accuracyMeters,
              isMocked: gps?.isMocked,
              clientRecordedAt: occurredAt,
            },
            {idempotencyKey: key},
          );
          setNotice({kind: 'error', text: 'Connection lost; queued visit action offline.'});
        } catch {
          setNotice({kind: 'error', text: 'Connection lost and device storage failed to save visit action.'});
        }
      } else {
        setNotice({kind: 'error', text: result.problem.detail ?? 'Visit action failed.'});
      }
    } finally {
      setBusy(false);
    }
  };

  const submitTempLocation = async (): Promise<void> => {
    const lat = Number(tempLat);
    const lon = Number(tempLon);
    if (!tempLabel.trim() || Number.isNaN(lat) || Number.isNaN(lon)) {
      setNotice({kind: 'error', text: 'Enter site label and capture or enter valid coordinates.'});
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const from = new Date().toISOString();
      const to = new Date(Date.now() + 8 * 3_600_000).toISOString();
      const {result} = await requestFieldAuthorizationMobile(scope, {
        label: tempLabel.trim(),
        latitude: lat,
        longitude: lon,
        radiusMeters: Number(tempRadius) || 150,
        validFrom: from,
        validTo: to,
        reason: tempReason.trim() || 'Client / site duty authorization',
      });
      if (result.ok) {
        setNotice({kind: 'success', text: 'Temporary site authorization submitted.'});
        setTempOpen(false);
        setTempLabel('');
        setTempReason('');
        await refresh();
      } else {
        setNotice({kind: 'error', text: result.problem.detail ?? 'Could not request temporary location.'});
      }
    } finally {
      setBusy(false);
    }
  };

  const submitWorkModeCorrection = async (): Promise<void> => {
    if (wmReason.trim().length < 5) {
      setNotice({kind: 'error', text: 'Reason must be at least 5 characters.'});
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const {result} = await submitWorkModeCorrectionMobile(scope, {
        date: todayKey,
        requestedWorkMode: wmTarget,
        reason: wmReason.trim(),
      });
      if (result.ok) {
        setNotice({kind: 'success', text: 'Work-mode correction submitted for approval.'});
        setWmReqOpen(false);
        setWmReason('');
      } else {
        setNotice({kind: 'error', text: result.problem.detail ?? 'Failed to submit work-mode request.'});
      }
    } finally {
      setBusy(false);
    }
  };

  const totals = overview?.totals;
  const activeMode = currentWorkMode ?? 'ON_SITE';
  const locIntel = overview?.locationIntelligence;

  return (
    <View style={styles.root}>
      <View style={styles.rowBetween}>
        <View style={styles.rowWrap}>
          <StatusTag label={`Mode: ${activeMode.replace(/_/g, ' ')}`} semantic="info" />
          {locIntel != null && (
            <StatusTag
              label={locIntel.moduleActive ? 'Location Intel: Active' : 'Location Intel: Off'}
              semantic={locIntel.moduleActive ? 'success' : 'neutral'}
            />
          )}
        </View>
        {locations.length > 0 && (
          <Button
            label={`Sites (${locations.length})`}
            size="sm"
            variant="ghost"
            onPress={() => setLocationsOpen(true)}
          />
        )}
      </View>

      {totals != null && (
        <Text variant="numericTabular" color="secondary">
          Field {totals.fieldWorkMinutes}m · Travel {totals.travelMinutes}m · Office {totals.officeMinutes}m · Visits{' '}
          {totals.visitStats.completed}/{totals.visitStats.totalPlanned}
        </Text>
      )}

      <Text variant="labelSm" color="secondary">
        Switch Live Segment
      </Text>
      <View style={styles.chipWrap}>
        {MODE_OPTIONS.map(opt => (
          <Chip
            key={opt.value}
            label={opt.label}
            role="button"
            disabled={busy}
            selected={activeMode === opt.value}
            onPress={() => void switchMode(opt.value)}
          />
        ))}
      </View>

      <View style={styles.rowWrap}>
        {employeeId != null && online && (
          <Button label="Field timeline" size="sm" variant="secondary" onPress={() => void openMyTimeline()} />
        )}
        <Button
          label={tempOpen ? 'Close Temp Site' : 'Request Temp Site'}
          size="sm"
          variant="ghost"
          onPress={() => {
            const next = !tempOpen;
            setTempOpen(next);
            if (next && tempLat === '' && tempLon === '') {
              void prefillGps();
            }
          }}
        />
        <Button
          label={wmReqOpen ? 'Close Mode Fix' : 'Fix Day Mode'}
          size="sm"
          variant="ghost"
          onPress={() => setWmReqOpen(v => !v)}
        />
      </View>

      {gpsGuidance != null && (
        <View style={[styles.card, {backgroundColor: tokens.semanticWarningSurface}]}>
          <Text variant="labelSm">{gpsGuidance.title}</Text>
          <Text variant="caption" color="secondary">
            {gpsGuidance.message}
          </Text>
          {gpsGuidance.canOpenSettings && (
            <Button
              label="Open Settings"
              size="sm"
              variant="secondary"
              onPress={() => void openAppPermissionSettings()}
            />
          )}
        </View>
      )}

      {tempOpen && (
        <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
          <View style={styles.rowBetween}>
            <Text variant="labelMd">Temporary location request</Text>
            <Button
              label={gpsFillBusy ? 'Locating…' : tempLat !== '' ? 'Refresh GPS' : 'Use current GPS'}
              icon="pin"
              size="sm"
              variant="secondary"
              loading={gpsFillBusy}
              onPress={() => void prefillGps()}
            />
          </View>
          {tempLat !== '' && tempLon !== '' && (
            <Text variant="caption" color="secondary">
              GPS captured ({Number(tempLat).toFixed(4)}, {Number(tempLon).toFixed(4)}) · Radius {tempRadius || '150'}m
            </Text>
          )}
          <TextField label="Site / Client label" value={tempLabel} onChangeText={setTempLabel} placeholder="e.g. Acme Warehouse" />
          <TextField label="Reason" value={tempReason} onChangeText={setTempReason} placeholder="On-site audit / delivery" />
          <MoreOptionsToggle
            label="Enter coordinates manually"
            summary={tempLat !== '' && tempLon !== '' ? `${tempLat}, ${tempLon}` : 'Optional manual pin'}
            expanded={tempCoordsOpen || (tempLat === '' && !gpsFillBusy && gpsGuidance != null)}
            onToggle={() => setTempCoordsOpen(v => !v)}
          >
            <View style={styles.listGap}>
              <View style={styles.row}>
                <View style={styles.flexOne}>
                  <TextField label="Latitude" value={tempLat} onChangeText={setTempLat} keyboardType="numeric" />
                </View>
                <View style={styles.flexOne}>
                  <TextField label="Longitude" value={tempLon} onChangeText={setTempLon} keyboardType="numeric" />
                </View>
              </View>
              <TextField label="Radius (meters)" value={tempRadius} onChangeText={setTempRadius} keyboardType="numeric" />
            </View>
          </MoreOptionsToggle>
          <Button label="Submit authorization" loading={busy} disabled={!online || busy} onPress={() => void submitTempLocation()} />
        </View>
      )}

      {wmReqOpen && (
        <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
          <Text variant="labelMd">Request Work-Mode Change</Text>
          <View style={styles.chipWrap}>
            {(['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] as const).map(m => (
              <Chip key={m} label={m.replace('_', ' ')} selected={wmTarget === m} onPress={() => setWmTarget(m)} />
            ))}
          </View>
          <TextField label="Reason" value={wmReason} onChangeText={setWmReason} placeholder="Worked from client site" />
          <Button label="Submit Correction" loading={busy} disabled={!online || busy} onPress={() => void submitWorkModeCorrection()} />
        </View>
      )}

      {visits.length > 0 && (
        <View style={styles.listGap}>
          <Text variant="labelSm" color="secondary">
            Today’s Client &amp; Site Visits ({visits.length})
          </Text>
          {visits.map(v => (
            <View
              key={v.id}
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
                  {v.title}
                </Text>
                <StatusTag label={v.status.replace(/_/g, ' ')} semantic={visitStatusSemantic(v.status)} />
              </View>
              <Text variant="caption" color="secondary">
                {[v.location?.name, v.client?.name, v.project?.name].filter(Boolean).join(' · ') || 'Client site visit'}
              </Text>
              {v.task != null && ((): React.JSX.Element => {
                const linkedTask = v.task;
                return (
                  <Button
                    label={`Open linked task: ${linkedTask.taskKey}`}
                    size="sm"
                    variant="ghost"
                    onPress={() =>
                      navigation.navigate('TaskDetail', {
                        taskId: linkedTask.id,
                        workspaceId: scope.workspaceId,
                      })
                    }
                  />
                );
              })()}
              {v.status === 'IN_PROGRESS' && (
                <View style={styles.chipWrap}>
                  {OUTCOME_OPTIONS.map(o => (
                    <Chip key={o} label={OUTCOME_LABEL[o]} role="radio" selected={outcome === o} onPress={() => setOutcome(o)} />
                  ))}
                </View>
              )}
              <View style={styles.rowWrap}>
                {v.status === 'SCHEDULED' && (
                  <Button label="Start Travel" size="sm" variant="secondary" disabled={busy} onPress={() => void actVisit(v.id, 'START_TRAVEL')} />
                )}
                {(v.status === 'SCHEDULED' || v.status === 'EN_ROUTE') && (
                  <Button label="Check in Site" size="sm" disabled={busy} onPress={() => void actVisit(v.id, 'CHECK_IN')} />
                )}
                {v.status === 'IN_PROGRESS' && (
                  <Button label="Complete Visit" size="sm" disabled={busy} onPress={() => void actVisit(v.id, 'COMPLETE')} />
                )}
              </View>
            </View>
          ))}
        </View>
      )}

      {auths.length > 0 && (
        <Text variant="caption" color="muted">
          Temporary geofences: {auths.filter(a => a.status === 'ACTIVE').length} active ·{' '}
          {auths.filter(a => a.status === 'PENDING_APPROVAL').length} pending approval
        </Text>
      )}

      {loading && <SkeletonList rows={2} />}
      {notice != null && (
        <Text
          variant="bodySm"
          color={notice.kind === 'error' ? 'danger' : notice.kind === 'success' ? 'success' : 'secondary'}
        >
          {notice.text}
        </Text>
      )}

      {locationsOpen && (
        <Sheet title="Authorized Workplaces & Sites" onClose={() => setLocationsOpen(false)}>
          <View style={styles.sheetBody}>
            {locations.map(loc => (
              <ListRow
                key={loc.id}
                title={loc.name}
                subtitle={`${loc.kind.replace(/_/g, ' ')}${loc.address ? ` · ${loc.address}` : loc.isRemoteAuthorized ? ' · Coordinates protected' : ''}`}
                meta={loc.geofenceEnabled ? `${loc.radiusMeters}m` : 'Open'}
              />
            ))}
          </View>
        </Sheet>
      )}

      {timelineOpen && (
        <Sheet title="Daily Field Timeline" onClose={() => setTimelineOpen(false)}>
          <View style={styles.sheetBody}>
            {timeline == null ? (
              <SkeletonList rows={3} />
            ) : (
              <>
                <StatusTag
                  label={timeline.locationIntelligence.moduleActive ? 'Location Intelligence Active' : 'Authoritative Sessions Only'}
                  semantic={timeline.locationIntelligence.moduleActive ? 'success' : 'neutral'}
                />
                {timeline.locationIntelligence.note != null && (
                  <Text variant="caption" color="muted">
                    {timeline.locationIntelligence.note}
                  </Text>
                )}
                <Panel title={`Visits (${timeline.confirmedWorkVisits.length})`}>
                  {timeline.confirmedWorkVisits.length === 0 ? (
                    <Text variant="caption" color="muted">
                      No field visits recorded for today.
                    </Text>
                  ) : (
                    timeline.confirmedWorkVisits.map((v, idx) => (
                      <ListRow
                        key={String(v.id ?? idx)}
                        title={String(v.title ?? 'Client visit')}
                        subtitle={String(v.status ?? '')}
                      />
                    ))
                  )}
                </Panel>
                {timeline.detectedPlaceVisits.length > 0 && (
                  <Panel title={`Detected Places (${timeline.detectedPlaceVisits.length})`}>
                    {timeline.detectedPlaceVisits.map((p, idx) => (
                      <ListRow
                        key={String(p.id ?? idx)}
                        title={String((p.place as {name?: string} | undefined)?.name ?? 'Place arrival')}
                        subtitle={String(p.enteredAt ?? '')}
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
  root: {gap: spacing.sm},
  rowBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.xs},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  chipWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  row: {flexDirection: 'row', gap: spacing.xs},
  flexOne: {flex: 1},
  listGap: {gap: spacing.xs},
  card: {borderRadius: radius.md, padding: spacing.md, gap: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
});
