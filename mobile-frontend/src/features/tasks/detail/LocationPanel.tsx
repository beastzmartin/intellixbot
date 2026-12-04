/**
 * Location-aware task execution (repo unit 11, extended).
 *
 * - Shows the task's site, directions, and the steps the rules need: check in,
 *   checkpoints, check out. Each step takes one reading only when the person
 *   taps it, below a plain explanation. The server decides every outcome
 *   (distance, accuracy circle, reading age, mock flag) and records every
 *   attempt, so a failed reading can be retried or turned into an exception.
 * - States shown: getting location, permission denied (with Open settings),
 *   location services off, no location module in this build, browser reading
 *   refused because the task needs the phone, and the server's verdict.
 * - Offline: only when the task accepts late readings, one reading is saved on
 *   the phone and sent when back online. It is labelled "not verified"; the
 *   server records it as pending review. Otherwise steps need a connection.
 * - Reviewers (server says canReview) decide pending exceptions; they cannot
 *   decide their own. Other people's accuracy and distance are hidden by the
 *   server.
 */

import React, {useCallback, useState} from 'react';
import {Alert, Linking, Platform, StyleSheet, TextInput, View} from 'react-native';

import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {getLocationAdapter, newClientEventId, verifyBodyFor, type LocationCapture} from '../../../infrastructure/location/locationAdapter';
import {outboxQueue} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  fetchLocationState,
  fetchLocationVerifications,
  requestStepException,
  reviewLocationException,
  submitLocationReading,
  type LocationPhase,
} from '../api/unit11';
import type {LocationState, LocationVerification} from '../api/unit11Schemas';
import {locationStatusLabel} from '../collab/completionRules';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  /** Older callers pass the blocker's site; the panel now reads it from the server. */
  site?: {name: string | null; radiusMeters: number | null} | null;
  onChanged: () => void;
}

const FAILED = ['PERMISSION_DENIED', 'FAILED', 'LOW_ACCURACY', 'OUTSIDE_RADIUS', 'UNCERTAIN', 'STALE', 'CLOCK_INVALID', 'RISK_FLAGGED', 'EXCEPTION_REJECTED'];
const PHASE_LABEL: Record<LocationPhase, string> = {CHECK_IN: 'check-in', CHECK_OUT: 'check-out', CHECKPOINT: 'checkpoint'};

