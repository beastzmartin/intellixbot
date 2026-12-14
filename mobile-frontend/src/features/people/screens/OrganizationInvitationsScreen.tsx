/**
 * Repo unit 16 — organization-level invitations
 * (GET/POST /organizations/{organizationId}/invitations). Organization grants
 * are settled by the read itself (MOB3-004): 200 → allowed, 403 → denied.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {organizationAnswers} from '../../../access/organizationAnswers';
import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ActionSheetModal as SheetModal, ToggleRow} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {isEmail} from '../../auth/accountFlows/logic';
import {useScope} from '../../workspaces';
import {createOrganizationInvitation, loadOrganizationInvitations} from '../api';
import {peopleError, stateLabel} from '../logic';

export function OrganizationInvitationsScreen(): React.JSX.Element {
  const scope = useScope();
  const theme = useTheme();
  const capability = useCapability('invitations.organization');
  const q = useScopedQuery({scope, key: ['org-invitations'], enabled: scope.organizationId != null && capability === 'allowed', load: useCallback((s: AbortSignal) => loadOrganizationInvitations(scope, s), [scope])});
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (scope.organizationId == null) {
      return;
    }
    if (q.status === 'ready') {
      organizationAnswers.record(scope.accountId, scope.organizationId, 'invitations.organization', 'allowed');
    } else if (q.status === 'denied') {
      organizationAnswers.record(scope.accountId, scope.organizationId, 'invitations.organization', 'denied');
    }
  }, [q.status, scope]);

  if (scope.organizationId == null) {
    return <ScreenState kind="empty" message="This workspace isn’t part of an organization." />;
  }
  if (capability !== 'allowed') {
    return (
      <ScreenState
        kind="denied"
        message={
          capability === 'unresolved'
            ? 'Organization invitation access is not yet confirmed.'
            : null
        }
      />
    );
  }
  if (q.data == null) {
    if (q.status === 'loading') {
      return (
        <View style={[styles.flex, {backgroundColor: theme.canvas}]}>
          <SkeletonList rows={4} leading="none" label="Loading organization invitations" />
        </View>
      );
    }
    return <ScreenState kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status} message={q.error} onRetry={q.refresh} />;
  }
  return (
    <View style={[styles.flex, {backgroundColor: theme.canvas}]}>
      <FlatList
        data={q.data}
        contentContainerStyle={styles.listContent}
        keyExtractor={i => i.id}
        refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
        ListHeaderComponent={<Button label="Invite to organization" style={styles.pad} onPress={() => setCreating(true)} />}
        ListEmptyComponent={<ScreenState kind="empty" message="No organization invitations." />}
        renderItem={({item}) => <ListRow title={item.fullName ?? 'Invitation'} subtitle={[item.role?.name, stateLabel(item.status)].filter(Boolean).join(' · ')} meta={new Date(item.expiresAt).toLocaleDateString()} />}
      />
      {creating && <CreateSheet onClose={() => setCreating(false)} onCreated={() => {setCreating(false); q.refresh();}} />}
    </View>
  );
}

function CreateSheet({onClose, onCreated}: {onClose: () => void; onCreated: () => void}): React.JSX.Element {
  const scope = useScope();
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [deliver, setDeliver] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const email = isEmail(contact) ? contact.trim() : null;
  const phone = /^\+[1-9]\d{7,14}$/.test(contact.replace(/[\s()-]/g, '')) ? contact.replace(/[\s()-]/g, '') : null;
  const save = async (): Promise<void> => {
    if (busy || name.trim().length < 2 || (email == null && phone == null)) {
      return;
    }
    setBusy(true);
    setError(null);
    const r = await createOrganizationInvitation(scope, {fullName: name.trim(), ...(email != null ? {email} : {}), ...(phone != null ? {phoneNumber: phone} : {}), deliver});
    setBusy(false);
    if (r == null || !r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      setError(r.result.isNetworkError ? 'You are offline.' : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined));
      return;
    }
    onCreated();
  };
  return (
    <SheetModal visible title="Invite to organization" onClose={onClose} actionLabel="Invite" busy={busy} onAction={() => void save()}>
      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      <Field label="Full name" value={name} onChangeText={setName} />
      <Field label="Email or mobile (+country code)" value={contact} onChangeText={setContact} autoCapitalize="none" error={contact !== '' && email == null && phone == null ? 'Enter an email or an international mobile number.' : null} />
      <ToggleRow label="Send the invitation now" value={deliver} onChange={setDeliver} />
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  listContent: {
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
    paddingBottom: spacing['2xl'],
  },
  pad: {margin: spacing.base},
});
