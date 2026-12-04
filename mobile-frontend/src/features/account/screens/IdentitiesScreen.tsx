/**
 * Sign-in identities. A contact is changed only by verifying the new one
 * (the server keeps the old one until then). Remove is offered only when
 * another verified contact remains; the server enforces the same rule.
 */

import React, {useState} from 'react';
import {Alert, StyleSheet, View} from 'react-native';

import {ScreenState} from '../../../design/components/ScreenState';
import {spacing} from '../../../design/theme';
import {loadAccountSecurity} from '../api';
import {useAction, useResource} from '../hooks';
import {maskPhone} from '../logic';
import {removeIdentifier} from '../security';
import {Group, Message, Page, Row, RowAction, Skeleton, type Tone} from '../ui';

import {IdentifierSheet} from './IdentifierSheet';

export function IdentitiesScreen(): React.JSX.Element {
  const security = useResource(() => loadAccountSecurity());
  const action = useAction();
  const [sheet, setSheet] = useState<{type: 'EMAIL' | 'PHONE'; value: string | null} | null>(null);

  if (security.data == null) {
    return security.error != null ? <ScreenState kind={security.error.kind} message={security.error.message} onRetry={() => void security.reload()} /> : <Skeleton rows={2} />;
  }
  const {identities, providers} = security.data;

  const confirmRemove = (type: 'email' | 'phone'): void => {
    const what = type === 'email' ? 'email address' : 'mobile number';
    const label = type === 'email' ? 'Remove email' : 'Remove mobile number';
    Alert.alert(`Remove your ${what}?`, 'You won’t be able to sign in or recover your account with it.', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void action.run(label, `Your ${what}`, () => removeIdentifier(type), async () => {
            await security.reload();
            action.setNotice({tone: 'success', text: `Your ${what} was removed.`});
          }),
      },
    ]);
  };

  const identity = (type: 'EMAIL' | 'PHONE'): React.JSX.Element => {
    const phone = type === 'PHONE';
    const own = phone ? identities.phone : identities.email;
    const other = phone ? identities.email : identities.phone;
    const value = own.value ?? null;
    const noun = phone ? 'mobile number' : 'email';
    const available = (phone ? providers?.whatsappOtp : providers?.emailOtp) !== false;
    const status: {tone: Tone; label: string} = value == null ? {tone: 'neutral', label: 'Not added'} : own.verified ? {tone: 'success', label: 'Verified'} : {tone: 'warning', label: 'Not verified'};
    const primary = value == null ? 'Add' : own.verified ? 'Change' : 'Verify';
    const removable = value != null && other.verified && !(phone && identities.phone.required === true);
    return (
      <Group
        title={phone ? 'Mobile number' : 'Email'}
        footer={
          !available
            ? `${phone ? 'WhatsApp' : 'Email'} delivery isn’t configured on this server, so codes can’t be sent.`
            : value != null && !removable
              ? phone && identities.phone.required === true
                ? 'This server requires a mobile number. You can change it, not remove it.'
                : 'Add and verify another contact before removing this one.'
              : null
        }
      >
        <Row
          icon={phone ? 'phone' : 'mail'}
          label={value == null ? `No ${noun}` : phone ? maskPhone(value) : value}
          status={status}
          trailing={<RowAction label={primary} accessibilityLabel={`${primary} ${noun}`} disabled={!available || action.busy != null} onPress={() => setSheet({type, value: primary === 'Verify' ? value : null})} />}
        />
        {removable ? (
          <Row label={`Remove ${noun}`} destructive disabled={action.busy != null} onPress={() => confirmRemove(phone ? 'phone' : 'email')} />
        ) : null}
      </Group>
    );
  };

  return (
    <Page refreshing={security.refreshing} onRefresh={security.refresh}>
      <View style={styles.stack}>
        {identity('PHONE')}
        {identity('EMAIL')}
      </View>
      <Message tone={action.notice?.tone ?? 'neutral'} text={action.notice?.text ?? null} />
      {sheet != null && (
        <IdentifierSheet
          type={sheet.type}
          verifyValue={sheet.value}
          onClose={() => setSheet(null)}
          onChanged={() => {
            action.setNotice({tone: 'success', text: `${sheet.type === 'EMAIL' ? 'Email' : 'Mobile number'} verified.`});
            void security.reload();
          }}
        />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({stack: {gap: spacing.lg}});
