/**
 * Tasks destination — single entry point with a segmented view picker.
 *
 * Seven views:
 *   My Tasks | Today | Upcoming | Overdue | Inbox | Archive | Trash
 *
 * My Tasks / Today / Upcoming / Overdue use GET /me/tasks (filter param).
 * Inbox uses GET /workspaces/{id}/inbox → GET /workspaces/{id}/tasks/query.
 * Archive uses GET /workspaces/{id}/tasks/archived.
 * Trash uses GET /workspaces/{id}/tasks/trash.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {useTheme, spacing} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {TasksStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {CreateTaskSheet} from '../editor/CreateTaskSheet';

import {ArchiveView} from './ArchiveView';
import {InboxView} from './InboxView';
import {MyTasksView} from './MyTasksView';
import {TrashView} from './TrashView';

export type ViewKey = 'my-tasks' | 'today' | 'upcoming' | 'overdue' | 'inbox' | 'archive' | 'trash';

const PRIMARY_VIEWS: Array<{key: ViewKey; label: string}> = [
  {key: 'my-tasks', label: 'All'},
  {key: 'today', label: 'Today'},
  {key: 'upcoming', label: 'Upcoming'},
  {key: 'overdue', label: 'Overdue'},
];

const MORE_VIEWS: Array<{key: ViewKey; label: string; capId?: string}> = [
  {key: 'inbox', label: 'Inbox', capId: 'tasks.inbox'},
  {key: 'archive', label: 'Archive', capId: 'tasks.archiveView'},
  {key: 'trash', label: 'Trash', capId: 'tasks.trashView'},
];

export function TasksHomeScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList, 'TasksHome'>>();
  const [activeView, setActiveView] = useState<ViewKey>('my-tasks');

  const canAiTasks = useCapability('ai.tasks');
  // Repo unit 10: CreateTaskSheet existed but was never mounted, so the app had no create entry point.
  const canCreate = useCapability('tasks.create');
  const canReviewQueue = useCapability('checklist.reviewQueue');
  const canTemplates = useCapability('templates.read');
  const canViews = useCapability('views.read');
  const [creating, setCreating] = useState(false);
  const canInbox = useCapability('tasks.inbox');
  const canArchive = useCapability('tasks.archiveView');
  const canTrash = useCapability('tasks.trashView');

  const capMap: Record<string, boolean> = {
    'tasks.inbox': canInbox === 'allowed',
    'tasks.archiveView': canArchive === 'allowed',
    'tasks.trashView': canTrash === 'allowed',
  };

  const availableMoreViews = MORE_VIEWS.filter(v => v.capId == null || capMap[v.capId] === true);

  if (scope == null) {
    return <View style={{flex: 1, backgroundColor: tokens.canvas}} />;
  }

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[styles.pickerScroll, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}
        contentContainerStyle={styles.pickerRow}
      >
        {[...PRIMARY_VIEWS, ...availableMoreViews].map(v => (
          <Pressable
            key={v.key}
            onPress={() => setActiveView(v.key)}
            style={[styles.pickerItem, activeView === v.key && {borderBottomColor: tokens.brandPrimary, borderBottomWidth: 2}]}
            accessibilityRole="tab"
            accessibilityState={{selected: activeView === v.key}}
          >
            <Text
              style={[
                styles.pickerLabel,
                {
                  fontFamily: activeView === v.key ? fontFamilies.sansSemiBold : fontFamilies.sansRegular,
                  color: activeView === v.key ? tokens.textPrimary : tokens.textSecondary,
                },
              ]}
            >
              {v.label}
            </Text>
          </Pressable>
        ))}
        {canCreate === 'allowed' && (
          <Pressable
            onPress={() => setCreating(true)}
            style={styles.pickerItem}
            accessibilityRole="button"
            accessibilityLabel="New task"
          >
            <Text style={[styles.pickerLabel, {fontFamily: fontFamilies.sansSemiBold, color: tokens.brandPrimary}]}>New</Text>
          </Pressable>
        )}
        {canReviewQueue === 'allowed' && (
          <Pressable onPress={() => navigation.navigate('ChecklistReview')} style={styles.pickerItem} accessibilityRole="button" accessibilityLabel="Checklist reviews">
            <Text style={[styles.pickerLabel, {fontFamily: fontFamilies.sansMedium, color: tokens.textSecondary}]}>Reviews</Text>
          </Pressable>
        )}
        {canTemplates === 'allowed' && (
          <Pressable onPress={() => navigation.navigate('TaskTemplates')} style={styles.pickerItem} accessibilityRole="button" accessibilityLabel="Task templates">
            <Text style={[styles.pickerLabel, {fontFamily: fontFamilies.sansMedium, color: tokens.textSecondary}]}>Templates</Text>
          </Pressable>
        )}
        {canViews === 'allowed' && (
          <Pressable onPress={() => navigation.navigate('SavedViews')} style={styles.pickerItem} accessibilityRole="button" accessibilityLabel="Saved views">
            <Text style={[styles.pickerLabel, {fontFamily: fontFamilies.sansMedium, color: tokens.textSecondary}]}>Views</Text>
          </Pressable>
        )}
        {canAiTasks === 'allowed' && (
          <Pressable
            onPress={() => navigation.navigate('AiTaskCreator')}
            style={styles.pickerItem}
            accessibilityRole="button"
            accessibilityLabel="Create tasks with AI"
          >
            <Text style={[styles.pickerLabel, {fontFamily: fontFamilies.sansSemiBold, color: tokens.brandPrimary}]}>
              AI Create
            </Text>
          </Pressable>
        )}
      </ScrollView>

      <View style={styles.content}>
        {(activeView === 'my-tasks' || activeView === 'today' || activeView === 'upcoming' || activeView === 'overdue') && (
          <MyTasksView scope={scope} filter={activeView === 'my-tasks' ? 'all' : activeView} />
        )}
        {activeView === 'inbox' && <InboxView scope={scope} />}
        {activeView === 'archive' && <ArchiveView scope={scope} />}
        {activeView === 'trash' && <TrashView scope={scope} />}
      </View>
      {creating && (
        <CreateTaskSheet
          scope={scope}
          visible={creating}
          onClose={() => setCreating(false)}
          onCreated={taskId => {
            setCreating(false);
            invalidateScoped(['me-tasks'], scope);
            navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId});
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  pickerScroll: {flexGrow: 0, borderBottomWidth: 0.5},
  pickerRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.base,
  },
  pickerItem: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    marginRight: spacing.xs,
  },
  pickerLabel: {
    fontSize: 13,
    letterSpacing: 0,
  },
  content: {flex: 1},
});
