/**
 * Repo unit 13 — notification settings: category × channel matrix (the
 * person's overrides; unset cells follow the defaults), quiet hours with an
 * IANA time zone, channel consents, announcement preferences, push status
 * and this account's registered devices. All writes are online only.
 *
 * Push: before the OS prompt the screen explains what push is for (priming);
 * the prompt appears only when the person taps "Turn on". Without the native
 * module the screen says "Push not available in this build".
 */

import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Alert, Linking, ScrollView, StyleSheet, Switch, View} from 'react-native';

import {Field, ToggleRow} from '../../../components/forms';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {deviceTimezone} from '../../onboarding/wizard';
import {useScope} from '../../workspaces';
import {
  loadAnnouncementPrefs,
  loadConsents,
  loadDevices,
  loadPreferences,
  loadQuietHours,
  saveQuietHours,
  setAnnouncementPref,
  setConsent,
  setPreference,
  unregisterDevice,
} from '../api';
import {CHANNEL_LABELS, categoryLabel, NOTIFICATION_CATEGORIES, PREFERENCE_CHANNELS, preferenceMatrix, validateQuietHours, type PreferenceChannel} from '../logic';
import {pushRegistration} from '../pushRegistration';
import type {AnnouncementPrefs, Consent, Device, Preferences} from '../schemas';

