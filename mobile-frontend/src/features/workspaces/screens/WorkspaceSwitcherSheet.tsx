import {useNavigation} from '@react-navigation/native';
import React from 'react';
import {StyleSheet, View} from 'react-native';

import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {requestHeaderFocus} from '../focus';
import {useScope, useShellState, workspaceContext} from '../index';

import {WorkspaceList} from './WorkspaceList';

/** Native form sheet above the tabs. Selecting closes the sheet, then switches. */
export function WorkspaceSwitcherSheet(): React.JSX.Element | null {
  const tokens = useTheme();
  const navigation = useNavigation();
  const scope = useScope();
  const state = useShellState();
  if (state.phase !== 'ready') {
    return null;
  }
  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <WorkspaceList
        snapshot={state.snapshot}
        currentId={scope.workspaceId}
        ListHeaderComponent={
          <Text variant="headingMd" accessibilityRole="header" style={styles.title}>
            Switch workspace
          </Text>
        }
        onSelect={id => {
          navigation.goBack();
          if (id !== scope.workspaceId) {
            requestHeaderFocus();
            workspaceContext.switchTo(id);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  title: {paddingHorizontal: spacing.base, paddingTop: spacing.xl, paddingBottom: spacing.sm},
});
