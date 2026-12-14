import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Platform, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery, type ScopedWriteResult} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow, RowPlacementContext} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {
  fetchMe,
  fetchMyGaps,
  fetchMyHistory,
  pauseTracking,
  reportGap,
  REASON_TEXT,
  resumeTracking,
  SCHEDULE_TEXT,
  setConsent,
  STATUS_TEXT,
  type TimelineItem,
} from '../api';
import {
  disableBackgroundTracking,
  engineFor,
  requestAndEnableBackgroundTracking,
  useTrackingSnapshot,
} from '../useLocationTracking';

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
type Range = 'today' | '7d';

const fmtDur = (s: number | null | undefined): string => {
  if (s == null) {return '—';}
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const fmtDist = (m: number): string => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
const time = (iso?: string | null): string => (iso ? new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '—');
const ago = (iso?: string | null): string => {
  if (!iso) {return 'never';}
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86_400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} d ago`;
};

const GAP_REASONS = [
  {value: 'GPS_UNAVAILABLE', label: 'No GPS'},
  {value: 'NO_SIGNAL', label: 'No signal'},
  {value: 'DEVICE_OFF', label: 'Phone off'},
  {value: 'PERMISSION_REVOKED', label: 'Permission off'},
  {value: 'OTHER', label: 'Other'},
] as const;

/**
 * The employee's own view: whether they are recorded right now and why, their policy and schedule,
 * the disclosure they agreed to, and everything recorded about them. Writes are online only.
 */
export function MyTrackingScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const online = useIsOnline();
  const allowed = useCapability('locationIntel.self') === 'allowed';
  const engine = useTrackingSnapshot(scope);
  const [range, setRange] = useState<Range>('today');
  const [busy, setBusy] = useState(false);
  const [gapOpen, setGapOpen] = useState(false);
  const [gapHours, setGapHours] = useState('1');
  const [gapReason, setGapReason] = useState<string>('GPS_UNAVAILABLE');
  const [gapNote, setGapNote] = useState('');
  const [policySheetOpen, setPolicySheetOpen] = useState(false);
  const [bgOptedIn, setBgOptedIn] = useState(() => engineFor(scope).isBackgroundOptedIn());
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    const eng = engineFor(scope);
    setBgOptedIn(eng.isBackgroundOptedIn());
    return eng.subscribe(() => setBgOptedIn(eng.isBackgroundOptedIn()));
  }, [scope]);

  const handleToggleBackground = async () => {
    if (bgOptedIn) {
      await disableBackgroundTracking(scope);
      setToastMessage('Background tracking paused; foreground updates continue while this screen is open.');
      return;
    }
    const status = await requestAndEnableBackgroundTracking(scope);
    if (status === 'enabled') {
      setToastMessage('Authorized background tracking enabled for your scheduled hours.');
    } else if (status === 'denied') {
      setToastMessage('Allow "Always" location permission in App Settings to continue recording in the background.');
    } else {
      setToastMessage('Native background location service is unavailable in this build.');
    }
  };

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const me = useScopedQuery({scope, key: ['location', 'me'], enabled: allowed, load: useCallback((signal: AbortSignal) => fetchMe(scope, signal), [scope])});
  const bounds = useMemo(() => {
    const to = new Date();
    const from = new Date(to);
    if (range === 'today') {from.setHours(0, 0, 0, 0);} else {from.setDate(from.getDate() - 7);}
    return {from: from.toISOString(), to: to.toISOString()};
  }, [range]);
  const history = useScopedQuery({
    scope,
    key: ['location', 'history', range],
    enabled: allowed && me.data?.tracking.moduleActive !== false,
    load: useCallback((signal: AbortSignal) => fetchMyHistory(scope, bounds.from, bounds.to, signal), [scope, bounds]),
  });
  const gaps = useScopedQuery({scope, key: ['location', 'gaps'], enabled: allowed, load: useCallback((signal: AbortSignal) => fetchMyGaps(scope, signal), [scope])});

  const refresh = useCallback(() => {
    me.refresh();
    history.refresh();
    gaps.refresh();
  }, [me, history, gaps]);

  const act = async (fn: () => Promise<ScopedWriteResult<unknown>>) => {
    setBusy(true);
    try {
      const {result} = await fn();
      if (!result.ok) {
        setToastMessage(result.problem.detail ?? 'Could not save tracking update. Try again.');
      }
      engineFor(scope).refreshSoon();
      refresh();
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) {return <ScreenState kind="denied" message="Location tracking isn’t part of your role in this workspace." />;}
  if (me.status === 'loading' && !me.data) {return <ScreenState kind="loading" />;}
  if (!me.data) {return <ScreenState kind={me.status === 'offline' ? 'offline' : 'error'} message={me.error ?? 'Your tracking status could not be loaded.'} onRetry={me.refresh} />;}

  const t = me.data.tracking;
  // Allowed by the server, and readings actually arriving (not stale, no device problem)
  const recording = t.authorisedNow && ['MOVING', 'STATIONARY'].includes(me.data.liveStatus) && !me.data.stale;
  const blockedOnDevice = t.authorisedNow && !recording;
  const tt = history.data?.timeline.totals;

  return (
    <View style={styles.screenWrap}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={me.refreshing || history.refreshing || gaps.refreshing}
            onRefresh={refresh}
            tintColor={tokens.textMuted}
          />
        }
      >
        <Panel title="Right now">
          <View style={styles.row}>
            <StatusTag
              label={recording ? 'Recording' : blockedOnDevice ? 'Can’t record' : 'Not recording'}
              semantic={recording ? 'info' : blockedOnDevice ? 'warning' : 'neutral'}
            />
            {recording && <Text variant="bodySm" color="secondary">{STATUS_TEXT[me.data.liveStatus] ?? me.data.liveStatus}</Text>}
          </View>
          <Text variant="bodyMd" style={styles.gap}>
            {recording
              ? 'Your location is updated while this app is active on screen.'
              : blockedOnDevice
                ? 'Recording is permitted now, but no recent readings are arriving from this device.'
                : REASON_TEXT[t.reason ?? ''] ?? 'Not recording'}
          </Text>
          <Text variant="caption" color="muted" style={styles.gap}>
            {bgOptedIn
              ? 'Background updates are authorized when your schedule and consent are active.'
              : 'Location updates pause automatically when the app leaves the screen unless you enable Always background tracking.'}
          </Text>
          {Platform.OS !== 'web' && t.consent.current && t.policy && (
            <View style={styles.actions}>
              <Button
                label={bgOptedIn ? 'Disable background tracking' : 'Enable background tracking'}
                variant="secondary"
                size="sm"
                onPress={() => void handleToggleBackground()}
              />
            </View>
          )}
          {engine.droppedOverflow > 0 && (
            <Text variant="caption" color="warning">
              {engine.droppedOverflow} oldest readings were dropped because the phone was offline too long.
            </Text>
          )}
          {t.consent.current && t.policy && (
            <View style={styles.actions}>
              {t.paused ? (
                <Button label="Resume tracking" icon="play" loading={busy} disabled={!online} onPress={() => act(() => resumeTracking(scope))} />
              ) : me.data.settings.allowEmployeePause ? (
                <Button label="Pause tracking" icon="pause" variant="secondary" loading={busy} disabled={!online} onPress={() => act(() => pauseTracking(scope))} />
              ) : null}
            </View>
          )}
        </Panel>

        <Panel title="Policy & privacy">
          <ListRow
            icon="shield"
            title="Tracking policy & privacy"
            subtitle={
              t.policy != null
                ? `${t.policy.name} · ${t.consent.current ? 'Agreement active' : 'Agreement required'}`
                : 'No tracking policy assigned'
            }
            showChevron
            onPress={() => setPolicySheetOpen(true)}
          />
        </Panel>

        <View style={styles.heading} accessibilityRole="header">
          <Text variant="headingSm" style={styles.flex}>What was recorded</Text>
          {tt ? <Text variant="numericTabular" color="muted">{tt.recordedPoints} readings</Text> : null}
        </View>
        <Segmented options={[{value: 'today', label: 'Today'}, {value: '7d', label: '7 days'}]} value={range} onChange={setRange} style={styles.segmented} />
        {history.data && tt ? (
          <>
            <View style={styles.bleed}>
              <MetricGrid>
                <MetricCard label="Distance" value={fmtDist(tt.distanceMeters)} />
                <MetricCard label="Journeys" value={tt.journeys} />
                <MetricCard label="Stops" value={tt.stops} />
                <MetricCard label="No data" value={fmtDur(tt.missingSeconds)} />
              </MetricGrid>
            </View>
            {history.data.timeline.items.length === 0 && <Text variant="bodySm" color="secondary">No readings in this period.</Text>}
            {(history.data.timeline.items.length > 0 || history.data.visits.length > 0) && (
              <ListGroup>
                {history.data.timeline.items.map((item, i) => (
                  <ListRow key={i} title={itemTitle(item)} subtitle={`${time(item.startedAt ?? item.fromAt)} – ${time(item.endedAt ?? item.toAt)}${item.kind === 'MISSING' ? ' · position unknown' : ''}`} />
                ))}
                {history.data.visits.map(v => (
                  <ListRow key={v.id} icon="pin" title={v.placeName} subtitle={`${time(v.enteredAt)} – ${v.exitedAt ? time(v.exitedAt) : 'now'}`} meta={v.status === 'OPEN' ? 'inside' : fmtDur(v.durationSeconds)} />
                ))}
              </ListGroup>
            )}
            <Text variant="caption" color="muted">Time with no data is shown as such; it is never filled in with a guessed position.</Text>
          </>
        ) : (
          <ScreenState kind={history.status === 'loading' ? 'loading' : 'error'} message={history.error} onRetry={history.refresh} />
        )}

        {t.moduleActive && (
          <Panel title="Explain missing data">
            {gapOpen ? (
              <View style={styles.gapForm}>
                <Text variant="labelSm" color="secondary">Reason</Text>
                <View style={styles.chipWrap}>
                  {GAP_REASONS.map(r => (
                    <Chip
                      key={r.value}
                      label={r.label}
                      role="radio"
                      selected={gapReason === r.value}
                      onPress={() => setGapReason(r.value)}
                    />
                  ))}
                </View>
                <TextField label="How many hours, ending now" keyboardType="number-pad" value={gapHours} onChangeText={setGapHours} />
                <TextField label="Note" value={gapNote} onChangeText={setGapNote} hint={gapReason === 'OTHER' ? 'Required for Other' : null} />
                <View style={styles.actions}>
                  <Button
                    label="Send"
                    loading={busy}
                    disabled={!online || !(Number(gapHours) > 0)}
                    onPress={() =>
                      act(async () => {
                        const to = new Date();
                        const from = new Date(to.getTime() - Number(gapHours) * 3_600_000);
                        const r = await reportGap(scope, {fromAt: from.toISOString(), toAt: to.toISOString(), reason: gapReason, ...(gapNote.trim() ? {note: gapNote.trim()} : {})});
                        if (r.result.ok) {setGapOpen(false);}
                        return r;
                      })
                    }
                  />
                  <Button label="Cancel" variant="ghost" onPress={() => setGapOpen(false)} />
                </View>
              </View>
            ) : (
              <Button label="Explain a gap" variant="secondary" disabled={!online} onPress={() => setGapOpen(true)} />
            )}
            <RowPlacementContext.Provider value="inset">
              {(gaps.data ?? []).map(g => (
                <ListRow key={g.id} title={GAP_REASONS.find(r => r.value === g.reason)?.label ?? g.reason} subtitle={`${new Date(g.fromAt).toLocaleString()}${g.reviewNote ? ` · ${g.reviewNote}` : ''}`} meta={g.status.toLowerCase()} />
              ))}
            </RowPlacementContext.Provider>
          </Panel>
        )}
      </ScrollView>

      {policySheetOpen && (
        <Sheet title="Tracking Policy & Privacy" onClose={() => setPolicySheetOpen(false)}>
          <View style={styles.sheetBody}>
            <Panel title="Device & telemetry">
              <RowPlacementContext.Provider value="inset">
                <ListRow title="This phone" subtitle={engineText(engine.status, engine.reason)} meta={engine.buffered ? `${engine.buffered} waiting` : null} />
                <ListRow title="Last reading sent" meta={ago(me.data.lastReading?.recordedAt)} subtitle={me.data.lastReading?.accuracyMeters != null ? `±${Math.round(me.data.lastReading.accuracyMeters)} m` : null} />
                <ListRow title="Readings, last 24 h" meta={String(me.data.readingsLast24h)} />
                <ListRow title="Kept for" meta={`${me.data.settings.retentionDays} days`} />
                <ListRow title="Who can see it" subtitle={me.data.settings.managerVisibility === 'ADMINS_ONLY' ? 'Workspace administrators' : 'Your managers and administrators, within their scope'} />
              </RowPlacementContext.Provider>
            </Panel>

            <Panel title="Schedule & intervals">
              {t.policy ? (
                <>
                  <Text variant="labelMd">{t.policy.name}</Text>
                  <Text variant="bodySm" color="secondary">{SCHEDULE_TEXT[t.policy.scheduleType] ?? t.policy.scheduleType}</Text>
                  {t.policy.description ? <Text variant="bodySm" style={styles.gap}>{t.policy.description}</Text> : null}
                  <Text variant="bodySm" color="secondary">{t.policy.matchedBy === 'MEMBER' ? 'Assigned to you' : t.policy.matchedBy === 'DEPARTMENT' ? 'Through your department' : 'Through your role'}</Text>
                  {groupWindows(t.policy.schedule?.windows ?? []).map(line => (
                    <Text key={line} variant="numericTabular" color="secondary">{line}</Text>
                  ))}
                  <Text variant="caption" color="muted" style={styles.gap}>
                    A reading every {fmtDur(t.policy.movingIntervalSeconds)} while moving, every {fmtDur(t.policy.stationaryIntervalSeconds)} while still. Nothing outside the schedule.
                  </Text>
                </>
              ) : (
                <Text variant="bodySm" color="secondary">No tracking policy applies to you. Your location is not recorded.</Text>
              )}
            </Panel>

            <Panel title={`Disclosure · version ${t.disclosure.version}`}>
              <Text variant="bodySm">{t.disclosure.text}</Text>
              <View style={styles.actions}>
                {t.consent.current ? (
                  <Button label="Withdraw agreement" variant="secondary" loading={busy} disabled={!online} onPress={() => act(() => setConsent(scope, false, t.disclosure.version, 'mobile'))} />
                ) : (
                  <Button label="I agree" loading={busy} disabled={!online || !t.moduleActive || !t.policy} onPress={() => act(() => setConsent(scope, true, t.disclosure.version, 'mobile'))} />
                )}
              </View>
            </Panel>
          </View>
        </Sheet>
      )}

      {toastMessage != null && (
        <Toast message={toastMessage} actionLabel="Dismiss" onAction={() => setToastMessage(null)} />
      )}
    </View>
  );
}

/** One line per day; back-to-back windows covering the day read "all day". */
export function groupWindows(windows: ReadonlyArray<{day: number; start: string; end: string}>): string[] {
  const byDay = new Map<number, string[]>();
  windows.forEach(w => byDay.set(w.day, [...(byDay.get(w.day) ?? []), `${w.start}–${w.end}`]));
  return [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([d, spans]) => `${DAY[d] ?? ''} ${spans.join(' ') === '00:00–12:00 12:00–00:00' ? 'all day' : spans.join(', ')}`);
}

function itemTitle(item: TimelineItem): string {
  if (item.kind === 'STOP') {return `Stop · ${fmtDur(item.durationSeconds)}`;}
  if (item.kind === 'JOURNEY') {return `Journey · ${fmtDist(item.distanceMeters ?? 0)}`;}
  return `No data · ${fmtDur(item.durationSeconds)}`;
}

function engineText(status: string, reason: string | null): string {
  switch (status) {
    case 'recording':
      return 'Recording';
    case 'idle':
      return reason ? REASON_TEXT[reason] ?? reason : 'Waiting';
    case 'blocked':
      return reason ? REASON_TEXT[reason] ?? reason : 'Cannot record';
    case 'background':
      return 'Stopped while the app was in the background';
    default:
      return 'Not running';
  }
}

const styles = StyleSheet.create({
  screenWrap: {flex: 1},
  content: {padding: spacing.base, paddingBottom: spacing['2xl'], gap: spacing.base, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  gap: {marginTop: spacing.sm},
  actions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md},
  flex: {flex: 1},
  gapForm: {gap: spacing.xs},
  chipWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.base},
  heading: {flexDirection: 'row', alignItems: 'baseline', marginTop: spacing.sm},
  segmented: {marginHorizontal: 0, marginVertical: 0},
  bleed: {marginHorizontal: -spacing.base},
});
