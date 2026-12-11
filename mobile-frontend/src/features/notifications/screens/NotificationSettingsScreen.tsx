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
import {Linking, ScrollView, StyleSheet, Switch, View} from 'react-native';

import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {SearchableSelectSheet, TimePickerSheet} from '../../../design/components/DateTimePickerSheet';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, sizes, spacing, useTheme} from '../../../design/theme';
import {TIME_ZONES} from '../../account/timezones';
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

const QUIET_PRESETS = ['06:00', '07:00', '08:00', '21:00', '22:00', '23:00'] as const;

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
  const [quietError, setQuietError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [thisWorkspace, setThisWorkspace] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [timePickerTarget, setTimePickerTarget] = useState<'start' | 'end' | null>(null);
  const [tzPickerOpen, setTzPickerOpen] = useState(false);
  const [deviceToRemove, setDeviceToRemove] = useState<Device | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const timezoneOptions = useMemo(() => TIME_ZONES.map(z => ({value: z, label: z})), []);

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
    return error != null ? (
      <ScreenState kind="error" message={error} onRetry={() => void load()} />
    ) : (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        <SkeletonList rows={6} leading="none" label="Loading notification settings" />
      </View>
    );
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
      setToastMessage(r.isNetworkError ? 'Connection required.' : r.problem.detail ?? 'Could not save preference.');
    }
  };

  const saveQuiet = async (): Promise<void> => {
    const problem = validateQuietHours(quiet);
    if (problem != null) {
      setQuietError(problem);
      return;
    }
    setQuietError(null);
    setBusy('quiet');
    const r = await saveQuietHours(quiet);
    if (!mounted.current) {
      return;
    }
    setBusy(null);
    if (r.ok) {
      setToastMessage('Quiet hours updated.');
    } else {
      setQuietError(r.isNetworkError ? 'This needs a connection.' : r.problem.detail ?? 'Try again.');
    }
  };

  const consentOn = (channel: string): boolean | null => {
    const row = consents.find(c => c.channel === channel && (c.workspaceId ?? null) == null);
    return row == null ? null : row.status === 'OPTED_IN';
  };

  const pushText = (): string => {
    switch (push.kind) {
      case 'unavailable':
        return 'Push notifications aren’t enabled on this build. Live inbox updates still work while the app is open.';
      case 'server-off':
        return 'Mobile push is turned off on this server.';
      case 'needs-permission':
        return 'Get a notification on this device when something needs you, even when the app is closed. Choose categories below.';
      case 'denied':
        return push.blocked ? 'Notifications are blocked for this app. Turn them on in the device settings.' : 'You chose not to allow notifications on this device.';
      case 'registered':
        return 'This device receives push notifications.';
      case 'error':
        return push.message;
    }
  };

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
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
        <ListRow
          title={`Only for ${scope.workspaceName}`}
          subtitle="Off: your choices apply to every workspace."
          trailing={
            <Switch
              value={thisWorkspace}
              onValueChange={setThisWorkspace}
              accessibilityLabel={`Only for ${scope.workspaceName}`}
            />
          }
        />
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

        <View style={styles.moreWrap}>
          <MoreOptionsToggle
            label="More options"
            summary={`Quiet hours, external consents & ${devices.length} registered device${devices.length === 1 ? '' : 's'}`}
            expanded={moreOpen}
            onToggle={() => setMoreOpen(v => !v)}
          >
            <View style={styles.moreBody}>
              <SectionHeader title="Quiet hours" />
              <View style={styles.padStack}>
                <ListRow
                  title="Pause notifications at night"
                  trailing={
                    <Switch
                      value={quiet.enabled}
                      onValueChange={v => setQuiet(q => ({...q, enabled: v}))}
                      accessibilityLabel="Pause notifications at night"
                    />
                  }
                />
                {quiet.enabled && (
                  <>
                    <ListRow
                      title="Quiet from"
                      meta={quiet.startTime}
                      showChevron
                      accessibilityLabel={`Quiet hours start time, currently ${quiet.startTime}`}
                      onPress={() => setTimePickerTarget('start')}
                    />
                    <ListRow
                      title="Quiet until"
                      meta={quiet.endTime}
                      showChevron
                      accessibilityLabel={`Quiet hours end time, currently ${quiet.endTime}`}
                      onPress={() => setTimePickerTarget('end')}
                    />
                    <ListRow
                      title="Time zone"
                      subtitle={`Device zone: ${deviceTimezone()}`}
                      meta={quiet.timezone}
                      showChevron
                      accessibilityLabel={`Quiet hours time zone, currently ${quiet.timezone}`}
                      onPress={() => setTzPickerOpen(true)}
                    />
                  </>
                )}
                {quietError != null && (
                  <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                    {quietError}
                  </Text>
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
                            setToastMessage('Channel consent updated.');
                          }
                        } else {
                          setToastMessage(r.isNetworkError ? 'Connection required.' : r.problem.detail ?? 'Could not update consent.');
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
                          setToastMessage('Announcement preference updated.');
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
                        onPress={() => setDeviceToRemove(d)}
                      />
                    }
                  />
                ))
              )}
            </View>
          </MoreOptionsToggle>
        </View>
      </ScrollView>

      <TimePickerSheet
        visible={timePickerTarget !== null}
        title={timePickerTarget === 'start' ? 'Quiet hours start' : 'Quiet hours end'}
        value={timePickerTarget === 'start' ? quiet.startTime : quiet.endTime}
        presets={QUIET_PRESETS}
        onSelect={next =>
          setQuiet(q =>
            timePickerTarget === 'start'
              ? {...q, startTime: next}
              : {...q, endTime: next},
          )
        }
        onClose={() => setTimePickerTarget(null)}
      />

      <SearchableSelectSheet
        visible={tzPickerOpen}
        title="Select quiet hours time zone"
        searchPlaceholder="Search city or region"
        options={timezoneOptions}
        selectedValue={quiet.timezone}
        onSelect={next => {
          if (next != null) {
            setQuiet(q => ({...q, timezone: next}));
          }
        }}
        onClose={() => setTzPickerOpen(false)}
      />

      <ConfirmActionSheet
        visible={deviceToRemove !== null}
        title="Remove registered device?"
        summary={
          deviceToRemove != null
            ? `Remove ${deviceToRemove.deviceName ?? deviceToRemove.platform} from push delivery?`
            : null
        }
        confirmLabel="Remove device"
        destructive
        onClose={() => setDeviceToRemove(null)}
        onConfirm={async () => {
          if (deviceToRemove == null) {
            return;
          }
          const r = await unregisterDevice(deviceToRemove.id);
          if (r.ok && mounted.current) {
            setDevices(prev => prev.filter(x => x.id !== deviceToRemove.id));
            setToastMessage('Device removed.');
          }
          setDeviceToRemove(null);
        }}
      />

      {toastMessage != null && <Toast message={toastMessage} />}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingBottom: spacing['3xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  catCol: {flex: 1.4},
  chCol: {flex: 1, alignItems: 'center', textAlign: 'center'},
  flex: {flex: 1},
  matrixHead: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, paddingVertical: spacing.xs, borderBottomWidth: hairlineWidth},
  matrixRow: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, minHeight: 48, borderBottomWidth: hairlineWidth},
  moreBody: {gap: spacing.xs},
  moreWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  padRow: {flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.base},
  padStack: {paddingHorizontal: spacing.base, gap: spacing.sm},
});