/** Opens the platform maps app with directions; no API key. */
export function directionsUrl(lat: number, lon: number, os: string = Platform.OS): string {
  const ll = `${lat},${lon}`;
  if (os === 'ios') {return `maps://?daddr=${ll}`;}
  if (os === 'android') {return `geo:${ll}?q=${ll}`;}
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ll)}`;
}

/** What to tell the person about a capture that produced no reading. */
export function captureProblem(c: LocationCapture): {text: string; settings: boolean} | null {
  switch (c.kind) {
    case 'reading':
      return null;
    case 'denied':
      return {text: 'Location permission is off for this app. Allow it in Settings, then try again.', settings: true};
    case 'services_off':
      return {text: 'Location services are turned off on this device. Turn them on, then try again.', settings: true};
    case 'unavailable':
    case 'failed':
      return {text: c.reason, settings: false};
  }
}

export function LocationPanel({scope, taskId, onChanged}: Props): React.JSX.Element | null {
  const tokens = useTheme();
  const online = useIsOnline();
  const adapter = getLocationAdapter();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{tone: 'ok' | 'warn' | 'error'; text: string; settings?: boolean | undefined; retry?: {phase: LocationPhase; checkpointId?: string | undefined} | undefined} | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');

  const stateQ = useScopedQuery<LocationState>({
    scope,
    key: ['task-location', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchLocationState(scope, taskId, signal), [scope, taskId]),
  });
  const historyQ = useScopedQuery<LocationVerification[]>({
    scope,
    key: ['task-locations', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchLocationVerifications(scope, taskId, signal), [scope, taskId]),
  });

  const after = useCallback(() => {
    invalidateScoped(['task-location', taskId], scope);
    invalidateScoped(['task-locations', taskId], scope);
    invalidateScoped(['task-detail', taskId], scope);
    stateQ.refresh();
    historyQ.refresh();
    onChanged();
  }, [scope, taskId, stateQ, historyQ, onChanged]);

  const state = stateQ.data;
  if (state == null || state.policy.mode === 'NONE') {
    return null;
  }
  const {policy, progress, me} = state;
  const site = policy.site;
  const enforced = policy.mode !== 'INFORMATIONAL';
  const needsStart = policy.mode === 'START' || policy.mode === 'START_AND_COMPLETION';
  const needsEnd = policy.mode === 'COMPLETION' || policy.mode === 'START_AND_COMPLETION';
  const browserOnly = adapter.source() === 'BROWSER';
  const blockedByDevice = policy.requireMobileDevice && browserOnly;
  const offlineQueueing = !online && policy.allowOfflinePending && adapter.isAvailable() && !blockedByDevice;
  const canAct = me.canVerify && !blockedByDevice && (online || offlineQueueing);
  const rows = historyQ.data ?? [];
  const pending = rows.filter(r => r.status === 'EXCEPTION_REQUESTED' || r.status === 'PENDING_REVIEW');
  const mine = rows.find(r => r.userId === me.userId) ?? null;
  const mineFailed = mine != null && FAILED.includes(mine.status) ? mine : null;

  const run = async (phase: LocationPhase, checkpointId?: string): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(checkpointId != null ? `CP:${checkpointId}` : phase);
    setNotice({tone: 'warn', text: 'Getting your location…'});
    try {
      const capture = await adapter.captureOnce(20_000);
      const problem = captureProblem(capture);
      if (!online) {
        if (capture.kind !== 'reading') {
          setNotice({tone: 'error', text: problem?.text ?? 'No location.', settings: problem?.settings, retry: {phase, checkpointId}});
          return;
        }
        const body = verifyBodyFor(capture);
        await outboxQueue.enqueueLocationReading(scope, {
          taskId,
          phase,
          checkpointId,
          clientEventId: newClientEventId(),
          latitude: capture.latitude,
          longitude: capture.longitude,
          accuracyMeters: capture.accuracyMeters,
          capturedAt: capture.capturedAt,
          deviceSource: body.deviceSource,
          isMocked: capture.isMocked,
        });
        setNotice({tone: 'warn', text: 'Saved on this phone. Not verified: it will be sent for review when you are back online.'});
        return;
      }
      const {result, stillCurrent} = await submitLocationReading(scope, taskId, phase, {...verifyBodyFor(capture), clientEventId: newClientEventId()}, checkpointId);
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        const ok = result.data.status === 'VERIFIED';
        setNotice({
          tone: ok ? 'ok' : 'warn',
          text: problem?.text ?? result.data.message ?? locationStatusLabel(result.data.status).label,
          settings: problem?.settings,
          // Outside the area, poor accuracy or no reading: let the person try again where they stand
          retry: ok ? undefined : {phase, checkpointId},
        });
      } else {
        setNotice({tone: 'error', text: result.problem.detail ?? 'The location could not be checked.', retry: {phase, checkpointId}});
      }
      after();
    } finally {
      setBusy(null);
    }
  };

  const askException = async (phase: LocationPhase, checkpointId?: string): Promise<void> => {
    if (reason.trim() === '' || busy != null) {
      setNotice({tone: 'error', text: 'Explain why the location cannot be verified.'});
      return;
    }
    setBusy('exception');
    try {
      const {result, stillCurrent} = await requestStepException(scope, taskId, {reason: reason.trim(), phase, ...(checkpointId != null ? {checkpointId} : {})});
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setReason('');
        setNotice({tone: 'ok', text: 'Exception requested. A reviewer will decide.'});
      } else {
        setNotice({tone: 'error', text: result.problem.detail ?? 'The exception request was not saved.'});
      }
      after();
    } finally {
      setBusy(null);
    }
  };

  const decide = (decision: 'APPROVE' | 'REJECT', verificationId: string): void => {
    void (async () => {
      setBusy(decision);
      try {
        const {result, stillCurrent} = await reviewLocationException(scope, taskId, {decision, verificationId, ...(note.trim() !== '' ? {note: note.trim()} : {})});
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          Alert.alert('Decision not saved', result.problem.detail ?? 'Someone may have decided already.');
        } else {
          setNote('');
        }
        after();
      } finally {
        setBusy(null);
      }
    })();
  };

  const openDirections = (): void => {
    if (site == null) {return;}
    void Linking.openURL(directionsUrl(site.latitude, site.longitude)).catch(() => Alert.alert('No maps app', 'Could not open directions on this device.'));
  };

  const stepRow = (key: string, done: boolean, label: string, action: React.ReactNode) => (
    <View key={key} style={styles.step}>
      <StatusTag label={done ? 'Done' : 'To do'} semantic={done ? 'success' : 'neutral'} />
      <Text variant="bodySm" style={styles.flex}>
        {label}
      </Text>
      {action}
    </View>
  );

  const stepDisabled = busy != null || me.pendingException;

  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <Text variant="labelSm">{site?.name ?? 'Task location'}</Text>
      {site?.address != null && site.address !== '' && (
        <Text variant="bodySm" color="secondary">
          {site.address}
        </Text>
      )}
      {site != null && enforced && (
        <Text variant="bodySm" color="muted">
          Within {Math.round(site.radiusMeters)} m of the site
        </Text>
      )}
      {policy.instructions != null && policy.instructions !== '' && <Text variant="bodySm">{policy.instructions}</Text>}
      {site != null && <Button label="Directions" variant="secondary" size="sm" onPress={openDirections} accessibilityHint="Opens your maps app" />}

      {enforced && (
        <>
          <Text variant="bodySm" color="secondary">
            Each step asks for your location once, when you tap it, and sends that single reading to your workspace to check. Nothing is tracked in the background.
            {browserOnly ? ' This preview uses the browser location, which is marked as such and can be less accurate than phone GPS.' : ''}
          </Text>
          <View style={styles.steps}>
            {needsStart &&
              stepRow(
                'in',
                me.checkedIn,
                me.checkedIn ? 'Checked in' : 'Check in on site to start',
                !me.checkedIn && canAct ? <Button label="Check in" size="sm" loading={busy === 'CHECK_IN'} disabled={stepDisabled} onPress={() => void run('CHECK_IN')} /> : null,
              )}
            {policy.checkpoints.map(c => {
              const cid = c.id ?? '';
              const done = progress.checkpointsDone.includes(cid);
              return stepRow(
                `cp-${cid}`,
                done,
                `${c.name ?? 'Checkpoint'}${c.required === false ? ' (optional)' : ''}`,
                !done && canAct && (!needsStart || me.checkedIn) ? (
                  <Button label="Verify" size="sm" variant="secondary" loading={busy === `CP:${cid}`} disabled={busy != null} onPress={() => void run('CHECKPOINT', cid)} />
                ) : null,
              );
            })}
            {needsEnd &&
              stepRow(
                'out',
                progress.checkedOut,
                progress.checkedOut ? 'Checked out' : 'Check out on site to complete',
                !progress.checkedOut && canAct && (!needsStart || me.checkedIn) ? (
                  <Button label="Check out" size="sm" loading={busy === 'CHECK_OUT'} disabled={stepDisabled} onPress={() => void run('CHECK_OUT')} />
                ) : null,
              )}
          </View>
          {!me.canVerify && (
            <Text variant="bodySm" color="muted">
              Only people assigned to this task record its location.
            </Text>
          )}
          {me.canVerify && blockedByDevice && (
            <Text variant="bodySm" color="danger">
              This task must be verified with the phone app's GPS. Browser locations are not accepted.
            </Text>
          )}
          {me.canVerify && !online && !offlineQueueing && !blockedByDevice && (
            <Text variant="bodySm" color="muted">
              You are offline. Location can only be verified with a connection.
            </Text>
          )}
          {me.canVerify && !adapter.isAvailable() && (
            <Text variant="bodySm" color="muted">
              This build cannot read the device location yet. A step still records the attempt, and you can then ask for an exception.
            </Text>
          )}
        </>
      )}

      {notice != null && (
        <View style={styles.row} accessibilityLiveRegion="polite">
          <Text variant="bodySm" color={notice.tone === 'error' ? 'danger' : notice.tone === 'ok' ? 'success' : 'secondary'} style={styles.flex}>
            {notice.text}
          </Text>
          {notice.retry != null && canAct && busy == null && (
            <Button
              label="Try again"
              size="sm"
              variant="secondary"
              onPress={() => {
                const r = notice.retry;
                if (r != null) {void run(r.phase, r.checkpointId);}
              }}
            />
          )}
          {notice.settings === true && (
            <Button
              label="Open settings"
              size="sm"
              variant="secondary"
              onPress={() => {
                void adapter.openSettings().then(opened => {
                  if (!opened) {setNotice({tone: 'error', text: 'Open your browser or device settings and allow location for this app.'});}
                });
              }}
            />
          )}
        </View>
      )}

      {enforced && me.canVerify && online && !me.pendingException && mineFailed != null && (
        <View style={styles.exception}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="Why can the location not be verified?"
            placeholderTextColor={tokens.textDisabled}
            maxLength={1500}
            multiline
            accessibilityLabel="Reason for a location exception"
            style={[styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
          />
          <Button
            label={`Request an exception for the ${PHASE_LABEL[mineFailed.phase ?? 'CHECK_OUT']}`}
            variant="secondary"
            size="sm"
            loading={busy === 'exception'}
            disabled={busy != null}
            onPress={() => void askException(mineFailed.phase ?? 'CHECK_OUT', mineFailed.checkpointId ?? undefined)}
          />
        </View>
      )}

      {me.canReview && pending.length > 0 && (
        <View style={styles.exception}>
          <Text variant="labelSm">Waiting for a decision</Text>
          {pending.map(r => (
            <View key={r.id} style={styles.exception}>
              <Text variant="bodySm">
                {r.user?.displayName ?? 'Assignee'} · {PHASE_LABEL[r.phase ?? 'CHECK_OUT']} · {locationStatusLabel(r.status).label}
                {r.exceptionReason != null ? ` — ${r.exceptionReason}` : ''}
              </Text>
              {r.userId === me.userId ? (
                <Text variant="bodySm" color="muted">
                  Someone else must decide your own request.
                </Text>
              ) : (
                <>
                  <TextInput
                    value={note}
                    onChangeText={setNote}
                    placeholder="Note (optional)"
                    placeholderTextColor={tokens.textDisabled}
                    maxLength={1500}
                    accessibilityLabel="Decision note"
                    style={[styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
                  />
                  <View style={styles.row}>
                    <Button label="Approve" size="sm" loading={busy === 'APPROVE'} disabled={!online || busy != null} onPress={() => decide('APPROVE', r.id)} />
                    <Button label="Reject" size="sm" variant="destructive" loading={busy === 'REJECT'} disabled={!online || busy != null} onPress={() => decide('REJECT', r.id)} />
                  </View>
                </>
              )}
            </View>
          ))}
        </View>
      )}

      {rows.length > 0 && (
        <View style={styles.history}>
          <Text variant="labelSm" color="secondary">
            History
          </Text>
          {rows.slice(0, 10).map(r => (
            <Text key={r.id} variant="bodySm" color="muted">
              {new Date(r.createdAt).toLocaleString()} · {PHASE_LABEL[r.phase ?? 'CHECK_OUT']} · {locationStatusLabel(r.status).label}
              {r.deviceSource === 'BROWSER' ? ' · browser' : ''}
              {r.distanceMeters != null ? ` · ${Math.round(r.distanceMeters)} m away` : ''}
              {r.accuracyMeters != null ? ` · ±${Math.round(r.accuracyMeters)} m` : ''}
              {r.exceptionReviewNote != null ? ` · ${r.exceptionReviewNote}` : ''}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {padding: spacing.base, borderRadius: radius.md, borderWidth: 0.5, gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap'},
  steps: {gap: spacing.xs, marginTop: spacing.xs},
  step: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44},
  flex: {flex: 1},
  exception: {gap: spacing.xs, marginTop: spacing.xs},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  history: {gap: 2, marginTop: spacing.xs},
});