export function NotificationSettingsScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const push = useSyncExternalStore(l => pushRegistration.subscribe(l), pushRegistration.getState);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [consents, setConsents] = useState<ReadonlyArray<Consent>>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [ann, setAnn] = useState<AnnouncementPrefs>([]);
  const [quiet, setQuiet] = useState({enabled: false, startTime: '22:00', endTime: '07:00', timezone: deviceTimezone()});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [thisWorkspace, setThisWorkspace] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const load = useCallback(async () => {
    const [p, q, c, d, a] = await Promise.all([loadPreferences(), loadQuietHours(), loadConsents(), loadDevices(), loadAnnouncementPrefs()]);
    if (!mounted.current) {
      return;
    }
    if (!p.ok) {
      setError(p.isNetworkError ? 'You are offline. Settings need a connection.' : p.problem.detail ?? 'Settings could not be loaded.');
      return;
    }
    setError(null);
    setPrefs(p.data);
    if (q.ok) {
      setQuiet({enabled: q.data.enabled, startTime: q.data.startTime, endTime: q.data.endTime, timezone: q.data.timezone || deviceTimezone()});
    }
    if (c.ok) {
      setConsents(c.data);
    }
    if (d.ok) {
      setDevices(d.data);
    }
    if (a.ok) {
      setAnn(a.data);
    }
  }, []);

  useEffect(() => {
    void load();
    void pushRegistration.reconcile();
  }, [load]);

  const matrix = useMemo(() => (prefs != null ? preferenceMatrix(prefs.rawPreferences, thisWorkspace ? scope.workspaceId : null) : null), [prefs, thisWorkspace, scope.workspaceId]);

  if (prefs == null || matrix == null) {
    return error != null ? <ScreenState kind="error" message={error} onRetry={() => void load()} /> : <ScreenState kind="loading" />;
  }

  const toggle = async (category: string, channel: PreferenceChannel, enabled: boolean): Promise<void> => {
    setBusy(`${category}:${channel}`);
    const r = await setPreference({category, channel, enabled, workspaceId: thisWorkspace ? scope.workspaceId : null});
    if (!mounted.current) {
      return;
    }
    setBusy(null);
    if (r.ok) {
      setPrefs(r.data);
    } else {
      Alert.alert('Not saved', r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
    }
  };

  const saveQuiet = async (): Promise<void> => {
    const problem = validateQuietHours(quiet);
    if (problem != null) {
      Alert.alert('Check quiet hours', problem);
      return;
    }
    setBusy('quiet');
    const r = await saveQuietHours(quiet);
    if (!mounted.current) {
      return;
    }
    setBusy(null);
    Alert.alert(r.ok ? 'Saved' : 'Not saved', r.ok ? 'Quiet hours updated.' : r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
  };

  const consentOn = (channel: string): boolean | null => {
    const row = consents.find(c => c.channel === channel && (c.workspaceId ?? null) == null);
    return row == null ? null : row.status === 'OPTED_IN';
  };

  const pushText = (): string => {
    switch (push.kind) {
      case 'unavailable':
        return 'Push not available in this build. The inbox and live updates still work while the app is open.';
      case 'server-off':
        return 'Mobile push is turned off on this server.';
      case 'needs-permission':
        return 'Get a notification on this device when something needs you, even when the app is closed. You choose which types above.';
      case 'denied':
        return push.blocked ? 'Notifications are blocked for this app. Turn them on in the device settings.' : 'You chose not to allow notifications on this device.';
      case 'registered':
        return 'This device receives push notifications.';
      case 'error':
        return push.message;
    }
  };

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.body} contentInsetAdjustmentBehavior="automatic">
      <SectionHeader title="Push on this device" />
      <Text variant="bodySm" color={push.kind === 'error' ? 'danger' : 'secondary'} style={styles.pad}>
        {pushText()}
      </Text>
      <View style={styles.padRow}>
        {push.kind === 'needs-permission' && <Button label="Turn on" size="sm" onPress={() => void pushRegistration.requestPermission()} />}
        {push.kind === 'denied' && push.blocked && <Button label="Open device settings" size="sm" variant="secondary" onPress={() => void Linking.openSettings()} />}
      </View>

      <SectionHeader title="What you’re notified about" />
      <ToggleRow label={`Only for ${scope.workspaceName}`} detail="Off: your choices apply to every workspace." value={thisWorkspace} onChange={setThisWorkspace} />
      <View style={[styles.matrixHead, {borderBottomColor: tokens.hairline}]}>
        <Text variant="labelSm" style={styles.catCol}>
          Type
        </Text>
        {PREFERENCE_CHANNELS.map(ch => (
          <Text key={ch} variant="labelSm" style={styles.chCol}>
            {CHANNEL_LABELS[ch]}
          </Text>
        ))}
      </View>
      {NOTIFICATION_CATEGORIES.map(cat => (
        <View key={cat} style={[styles.matrixRow, {borderBottomColor: tokens.hairline}]}>
          <Text variant="bodySm" style={styles.catCol}>
            {categoryLabel(cat)}
          </Text>
          {PREFERENCE_CHANNELS.map(ch => {
            const cell = matrix[cat]?.[ch];
            return (
              <View key={ch} style={styles.chCol}>
                <Switch
                  value={cell?.enabled === true}
                  disabled={cell?.locked === true || busy != null}
                  onValueChange={v => void toggle(cat, ch, v)}
                  accessibilityLabel={`${categoryLabel(cat)} by ${CHANNEL_LABELS[ch]}${cell?.locked === true ? ', always on' : cell?.overridden === true ? '' : ', default'}`}
                />
              </View>
            );
          })}
        </View>
      ))}
      <Text variant="caption" color="muted" style={styles.pad}>
        Unchanged switches follow the defaults. Security messages always appear in the app.
      </Text>

      <SectionHeader title="Quiet hours" />
      <View style={styles.padStack}>
        <ToggleRow label="Pause notifications at night" value={quiet.enabled} onChange={v => setQuiet(q => ({...q, enabled: v}))} />
        {quiet.enabled && (
          <>
            <Field label="From (24-hour)" value={quiet.startTime} onChangeText={t => setQuiet(q => ({...q, startTime: t}))} keyboardType="numbers-and-punctuation" />
            <Field label="Until (24-hour)" value={quiet.endTime} onChangeText={t => setQuiet(q => ({...q, endTime: t}))} keyboardType="numbers-and-punctuation" />
            <Field label="Time zone" value={quiet.timezone} onChangeText={t => setQuiet(q => ({...q, timezone: t.trim()}))} autoCapitalize="none" hint={`This device is in ${deviceTimezone()}.`} />
          </>
        )}
        <Button label="Save quiet hours" size="sm" loading={busy === 'quiet'} onPress={() => void saveQuiet()} />
      </View>

      <SectionHeader title="Messages outside the app" />
      {(['WHATSAPP', 'EMAIL', 'MOBILE_PUSH'] as const).map(ch => (
        <ListRow
          key={ch}
          title={ch === 'MOBILE_PUSH' ? 'Push' : ch === 'EMAIL' ? 'Email' : 'WhatsApp'}
          subtitle={consentOn(ch) == null ? 'Not chosen yet' : null}
          trailing={
            <Switch
              value={consentOn(ch) === true}
              disabled={busy != null}
              accessibilityLabel={`Allow ${ch.toLowerCase().replace('_', ' ')} messages`}
              onValueChange={async v => {
                setBusy(ch);
                const r = await setConsent(ch, v);
                if (!mounted.current) {
                  return;
                }
                setBusy(null);
                if (r.ok) {
                  const c = await loadConsents();
                  if (c.ok && mounted.current) {
                    setConsents(c.data);
                  }
                } else {
                  Alert.alert('Not saved', r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
                }
              }}
            />
          }
        />
      ))}

      <SectionHeader title="Product announcements" />
      {(['EMAIL', 'WHATSAPP'] as const).map(ch => (
        <ListRow
          key={ch}
          title={ch === 'EMAIL' ? 'By email' : 'On WhatsApp'}
          trailing={
            <Switch
              value={ann.find(a => a.category === 'ANNOUNCEMENT' && a.channel === ch)?.enabled === true}
              disabled={busy != null}
              accessibilityLabel={`Announcements ${ch === 'EMAIL' ? 'by email' : 'on WhatsApp'}`}
              onValueChange={async v => {
                const r = await setAnnouncementPref('ANNOUNCEMENT', ch, v);
                if (r.ok && mounted.current) {
                  setAnn(r.data);
                }
              }}
            />
          }
        />
      ))}

      <SectionHeader title="Devices that receive push" meta={String(devices.length)} />
      {devices.length === 0 ? (
        <Text variant="bodySm" color="muted" style={styles.pad}>
          No devices registered.
        </Text>
      ) : (
        devices.map(d => (
          <ListRow
            key={d.id}
            title={d.deviceName ?? d.platform}
            subtitle={[d.platform, d.status.toLowerCase(), d.lastSeenAt != null ? `seen ${new Date(d.lastSeenAt).toLocaleDateString()}` : null].filter(Boolean).join(' · ')}
            meta={push.kind === 'registered' && push.deviceId === d.id ? 'This device' : null}
            trailing={
              <Button
                label="Remove"
                size="sm"
                variant="ghost"
                accessibilityLabel={`Remove ${d.deviceName ?? d.platform}`}
                onPress={async () => {
                  const r = await unregisterDevice(d.id);
                  if (r.ok && mounted.current) {
                    setDevices(prev => prev.filter(x => x.id !== d.id));
                  }
                }}
              />
            }
          />
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: {paddingBottom: spacing['3xl']},
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  padRow: {flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.base},
  padStack: {paddingHorizontal: spacing.base, gap: spacing.sm},
  matrixHead: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, paddingVertical: spacing.xs, borderBottomWidth: 0.5},
  matrixRow: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, minHeight: 48, borderBottomWidth: 0.5},
  catCol: {flex: 1.4},
  chCol: {flex: 1, alignItems: 'center', textAlign: 'center'},
});
