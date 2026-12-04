/**
 * Repo unit 15 — Profile: name, time zone, locale, time format and avatar.
 * GET/PATCH /users/me; POST /users/me/avatar/upload only when the device file
 * picker adapter is available (DEC-132 PROPOSED — otherwise the control says so).
 * Email/phone changes live in Account Security (verified identifier flow).
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, Image, ScrollView, StyleSheet, View} from 'react-native';

import {Chips, Field} from '../../../components/forms';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {deviceTimezone} from '../../onboarding/wizard';
import {loadProfile, securityError, updateProfile, uploadAvatar, type Profile} from '../security';

const AVATAR_MAX_BYTES = 10 * 1024 * 1024;

export function ProfileScreen(): React.JSX.Element {
  const tokens = useTheme();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [form, setForm] = useState({displayName: '', timezone: '', locale: '', timeFormat: '12H' as '12H' | '24H'});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{tone: 'danger' | 'success'; text: string} | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const load = useCallback(async () => {
    const r = await loadProfile();
    if (!mounted.current) {
      return;
    }
    if (!r.ok) {
      setMessage({tone: 'danger', text: r.isNetworkError ? 'You are offline.' : securityError(r.problem.code, r.problem.detail ?? undefined)});
      return;
    }
    setProfile(r.data);
    setForm({displayName: r.data.displayName ?? '', timezone: r.data.timezone ?? deviceTimezone(), locale: r.data.locale ?? 'en', timeFormat: r.data.timeFormat ?? '12H'});
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (profile == null) {
    return message != null ? <ScreenState kind="error" message={message.text} onRetry={() => void load()} /> : <ScreenState kind="loading" />;
  }

  const save = async (): Promise<void> => {
    if (form.displayName.trim().length < 2) {
      setMessage({tone: 'danger', text: 'Enter your name.'});
      return;
    }
    setBusy(true);
    setMessage(null);
    const r = await updateProfile({displayName: form.displayName.trim(), timezone: form.timezone.trim(), locale: form.locale.trim() || 'en', timeFormat: form.timeFormat});
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    if (r.ok) {
      setProfile(r.data);
      setMessage({tone: 'success', text: 'Profile saved.'});
    } else {
      setMessage({tone: 'danger', text: r.isNetworkError ? 'You are offline. Nothing was saved.' : securityError(r.problem.code, r.problem.detail ?? undefined)});
    }
  };

  const picker = getFilePicker();
  const changeAvatar = async (): Promise<void> => {
    if (!picker.isAvailable()) {
      Alert.alert('Not available in this build', 'Choosing a photo needs the device file picker, which this build doesn’t include yet.');
      return;
    }
    const file = await picker.pickFile().catch(() => null);
    if (file == null || !mounted.current) {
      return;
    }
    if (!file.mimeType.startsWith('image/') || file.sizeBytes > AVATAR_MAX_BYTES) {
      setMessage({tone: 'danger', text: 'Choose an image up to 10 MB.'});
      return;
    }
    setBusy(true);
    const r = await uploadAvatar({uri: file.uri, name: file.name, type: file.mimeType});
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    if (r.ok) {
      await load();
    } else {
      setMessage({tone: 'danger', text: securityError(r.problem.code, r.problem.detail ?? undefined)});
    }
  };

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.body} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled">
      <View style={styles.avatarRow}>
        {profile.avatarUrl != null && /^https:\/\//.test(profile.avatarUrl) ? (
          <Image source={{uri: profile.avatarUrl}} style={styles.avatar} accessibilityLabel="Your profile picture" />
        ) : (
          <View style={[styles.avatar, {backgroundColor: tokens.surfaceElevated}]} accessibilityLabel="No profile picture" />
        )}
        <Button label={picker.isAvailable() ? 'Change photo' : 'Change photo (not in this build)'} variant="ghost" size="sm" disabled={busy} onPress={() => void changeAvatar()} />
      </View>
      <Field label="Name" value={form.displayName} onChangeText={t => setForm(f => ({...f, displayName: t}))} autoComplete="name" maxLength={50} />
      <Field label="Time zone" value={form.timezone} onChangeText={t => setForm(f => ({...f, timezone: t}))} autoCapitalize="none" hint={`This device is in ${deviceTimezone()}.`} />
      <Field label="Language" value={form.locale} onChangeText={t => setForm(f => ({...f, locale: t}))} autoCapitalize="none" hint="A language code such as en or hi." />
      <Chips label="Time format" options={[{value: '12H', label: '12-hour'}, {value: '24H', label: '24-hour'}]} value={form.timeFormat} onChange={v => setForm(f => ({...f, timeFormat: v}))} />
      {message != null && (
        <Text variant="bodySm" color={message.tone} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {message.text}
        </Text>
      )}
      <Button label="Save" loading={busy} disabled={busy} onPress={() => void save()} />
      <Text variant="caption" color="muted">
        To change your email or mobile number, use Account → Security.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['3xl']},
  avatarRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  avatar: {width: 64, height: 64, borderRadius: radius.full},
});
