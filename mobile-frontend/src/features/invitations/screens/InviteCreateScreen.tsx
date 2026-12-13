/**
 * Create an invitation in the current workspace.
 *
 * Choices come from documented authority only: invitation types from the
 * contract enum (minus flows owned by later parts), roles from
 * GET /workspaces/{id}/roles when workspace.roles.read is granted. The review
 * step names the recipient, the destination scope and the role before sending.
 * The server enforces the delegation ceiling and returns the real status.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useRef, useState} from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import type {RoleRef} from '../../../api/responses';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {PhoneInput, type PhoneInputValue} from '../../auth/components/PhoneInput';
import {useScope} from '../../workspaces';
import {scopeKindLabel} from '../../workspaces/screens/WorkspaceHeaderTitle';
import {
  MOBILE_INVITATION_TYPES,
  createInvitation,
  invitationErrorMessage,
  loadAssignableRoles,
  type InvitationDraft,
  type MobileInvitationType,
} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'InviteCreate'>;

const TYPE_LABEL: Record<MobileInvitationType, string> = {
  EMPLOYEE: 'Employee',
  MANAGER: 'Manager',
  ADMIN: 'Admin',
  GUEST: 'Guest',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function InviteCreateScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('invitations.create') === 'allowed';
  const canReadRoles = useCapability('roles.read') === 'allowed';
  const roles = useScopedQuery<RoleRef[]>({
    scope,
    key: ['roles'],
    enabled: allowed && canReadRoles,
    load: signal => loadAssignableRoles(scope, signal),
  });

  const [step, setStep] = useState<'form' | 'review' | 'done'>('form');
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<'phone' | 'email'>('phone');
  const [phone, setPhone] = useState<PhoneInputValue>({nationalNumber: '', e164: null, isValid: false, countryCode: 'IN'});
  const [email, setEmail] = useState('');
  const [type, setType] = useState<MobileInvitationType>('EMPLOYEE');
  const [role, setRole] = useState<RoleRef | null>(null);
  const [rolesMoreOpen, setRolesMoreOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{status: string; note: string | null} | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  if (!allowed) {
    return <ScreenState kind="denied" message="You can’t invite people to this workspace." />;
  }

  const recipientValid = channel === 'phone' ? phone.isValid && phone.e164 != null : EMAIL_RE.test(email.trim());
  const recipientLabel = channel === 'phone' ? phone.e164 ?? '' : email.trim().toLowerCase();

  const send = async (): Promise<void> => {
    if (sendingRef.current || !recipientValid) {return;}
    sendingRef.current = true;
    setSending(true);
    setError(null);
    const draft: InvitationDraft = {
      fullName: name,
      recipient: channel === 'phone' ? {kind: 'phone', e164: phone.e164 ?? ''} : {kind: 'email', email: email.trim().toLowerCase()},
      invitationType: type,
      roleId: role?.id ?? null,
    };
    const {result: r, stillCurrent} = await createInvitation(scope, draft);
    sendingRef.current = false;
    if (!stillCurrent) {return;}
    setSending(false);
    if (!r.ok) {
      setError(
        r.isNetworkError
          ? 'You are offline or the connection dropped. Check Sent invitations before trying again.'
          : invitationErrorMessage(r.problem.code, r.problem.detail),
      );
      return;
    }
    invalidateScoped(['invitations'], scope);
    setResult({status: r.data.invitation.status, note: r.data.deliveryNote ?? null});
    setStep('done');
  };

  if (step === 'done' && result != null) {
    return (
      <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.page}>
        <Text variant="headingMd" accessibilityRole="header">
          Invitation created
        </Text>
        <ListRow title="Status" meta={result.status} />
        {result.note != null && (
          <Text variant="bodySm" color="secondary" style={styles.gap}>
            {result.note}
          </Text>
        )}
        <Button label="Done" size="lg" onPress={() => navigation.goBack()} style={styles.gap} />
      </ScrollView>
    );
  }

  if (step === 'review') {
    return (
      <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content}>
        <SectionHeader title="Review" />
        <ListRow title="Recipient" subtitle={[name.trim() || null, recipientLabel].filter(Boolean).join(' · ')} />
        <ListRow title="Workspace" subtitle={`${scope.workspaceName} · ${scopeKindLabel(scope)}`} />
        <ListRow title="Joins as" subtitle={role?.name ?? TYPE_LABEL[type]} />
        {error != null && (
          <Text variant="bodySm" color="danger" accessibilityRole="alert" style={styles.pad}>
            {error}
          </Text>
        )}
        <View style={styles.pad}>
          <Button label="Send invitation" size="lg" loading={sending} onPress={() => void send()} />
          <Button label="Edit" variant="ghost" disabled={sending} onPress={() => setStep('form')} style={styles.gap} />
        </View>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <SectionHeader title="Who" />
        <View style={styles.pad}>
          <TextField label="Full name (optional)" value={name} onChangeText={setName} placeholder="e.g. Asha Verma" accessibilityLabel="Name" />
        </View>
        <Segmented
          options={[
            {value: 'phone', label: 'Mobile'},
            {value: 'email', label: 'Email'},
          ]}
          value={channel}
          onChange={setChannel}
        />
        <View style={styles.pad}>
          {channel === 'phone' ? (
            <PhoneInput value={phone} onChangeValue={setPhone} />
          ) : (
            <TextField
              label="Email address"
              value={email}
              onChangeText={setEmail}
              placeholder="name@company.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Email address"
            />
          )}
        </View>

        <SectionHeader title="Access" />
        <Segmented options={MOBILE_INVITATION_TYPES.map(t => ({value: t, label: TYPE_LABEL[t]}))} value={type} onChange={setType} />
        {canReadRoles && (
          <View style={styles.pad}>
            <MoreOptionsToggle
              label="Custom workspace role"
              summary={role?.name ?? 'Default for selected access'}
              expanded={rolesMoreOpen}
              onToggle={() => setRolesMoreOpen(v => !v)}
            >
              {roles.data == null ? (
                roles.status === 'loading' || roles.status === 'disabled' ? (
                  <SkeletonList rows={3} leading="none" label="Loading assignable roles" />
                ) : (
                  <ScreenState kind={roles.status === 'ready' ? 'error' : roles.status} message={roles.error} onRetry={roles.refresh} />
                )
              ) : (
                <View>
                  <ListRow title="Default for this access" trailing={role == null ? <Text variant="labelSm" color="brand">Selected</Text> : null} onPress={() => setRole(null)} accessibilityState={{selected: role == null}} />
                  {roles.data
                    .filter(r => r.key !== 'OWNER')
                    .map(r => (
                      <ListRow
                        key={r.id}
                        title={r.name}
                        trailing={role?.id === r.id ? <Text variant="labelSm" color="brand">Selected</Text> : null}
                        accessibilityState={{selected: role?.id === r.id}}
                        onPress={() => setRole(r)}
                      />
                    ))}
                </View>
              )}
            </MoreOptionsToggle>
          </View>
        )}
        <View style={styles.pad}>
          <Button label="Review" size="lg" disabled={!recipientValid} onPress={() => setStep('review')} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {paddingBottom: spacing['3xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  page: {padding: spacing.xl, gap: spacing.sm, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  pad: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  gap: {marginTop: spacing.md},
});
