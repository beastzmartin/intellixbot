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

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {useScope} from '../../workspaces';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {usePermission} from '../../../access/usePermission';

import {MyTasksView} from './MyTasksView';
import {InboxView} from './InboxView';
import {ArchiveView} from './ArchiveView';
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
  const [activeView, setActiveView] = useState<ViewKey>('my-tasks');

  const canInbox = usePermission('tasks.inbox');
  const canArchive = usePermission('tasks.archiveView');
  const canTrash = usePermission('tasks.trashView');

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
      <View style={[styles.pickerRow, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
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
      </View>

      <View style={styles.content}>
        {(activeView === 'my-tasks' || activeView === 'today' || activeView === 'upcoming' || activeView === 'overdue') && (
          <MyTasksView scope={scope} filter={activeView === 'my-tasks' ? 'all' : activeView} />
        )}
        {activeView === 'inbox' && <InboxView scope={scope} />}
        {activeView === 'archive' && <ArchiveView scope={scope} />}
        {activeView === 'trash' && <TrashView scope={scope} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  pickerRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.base,
    borderBottomWidth: 0.5,
  },
  pickerItem: {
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
