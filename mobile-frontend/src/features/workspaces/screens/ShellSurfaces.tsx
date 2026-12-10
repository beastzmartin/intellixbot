/**
 * Shell surfaces that never show tenant data: pending, error, choose, no workspace.
 */

import {useNavigation} from '@react-navigation/native';
import React, {useEffect} from 'react';
import {AccessibilityInfo, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {sessionEntryPoints} from '../../../session';
import {requestHeaderFocus} from '../focus';
import {useShellState, workspaceContext} from '../index';

import {WorkspaceList} from './WorkspaceList';

export function ShellPendingScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const state = useShellState();
  const label = state.phase === 'switching' ? `Switching to ${state.targetName}…` : 'Loading your workspaces…';
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(label);
  }, [label]);
  return (
    <View style={[styles.pendingWrap, {backgroundColor: tokens.canvas, paddingTop: insets.top + spacing['2xl']}]} accessibilityLiveRegion="polite">
      <View style={styles.pendingCol}>
        <Text variant="headingSm" color="secondary" style={styles.pendingTitle}>
          {label}
        </Text>
        <SkeletonList rows={4} leading="square" label={label} />
      </View>
    </View>
  );
}

export function ScopeErrorScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const state = useShellState();
  if (state.phase !== 'error') {
    return <View style={[styles.flex, {backgroundColor: tokens.canvas}]} />;
  }
  return (
    <ScrollView
      contentContainerStyle={[styles.page, {backgroundColor: tokens.canvas, paddingTop: insets.top + spacing['2xl']}]}
    >
      <Text variant="headingLg" accessibilityRole="header">
        {state.kind === 'offline' ? 'You’re offline' : state.kind === 'denied' ? 'No access' : 'Workspace not confirmed'}
      </Text>
      <Text variant="bodyMd" color="secondary" accessibilityRole="alert" style={styles.gap}>
        {state.message}
      </Text>
      {state.kind !== 'denied' && (
        <Button label="Try again" size="lg" onPress={() => void workspaceContext.retry()} style={styles.gap} />
      )}
      <Button
        label="Choose a workspace"
        variant="secondary"
        size="lg"
        onPress={() => void workspaceContext.chooseAgain()}
        style={styles.gap}
      />
      {state.previous != null && (
        <Button
          label={`Go back to ${state.previous.workspaceName}`}
          variant="ghost"
          onPress={() => {
            requestHeaderFocus();
            workspaceContext.restorePrevious();
          }}
          style={styles.gap}
        />
      )}
      <Button label="Account" variant="ghost" onPress={() => navigation.navigate('OutsideAccount')} style={styles.gap} />
    </ScrollView>
  );
}

export function ChooseWorkspaceScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const state = useShellState();
  if (state.phase !== 'choose') {
    return <View style={[styles.flex, {backgroundColor: tokens.canvas}]} />;
  }
  const invites = state.snapshot.pendingInvitations.length;
  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas, paddingTop: insets.top}]}>
      <WorkspaceList
        snapshot={state.snapshot}
        currentId={null}
        onSelect={id => {
          requestHeaderFocus();
          workspaceContext.switchTo(id);
        }}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text variant="headingLg" accessibilityRole="header">
              Choose a workspace
            </Text>
            <Text variant="bodyMd" color="secondary">
              You can switch at any time from the top of the screen.
            </Text>
            <View style={styles.actions}>
              <Button
                label={invites > 0 ? `Invitations (${invites})` : 'Invitations'}
                variant="secondary"
                size="sm"
                onPress={() => navigation.navigate('OutsideAccount', {screen: 'ReceivedInvitations'})}
              />
              <Button label="Account" variant="ghost" size="sm" onPress={() => navigation.navigate('OutsideAccount')} />
            </View>
          </View>
        }
      />
    </View>
  );
}

export function NoWorkspaceScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const state = useShellState();
  const snapshot = state.phase === 'no-workspace' ? state.snapshot : null;
  const invites = snapshot?.pendingInvitations.length ?? 0;
  return (
    <ScrollView
      contentContainerStyle={[styles.page, {backgroundColor: tokens.canvas, paddingTop: insets.top + spacing['2xl']}]}
    >
      <Text variant="headingLg" accessibilityRole="header">
        No workspace yet
      </Text>
      <Text variant="bodyMd" color="secondary" style={styles.gap}>
        {snapshot?.isExternalClientOnly === true
          ? 'Your account has client access to shared projects. The client portal arrives in a later version of the app.'
          : invites > 0
            ? 'You have invitations waiting. An invitation gives access only after you accept it.'
            : 'You’re not a member of any workspace yet. Ask an admin to invite you.'}
      </Text>
      <Button
        label={invites > 0 ? `Review invitations (${invites})` : 'Invitations'}
        size="lg"
        onPress={() => navigation.navigate('OutsideAccount', {screen: 'ReceivedInvitations'})}
        style={styles.gap}
      />
      <Button
        label="Account security"
        variant="secondary"
        size="lg"
        onPress={() => navigation.navigate('OutsideAccount')}
        style={styles.gap}
      />
      <Button label="Check again" variant="ghost" onPress={() => void workspaceContext.load()} style={styles.gap} />
      <Button
        label="Sign out"
        variant="ghost"
        onPress={() => void sessionEntryPoints.endSession({revokeServer: true})}
        style={styles.gap}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  pendingWrap: {flex: 1, paddingHorizontal: spacing.base},
  pendingCol: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', gap: spacing.base},
  pendingTitle: {paddingHorizontal: spacing.base},
  page: {flexGrow: 1, paddingHorizontal: spacing.xl, paddingBottom: spacing['2xl']},
  gap: {marginTop: spacing.base},
  header: {paddingHorizontal: spacing.base, paddingTop: spacing.xl, paddingBottom: spacing.sm, gap: spacing.sm},
  actions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm},
});
