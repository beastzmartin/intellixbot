/**
 * On-site location verification (repo unit 11).
 *
 * - Location is requested only after the person taps Verify, below a plain
 *   explanation; one reading is sent to the server, which decides (distance,
 *   accuracy, reading age). Coordinates are never stored or shown.
 * - When permission is denied, the build has no location module (DEC-136), or
 *   the reading is too inaccurate, the attempt is still recorded and the
 *   person can request an exception with a reason.
 * - Reviewers (task.approve) see every verification and decide a pending
 *   exception. A pending exception is shown as pending, never as verified.
 * Online only.
 */

import React, {useCallback, useState} from 'react';
import {Alert, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {getLocationAdapter, verifyBodyFor} from '../../../infrastructure/location/locationAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchLocationVerifications, requestLocationException, reviewLocationException, verifyLocation} from '../api/unit11';
import type {LocationVerification} from '../api/unit11Schemas';
import {locationStatusLabel} from '../collab/completionRules';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  /** Site name / radius from the readiness blocker metadata, when the server gave them. */
  site: {name: string | null; radiusMeters: number | null} | null;
  onChanged: () => void;
}

export function LocationPanel({scope, taskId, site, onChanged}: Props): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canVerify = useCapability('tasks.location', scope) === 'allowed';
  const canReview = useCapability('tasks.approve', scope) === 'allowed';
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<LocationVerification | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const adapterAvailable = getLocationAdapter().isAvailable();

  const list = useScopedQuery<LocationVerification[]>({
    scope,
    key: ['task-locations', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchLocationVerifications(scope, taskId, signal), [scope, taskId]),
  });

  const after = useCallback(() => {
    invalidateScoped(['task-locations', taskId], scope);
    invalidateScoped(['task-detail', taskId], scope);
    list.refresh();
    onChanged();
  }, [scope, taskId, list, onChanged]);

  const verify = async (): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy('verify');
    setError(null);
    try {
      const capture = await getLocationAdapter().captureOnce(20_000);
      const {result, stillCurrent} = await verifyLocation(scope, taskId, verifyBodyFor(capture));
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setLast(result.data);
      } else {
        setError(result.problem.detail ?? 'The location could not be checked.');
      }
      after();
    } finally {
      setBusy(null);
    }
  };

  const askException = async (): Promise<void> => {
    if (reason.trim() === '' || busy != null) {
      setError('Explain why the location cannot be verified.');
      return;
    }
    setBusy('exception');
    setError(null);
    try {
      const {result, stillCurrent} = await requestLocationException(scope, taskId, reason.trim());
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setReason('');
        setLast(result.data);
      } else {
        setError(result.problem.detail ?? 'The exception request was not saved.');
      }
      after();
    } finally {
      setBusy(null);
    }
  };

  const decide = (decision: 'APPROVE' | 'REJECT'): void => {
    void (async () => {
      setBusy(decision);
      try {
        const {result, stillCurrent} = await reviewLocationException(scope, taskId, {decision, ...(note.trim() !== '' ? {note: note.trim()} : {})});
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

  const rows = list.data ?? [];
  const latest = last ?? rows[0] ?? null;
  const pendingException = rows.some(r => r.status === 'EXCEPTION_REQUESTED');
  const canAskException = latest == null || ['PERMISSION_DENIED', 'FAILED', 'LOW_ACCURACY', 'OUTSIDE_RADIUS', 'EXCEPTION_REJECTED'].includes(latest.status);

  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <Text variant="labelSm">On-site check</Text>
      <Text variant="bodySm" color="secondary">
        {site?.name != null ? `This task must be done at ${site.name}` : 'This task must be done on site'}
        {site?.radiusMeters != null ? ` (within ${site.radiusMeters} m).` : '.'} When you tap Verify, the app asks for your location once
        and sends that single reading to your workspace to check it. It is not tracked or stored on the phone.
      </Text>
      {latest != null && (
        <View style={styles.row} accessibilityLiveRegion="polite">
          <StatusTag label={locationStatusLabel(latest.status).label} semantic={locationStatusLabel(latest.status).tone} />
          <Text variant="bodySm" color="muted" style={styles.flex}>
            {latest.accuracyMeters != null ? `accuracy ±${Math.round(latest.accuracyMeters)} m` : ''}
            {latest.distanceMeters != null ? ` · ${Math.round(latest.distanceMeters)} m from site` : ''}
          </Text>
        </View>
      )}
      {latest?.message != null && latest.message !== '' && <Text variant="bodySm">{latest.message}</Text>}

      {canVerify && (
        <>
          <Button label="Verify my location" loading={busy === 'verify'} disabled={!online || busy != null || pendingException} onPress={() => void verify()} />
          {!adapterAvailable && (
            <Text variant="bodySm" color="muted">
              This build cannot read the device location yet. Verify records that, and you can then ask for an exception.
            </Text>
          )}
          {canAskException && !pendingException && (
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
              <Button label="Request an exception" variant="secondary" size="sm" loading={busy === 'exception'} disabled={!online || busy != null} onPress={() => void askException()} />
            </View>
          )}
        </>
      )}
      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}

      {canReview && pendingException && (
        <View style={styles.exception}>
          <Text variant="labelSm">Decide the exception</Text>
          {rows
            .filter(r => r.status === 'EXCEPTION_REQUESTED')
            .slice(0, 1)
            .map(r => (
              <Text key={r.id} variant="bodySm">
                Reason: {r.exceptionReason ?? '—'}
              </Text>
            ))}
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
            <Button label="Approve exception" size="sm" loading={busy === 'APPROVE'} disabled={!online || busy != null} onPress={() => decide('APPROVE')} />
            <Button label="Reject" size="sm" variant="destructive" loading={busy === 'REJECT'} disabled={!online || busy != null} onPress={() => decide('REJECT')} />
          </View>
        </View>
      )}

      {rows.length > 0 && (
        <View style={styles.history}>
          <Text variant="labelSm" color="secondary">
            History
          </Text>
          {rows.slice(0, 10).map(r => (
            <Text key={r.id} variant="bodySm" color="muted">
              {new Date(r.createdAt).toLocaleString()} · {locationStatusLabel(r.status).label}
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
  flex: {flex: 1},
  exception: {gap: spacing.xs, marginTop: spacing.xs},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  history: {gap: 2, marginTop: spacing.xs},
});
