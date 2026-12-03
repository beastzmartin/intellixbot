import {useNavigation} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React from 'react';
import {ScrollView, StyleSheet} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope, useShellState} from '../index';

import {scopeKindLabel} from './WorkspaceHeaderTitle';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'WorkspaceHome'>;

export function WorkspaceHomeScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const rootNavigation = useNavigation();
  const scope = useScope();
  const state = useShellState();
  const canSeeSent = useCapability('invitations.sent');
  const canInvite = useCapability('invitations.create');
  const received = state.phase === 'ready' ? state.snapshot.pendingInvitations.length : 0;

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
      <SectionHeader title="Current workspace" />
      <ListRow title={scope.workspaceName} subtitle={scopeKindLabel(scope)} />
      <ListRow title="Your role" meta={scope.roleName ?? (scope.isOwner ? 'Owner' : '—')} />
      <ListRow
        title="Switch workspace"
        showChevron
        onPress={() => rootNavigation.navigate('WorkspaceSwitcher')}
      />

      <SectionHeader title="Invitations" />
      <ListRow
        title="Received"
        meta={String(received)}
        showChevron
        accessibilityLabel={`Received invitations, ${received}`}
        onPress={() => navigation.navigate('Invitations', {initialTab: 'received'})}
      />
      {canSeeSent === 'allowed' && (
        <ListRow title="Sent from this workspace" showChevron onPress={() => navigation.navigate('Invitations', {initialTab: 'sent'})} />
      )}
      {canInvite === 'allowed' && (
        <ListRow title="Invite someone" showChevron onPress={() => navigation.navigate('InviteCreate')} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({content: {paddingBottom: spacing['2xl']}});
