/**
 * Project detail (repo unit 12): Overview, Tasks, Milestones, People, Files,
 * Discussion, Activity and Reports.
 *
 * Access: every open re-reads GET /projects/{id} from the server (the memory
 * cache is dropped first), so a person whose access was revoked never sees a
 * cached project through a link; a 403/404 also deletes this project's saved
 * snapshots. Offline, the last answer is shown, labelled stale. Access / role
 * events (project.access.changed, project.role.changed, project.member.added)
 * force a fresh read before anything restricted is rendered again.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {SyncNotice} from '../../../components/SyncNotice';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {removeScopedCache} from '../../../infrastructure/offline/cacheStore';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {realtimeClient, useRealtimeEventSubscription, type RealtimeDomainEvent} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchProject} from '../api';
import {routeProjectEvent} from '../logic';
import {ProjectDetailSchema} from '../schemas';
import {ActivityReportsTab} from '../tabs/ActivityReportsTab';
import {DiscussionTab} from '../tabs/DiscussionTab';
import {FilesTab} from '../tabs/FilesTab';
import {MilestonesTab} from '../tabs/MilestonesTab';
import {OverviewTab} from '../tabs/OverviewTab';
import {PeopleTab} from '../tabs/PeopleTab';
import {StructureTab} from '../tabs/StructureTab';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'ProjectDetail'>;
export type ProjectTab = 'overview' | 'tasks' | 'milestones' | 'people' | 'files' | 'discussion' | 'activity';

const TABS: ReadonlyArray<{value: ProjectTab; label: string}> = [
  {value: 'overview', label: 'Overview'},
  {value: 'tasks', label: 'Tasks'},
  {value: 'milestones', label: 'Milestones'},
  {value: 'people', label: 'People'},
  {value: 'files', label: 'Files'},
  {value: 'discussion', label: 'Discussion'},
  {value: 'activity', label: 'Activity'},
];

/** Saved snapshots that belong to one project (deleted when access is refused). */
export const projectNamespaces = (projectId: string): string[] => [`project:${projectId}`, `project-milestones:${projectId}`, `project-comments:${projectId}`];

export function ProjectDetailScreen({route, navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const {projectId} = route.params;
  const sameScope = route.params.workspaceId === scope.workspaceId;
  const canRead = useCapability('projects.read', scope) === 'allowed';
  const [tab, setTab] = useState<ProjectTab>(route.params.tab ?? 'overview');
  const [commentsTick, setCommentsTick] = useState(0);

  // Always ask the server on open; never trust an in-memory answer for access.
  const [opened] = useState(() => {
    invalidateScoped(['project', projectId], scope);
    return true;
  });

  const q = useCachedScopedQuery({
    scope,
    key: ['project', projectId],
    enabled: opened && sameScope && canRead,
    namespace: `project:${projectId}`,
    schema: ProjectDetailSchema,
    load: useCallback((signal: AbortSignal) => fetchProject(scope, projectId, signal), [scope, projectId]),
  });

  useEffect(() => {
    if (q.status === 'denied') {
      for (const ns of projectNamespaces(projectId)) {
        void removeScopedCache(scope, ns);
      }
      invalidateScoped(['projects'], scope);
    }
  }, [q.status, scope, projectId]);

  useLayoutEffect(() => {
    navigation.setOptions({title: q.data?.name ?? 'Project'});
  }, [navigation, q.data?.name]);

  const reread = useCallback(() => {
    invalidateScoped(['project', projectId], scope);
    q.refresh();
  }, [scope, projectId, q]);

  // Project room for project-scoped events.
  useEffect(() => {
    const room = `project:${projectId}`;
    realtimeClient.joinChannel(room);
    return () => realtimeClient.leaveChannel(room);
  }, [projectId]);

  const onEvent = useCallback(
    (e: RealtimeDomainEvent) => {
      const r = routeProjectEvent(e, projectId, scope.workspaceId);
      if (r == null) {
        return;
      }
      const keys = {portfolio: 'projects', detail: 'project', members: 'project-members', comments: 'project-comments', milestones: 'project-milestones', activity: 'project-activity'} as const;
      for (const k of r.refresh) {
        invalidateScoped(k === 'portfolio' ? [keys[k]] : [keys[k], projectId], scope);
      }
      if (r.refresh.includes('comments')) {
        setCommentsTick(t => t + 1);
      }
      if (r.recheckAccess || r.refresh.includes('detail')) {
        reread();
      }
    },
    [projectId, scope, reread],
  );
  const prefixes = useMemo(() => ['project.', 'milestone.'], []);
  useRealtimeEventSubscription(scope, prefixes, onEvent);

  if (!sameScope) {
    return <ScreenState kind="denied" message="This project belongs to another workspace. Switch workspace to open it." />;
  }
  if (!canRead) {
    return <ScreenState kind="denied" message="Viewing projects needs the project read permission." />;
  }
  if (q.status === 'denied') {
    return <ScreenState kind="denied" message="You no longer have access to this project." />;
  }
  const project = q.data;
  if (project == null) {
    return q.status === 'loading' ? <ScreenState kind="loading" /> : <ScreenState kind={q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={reread} />;
  }
  const perms = project.currentUserPermissions;

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.tabs, {borderBottomColor: tokens.hairline}]}>
        {TABS.map(t => (
          <Text
            key={t.value}
            onPress={() => setTab(t.value)}
            accessibilityRole="tab"
            accessibilityState={{selected: tab === t.value}}
            style={[styles.tab, tab === t.value ? {borderBottomColor: tokens.brandPrimary, borderBottomWidth: 2} : null]}
            color={tab === t.value ? 'primary' : 'secondary'}
          >
            {t.label}
            {t.value === 'discussion' && (project.counts?.unreadComments ?? 0) > 0 ? ` (${project.counts?.unreadComments})` : ''}
          </Text>
        ))}
      </ScrollView>
      {tab === 'overview' && <OverviewTab scope={scope} project={project} onChanged={reread} onGone={() => navigation.goBack()} onOpenProject={id => navigation.push('ProjectDetail', {projectId: id, workspaceId: scope.workspaceId})} />}
      {tab === 'tasks' && <StructureTab scope={scope} project={project} perms={perms} onOpenTask={taskId => navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId})} />}
      {tab === 'milestones' && <MilestonesTab scope={scope} project={project} perms={perms} />}
      {tab === 'people' && <PeopleTab scope={scope} project={project} perms={perms} onAccessChanged={reread} />}
      {tab === 'files' && <FilesTab scope={scope} project={project} perms={perms} />}
      {tab === 'discussion' && <DiscussionTab scope={scope} project={project} refreshTick={commentsTick} onRead={reread} />}
      {tab === 'activity' && <ActivityReportsTab scope={scope} project={project} perms={perms} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  tabs: {flexDirection: 'row', paddingHorizontal: spacing.sm, borderBottomWidth: 0.5},
  tab: {minHeight: 44, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, textAlignVertical: 'center'},
});
