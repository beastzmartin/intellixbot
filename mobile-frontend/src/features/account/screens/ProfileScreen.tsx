/**
 * Profile: picture, full name, time zone and preferred language.
 * GET/PATCH /users/me; POST /users/me/avatar/upload when the device picker
 * exists (DEC-132). Save is offered only for a valid change, leaving with
 * unsaved edits asks first, and the workspace context is re-read after saving
 * so the new name shows everywhere.
 */

import {UNSTABLE_usePreventRemove, useNavigation} from '@react-navigation/native';
import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import {spacing} from '../../../design/theme';
import {displayPrefsStore} from '../../../i18n';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {deviceTimezone} from '../../onboarding/wizard';
import {workspaceContext} from '../../workspaces';
import {Avatar} from '../Avatar';
import {useAction, useResource} from '../hooks';
import {languageLabel, LANGUAGES, nameError, profileDirty, timeZoneOptions, type ProfileForm} from '../logic';
import {loadProfile, updateProfile, uploadAvatar, type Profile} from '../security';
import {Group, Message, Page, Row, SearchPicker, Skeleton} from '../ui';

const AVATAR_MAX_BYTES = 10 * 1024 * 1024;

const formOf = (p: Profile): ProfileForm => ({displayName: p.displayName ?? '', timezone: p.timezone ?? deviceTimezone(), locale: p.locale ?? 'en'});

export function ProfileScreen(): React.JSX.Element {
  const navigation = useNavigation();
  const profile = useResource(loadProfile);
  const action = useAction();
  const [saved, setSaved] = useState<ProfileForm | null>(null);
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [picker, setPicker] = useState<'timezone' | 'locale' | null>(null);
  const [discardAction, setDiscardAction] = useState<Parameters<typeof navigation.dispatch>[0] | null>(null);

  const dirty = saved != null && form != null && profileDirty(saved, form);

  // A fresh read replaces the form only while there is nothing unsaved.
  useEffect(() => {
    if (profile.data != null && !dirty) {
      setSaved(formOf(profile.data));
      setForm(formOf(profile.data));
    }
    // `dirty` is read, not watched: editing must not re-seed the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.data]);

  UNSTABLE_usePreventRemove(dirty, ({data}) => {
    setDiscardAction(data.action);
  });

  if (profile.data == null || form == null) {
    return profile.error != null ? <ScreenState kind={profile.error.kind} message={profile.error.message} onRetry={() => void profile.reload()} /> : <Skeleton rows={4} />;
  }
  const me = profile.data;
  const invalid = nameError(form.displayName);

  const apply = (next: Profile): void => {
    setSaved(formOf(next));
    setForm(formOf(next));
  };

  const save = (): void =>
    void action.run(
      'Save profile',
      'Your profile',
      () => updateProfile({displayName: form.displayName.trim(), timezone: form.timezone, locale: form.locale}),
      async next => {
        apply(next);
        displayPrefsStore.update({locale: next.locale ?? form.locale, timeFormat: next.timeFormat});
        action.setNotice({tone: 'success', text: 'Profile saved.'});
        await Promise.all([profile.reload(), workspaceContext.revalidate()]);
      },
    );

  const files = getFilePicker();
  const changePhoto = async (): Promise<void> => {
    const file = await files.pickFile().catch(() => null);
    if (file == null) {
      return;
    }
    if (!file.mimeType.startsWith('image/') || file.sizeBytes > AVATAR_MAX_BYTES) {
      action.setNotice({tone: 'danger', text: 'Choose an image up to 10 MB.'});
      return;
    }
    await action.run('Change photo', 'Your profile picture', () => uploadAvatar({uri: file.uri, name: file.name, type: file.mimeType}), async () => {
      action.setNotice({tone: 'success', text: 'Photo updated.'});
      await Promise.all([profile.reload(), workspaceContext.revalidate()]);
    });
  };

  return (
    <Page>
      <View style={styles.photo}>
        <Avatar name={me.displayName} url={me.avatarUrl} size={80} />
        {files.isAvailable() ? (
          <Button label="Change photo" variant="ghost" disabled={action.busy != null} loading={action.busy === 'Change photo'} onPress={() => void changePhoto()} />
        ) : (
          <Text variant="caption" color="secondary">
            Profile photos can be updated from the web app.
          </Text>
        )}
      </View>

      <Field label="Full name" value={form.displayName} onChangeText={t => setForm({...form, displayName: t})} autoComplete="name" maxLength={50} error={invalid} />

      <Group footer="Your language choice is saved to your profile (English & Hindi localized for Attendance & Workforce; other locales use regional date/number formatting).">
        <Row label="Time zone" detail={form.timezone.replace(/_/g, ' ')} chevron onPress={() => setPicker('timezone')} />
        <Row label="Preferred language" detail={languageLabel(form.locale)} chevron onPress={() => setPicker('locale')} />
      </Group>

      <Message tone={action.notice?.tone ?? 'neutral'} text={action.notice?.text ?? null} />
      <Button label="Save" size="lg" loading={action.busy === 'Save profile'} disabled={!dirty || invalid != null || action.busy != null} onPress={save} />

      <SearchPicker visible={picker === 'timezone'} title="Time zone" options={timeZoneOptions(form.timezone)} value={form.timezone} onClose={() => setPicker(null)} onSelect={timezone => setForm({...form, timezone})} />
      <SearchPicker visible={picker === 'locale'} title="Language" options={LANGUAGES} value={form.locale} onClose={() => setPicker(null)} onSelect={locale => setForm({...form, locale})} />
      <ConfirmActionSheet
        visible={discardAction !== null}
        title="Discard changes?"
        summary="Your profile changes haven’t been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onClose={() => setDiscardAction(null)}
        onConfirm={() => {
          const pending = discardAction;
          setDiscardAction(null);
          if (pending != null) {
            navigation.dispatch(pending);
          }
        }}
      />
    </Page>
  );
}

const styles = StyleSheet.create({photo: {alignItems: 'center', gap: spacing.sm}});
