/**
 * Organization hub (Mobile Part 6, B2/B3). Profile and counts, the organization's workspaces, members
 * (no phone numbers), and shortcuts to the existing Departments, Teams, Org chart and Invitations screens.
 * Each section loads only if the server allows it; a 403 hides that section and is remembered as the
 * organization answer for this account. Member changes are online-only, confirmed, and re-checked by the
 * server (the owner cannot be suspended or removed). Role changes stay on Web (they need the role catalogue).
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Alert, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import type {CapabilityId} from '../../../access/capabilities';
import {organizationAnswers} from '../../../access/organizationAnswers';
import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {MoreStackParamList} from '../../../navigation/types';
import {peopleError} from '../../people/logic';
import {useScope} from '../../workspaces';
import {
  fetchOrganization,
  fetchOrganizationMembers,
  fetchOrganizationWorkspaces,
  removeOrganizationMember,
  setOrganizationMemberSuspended,
  type OrganizationMember,
} from '../api';

const MEMBER_PAGE = 50;

export function OrganizationHubScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const orgId = scope.organizationId;

  const profile = useScopedQuery({
    scope,
    key: ['org-profile'],
    enabled: orgId != null,
    load: useCallback((s: AbortSignal) => fetchOrganization(scope, s), [scope]),
  });
  const workspaces = useScopedQuery({
    scope,
    key: ['org-workspaces'],
    enabled: orgId != null && profile.status === 'ready',
    load: useCallback((s: AbortSignal) => fetchOrganizationWorkspaces(scope, s), [scope]),
  });
  const members = useScopedQuery({
    scope,
    key: ['org-members'],
    enabled: orgId != null && profile.status === 'ready',
    load: useCallback((s: AbortSignal) => fetchOrganizationMembers(scope, s), [scope]),
  });

  useRecordAnswer('organization.read', profile.status);
  useRecordAnswer('organization.members', members.status);

  const canSuspend = useCapability('organization.membersSuspend') !== 'denied';
  const canRemove = useCapability('organization.membersRemove') !== 'denied';
  const canInvite = useCapability('invitations.organization') === 'allowed';
  const canTeams = useCapability('directory.teams') !== 'denied';

  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(MEMBER_PAGE);
  const [acting, setActing] = useState<OrganizationMember | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = members.data ?? [];
    return q === '' ? all : all.filter(m => `${m.user.displayName ?? ''} ${m.role?.name ?? ''}`.toLowerCase().includes(q));
  }, [members.data, query]);

  const run = useCallback(
    async (label: string, send: () => Promise<{result: {ok: boolean; problem?: {code?: string | undefined; detail?: string | undefined}}; stillCurrent: boolean}>, deniedId: CapabilityId) => {
      setBusy(true);
      setNotice(null);
      try {
        const {result, stillCurrent} = await send();
        if (!stillCurrent) {
          return;
        }
        if (result.ok) {
          setNotice(label);
          members.refresh();
          profile.refresh();
        } else {
          const status = (result as {status?: number}).status;
          if (status === 403 && orgId != null) {
            organizationAnswers.record(scope.accountId, orgId, deniedId, 'denied');
          }
          setNotice(peopleError(result.problem?.code, result.problem?.detail));
        }
      } finally {
        setBusy(false);
        setActing(null);
      }
    },
    [members, orgId, profile, scope.accountId],
  );

  const confirm = (title: string, message: string, action: string, onYes: () => void): void => {
    Alert.alert(title, message, [
      {text: 'Cancel', style: 'cancel'},
      {text: action, style: 'destructive', onPress: onYes},
    ]);
  };

  if (orgId == null) {
    return <ScreenState kind="empty" message="This workspace isn’t part of an organization." />;
  }
  if (profile.data == null) {
    if (profile.status === 'loading') {
      return <SkeletonList rows={5} label="Loading organization" />;
    }
    return <ScreenState kind={profile.status === 'denied' || profile.status === 'offline' ? profile.status : 'error'} message={profile.error} onRetry={profile.refresh} />;
  }

  const org = profile.data;
  const counts = org._count ?? {};
  const actionItems = (m: OrganizationMember): ActionMenuItem[] => {
    const items: ActionMenuItem[] = [];
    const name = m.user.displayName ?? 'this member';
    if (canSuspend) {
      items.push(
        m.suspendedAt == null
          ? {
              key: 'suspend',
              icon: 'pause',
              label: 'Suspend in organization',
              detail: 'Blocks access to organization workspaces until reactivated',
              destructive: true,
              disabled: !online || busy,
              onPress: () =>
                confirm('Suspend member?', `${name} loses access to this organization until reactivated. Their work and history stay.`, 'Suspend', () =>
                  void run('Member suspended.', () => setOrganizationMemberSuspended(scope, m.id, true), 'organization.membersSuspend'),
                ),
            }
          : {
              key: 'reactivate',
              icon: 'play',
              label: 'Reactivate',
              disabled: !online || busy,
              onPress: () => void run('Member reactivated.', () => setOrganizationMemberSuspended(scope, m.id, false), 'organization.membersSuspend'),
            },
      );
    }
    if (canRemove) {
      items.push({
        key: 'remove',
        icon: 'trash',
        label: 'Remove from organization',
        detail: 'Ends membership; tasks, attendance and audit history are kept',
        destructive: true,
        disabled: !online || busy,
        onPress: () =>
          confirm('Remove member?', `${name} will no longer belong to ${org.name}. Their history is kept. You may need to hand over their work first.`, 'Remove', () =>
            void run('Member removed.', () => removeOrganizationMember(scope, m.id), 'organization.membersRemove'),
          ),
      });
    }
    return items;
  };

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={profile.refreshing} onRefresh={() => (profile.refresh(), workspaces.refresh(), members.refresh())} />}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.column}>
        <View style={styles.header}>
          <Text variant="headingLg" accessibilityRole="header">
            {org.name}
          </Text>
          {org.description != null && org.description !== '' && (
            <Text variant="bodySm" color="secondary">
              {org.description}
            </Text>
          )}
          <Text variant="labelSm" color="secondary">
            {[
              counts.members != null ? `${counts.members} members` : null,
              counts.workspaces != null ? `${counts.workspaces} workspaces` : null,
              counts.teams != null ? `${counts.teams} teams` : null,
              org.status !== 'ACTIVE' ? org.status.toLowerCase() : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {org.owner?.displayName != null && (
            <Text variant="bodySm" color="secondary">
              Owner: {org.owner.displayName}
            </Text>
          )}
        </View>

        {notice != null && (
          <Text variant="bodySm" color="secondary" accessibilityLiveRegion="polite">
            {notice}
          </Text>
        )}

        <ListGroup title="Structure">
          <ListRow icon="building" title="Departments" showChevron onPress={() => navigation.navigate('DirectoryHome', {segment: 'departments'})} />
          {canTeams && <ListRow icon="users" title="Teams" showChevron onPress={() => navigation.navigate('DirectoryHome', {segment: 'teams'})} />}
          <ListRow icon="layers" title="Org chart" showChevron onPress={() => navigation.navigate('OrgChart')} />
          {canInvite && <ListRow icon="mail" title="Organization invitations" showChevron onPress={() => navigation.navigate('OrganizationInvitations')} />}
        </ListGroup>

        {workspaces.data != null && workspaces.data.length > 0 && (
          <ListGroup title="Workspaces you can see">
            {workspaces.data.map(w => (
              <ListRow
                key={w.id}
                icon="home"
                title={w.name}
                subtitle={[w._count?.members != null ? `${w._count.members} members` : null, w.status !== 'ACTIVE' ? w.status.toLowerCase() : null].filter(Boolean).join(' · ') || undefined}
              />
            ))}
          </ListGroup>
        )}

        {members.status === 'denied' ? null : members.data == null ? (
          members.status === 'loading' ? <SkeletonList rows={4} label="Loading members" /> : null
        ) : (
          <View style={styles.members}>
            <SearchField value={query} onChangeText={setQuery} placeholder="Search members" accessibilityLabel="Search organization members" />
            <ListGroup title={`Members (${filtered.length})`}>
              {filtered.slice(0, shown).map(m => (
                <ListRow
                  key={m.id}
                  icon="user"
                  title={m.user.displayName ?? 'Unnamed member'}
                  subtitle={[m.role?.name ?? null, m.suspendedAt != null ? 'Suspended' : null].filter(Boolean).join(' · ') || undefined}
                  showChevron={canSuspend || canRemove}
                  onPress={canSuspend || canRemove ? () => setActing(m) : undefined}
                  testID={`org-member-${m.id}`}
                />
              ))}
            </ListGroup>
            {filtered.length > shown && (
              <ListRow icon="chevron-down" title={`Show more (${filtered.length - shown} left)`} onPress={() => setShown(n => n + MEMBER_PAGE)} />
            )}
          </View>
        )}
      </View>

      <ActionMenuSheet
        visible={acting != null}
        title={acting?.user.displayName ?? 'Member'}
        subtitle={acting?.role?.name ?? undefined}
        items={acting != null ? actionItems(acting) : []}
        onClose={() => setActing(null)}
      />
    </ScrollView>
  );
}

function useRecordAnswer(id: CapabilityId, status: string): void {
  const scope = useScope();
  useEffect(() => {
    if (scope.organizationId == null) {
      return;
    }
    if (status === 'ready') {
      organizationAnswers.record(scope.accountId, scope.organizationId, id, 'allowed');
    } else if (status === 'denied') {
      organizationAnswers.record(scope.accountId, scope.organizationId, id, 'denied');
    }
  }, [id, scope.accountId, scope.organizationId, status]);
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', gap: spacing.lg},
  header: {gap: spacing.xs},
  members: {gap: spacing.sm},
});
