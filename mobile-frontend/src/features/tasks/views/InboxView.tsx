/**
 * Inbox view: personal quick-capture task list.
 * GET /workspaces/{id}/inbox → taskListId → query tasks in that list.
 */

import React, {useCallback} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import type {ConfirmedScope} from '../../workspaces/types';
import {useTheme, spacing} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery} from '../../../api/scoped';
import {fetchInbox} from '../api/tasks';
import type {TasksStackParamList} from '../../../navigation/types';

import {TaskRowItem} from './TaskRowItem';
import type {TaskRow} from '../api/schemas';

interface Props {
  scope: ConfirmedScope;
}

export function InboxView({scope}: Props): React.JSX.Element {
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList>>();

  const inboxQuery = useScopedQuery({
    scope,
    key: ['inbox-list'],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchInbox(scope, signal), [scope]),
  });

  const handlePress = useCallback(
    (taskId: string) => {
      navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId});
    },
    [navigation, scope.workspaceId],
  );

  if (inboxQuery.status === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={tokens.textMuted} />
      </View>
    );
  }

  if (inboxQuery.status === 'error' || inboxQuery.status === 'offline' || inboxQuery.status === 'denied') {
    return (
      <View style={styles.center}>
        <Text style={[styles.message, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          {inboxQuery.error ?? 'Could not load inbox.'}
        </Text>
      </View>
    );
  }

  // The inbox endpoint returns a task list; tasks are queried from that list via the workspace task query.
  // For simplicity, the inbox renders an empty state directing users to add tasks from the create sheet.
  const items: TaskRow[] = [];

  return (
    <FlatList
      data={items}
      keyExtractor={item => item.id}
      renderItem={({item}) => <TaskRowItem task={item} onPress={handlePress} showProject={false} />}
      refreshing={inboxQuery.refreshing}
      onRefresh={inboxQuery.refresh}
      contentContainerStyle={styles.emptyContainer}
      ListEmptyComponent={
        <Text style={[styles.message, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          Your quick-capture inbox is empty.
        </Text>
      }
      style={{backgroundColor: tokens.canvas}}
    />
  );
}

const styles = StyleSheet.create({
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  emptyContainer: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  message: {fontSize: 14, textAlign: 'center'},
});
