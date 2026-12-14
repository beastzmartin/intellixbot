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
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {ProgressBar} from '../../../components/charts';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonBlock, SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {projectHealthToken, projectTagSemantic} from '../../../design/statusTokens';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {removeScopedCache} from '../../../infrastructure/offline/cacheStore';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {realtimeClient, useRealtimeEventSubscription, type RealtimeDomainEvent} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {CreateTaskSheet} from '../../tasks/editor/CreateTaskSheet';
import {useScope} from '../../workspaces';
import {fetchProject} from '../api';
import {isProjectOverdue, knownProgress, label, routeProjectEvent} from '../logic';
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
  {value: 'discussion', label: 'Discussion'},
  {value: 'files', label: 'Files'},
  {value: 'milestones', label: 'Milestones'},
  {value: 'people', label: 'People'},
  {value: 'activity', label: 'Reports'},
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
  const canCreateTask = useCapability('tasks.create', scope) === 'allowed';
  const canActivity = useCapability('projects.activity', scope) === 'allowed';
  const [tab, setTab] = useState<ProjectTab>(route.params.tab ?? 'overview');
  const [commentsTick, setCommentsTick] = useState(0);
  const [addingTask, setAddingTask] = useState(false);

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
    if (q.status === 'loading') {
      return (
        <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
          <View style={styles.skeletonHeader}>
            <SkeletonBlock width="70%" height={22} />
            <SkeletonBlock width="48%" height={12} />
            <SkeletonBlock width="100%" height={8} />
          </View>
          <SkeletonList rows={5} label="Loading project" />
        </View>
      );
    }
    return <ScreenState kind={q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={reread} />;
  }
  const perms = project.currentUserPermissions;
  const canAddTask = canCreateTask && perms?.create_edit_tasks === true;
  const visibleTabs = TABS.filter(t => {
    if (t.value === 'activity') {
      return perms?.view_reports === true || canActivity;
    }
    return true;
  });
  const activeTab = visibleTabs.some(t => t.value === tab) ? tab : 'overview';
  // Only health that needs a look (or good news) earns a tag; "in progress" is already implied
  const health = project.status === 'COMPLETED' ? null : projectHealthToken(project.progressStatus);
  const pct = knownProgress(project.progress);
  const overdue = isProjectOverdue(project);
  const progressLabel =
    project.completedTaskCount != null && project.taskCount != null && project.taskCount > 0
      ? `${project.completedTaskCount}/${project.taskCount} tasks`
      : project.progressStatus != null
        ? label(project.progressStatus)
        : 'Progress';
  const metaParts: string[] = [];
  if (project.owner?.displayName != null && project.owner.displayName.trim() !== '') {
    metaParts.push(project.owner.displayName);
  }
  if (project.dueDate != null) {
    metaParts.push(overdue ? `Overdue · ${project.dueDate.slice(0, 10)}` : `Due ${project.dueDate.slice(0, 10)}`);
  }
  if (project.identifierPrefix != null && project.identifierPrefix !== '') {
    metaParts.push(project.identifierPrefix);
  }

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
      <View style={[styles.headerWrap, {borderBottomColor: tokens.hairline, backgroundColor: tokens.canvas}]}>
        <View style={styles.headerInner}>
          <View style={styles.titleRow}>
            <Text variant="headingMd" numberOfLines={2} style={styles.titleText} accessibilityRole="header">
              {project.name}
            </Text>
            <View style={styles.titleBadges}>
              {project.isBookmarked === true && <Icon name="star" size={14} color={tokens.semanticWarning} />}
              <StatusTag
                label={label(project.status)}
                semantic={projectTagSemantic(project.status, overdue)}
              />
              {health != null && health.semantic !== 'neutral' && health.semantic !== 'info' && (
                <StatusTag label={health.label} semantic={health.semantic} />
              )}
            </View>
          </View>
          {metaParts.length > 0 && (
            <Text variant="bodySm" color={overdue ? 'danger' : 'secondary'} numberOfLines={1}>
              {metaParts.join(' · ')}
            </Text>
          )}
          {pct != null ? (
            <ProgressBar
              compact
              label={progressLabel}
              value={pct}
              max={100}
              valueLabel={`${pct}%`}
              tone={overdue ? 'danger' : project.status === 'COMPLETED' ? 'success' : 'brand'}
            />
          ) : (
            <View style={styles.emptyProgress} accessible accessibilityLabel="Progress not tracked yet">
              <View style={styles.emptyProgressHead}>
                <Text variant="caption" color="muted">
                  Progress
                </Text>
                <Text variant="monoSm" color="muted">
                  Not set
                </Text>
              </View>
              <View style={[styles.emptyTrack, {backgroundColor: tokens.chartTrack}]} />
            </View>
          )}
          {canAddTask && (
            <View style={styles.headerActions}>
              <Button label="Add task" icon="plus" size="sm" variant="secondary" disabled={!online} onPress={() => setAddingTask(true)} accessibilityLabel={`Add a task to ${project.name}`} />
            </View>
          )}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="tablist"
          contentContainerStyle={styles.tabs}
          style={styles.tabScroll}
        >
          {visibleTabs.map(t => {
            const active = activeTab === t.value;
            const unread = t.value === 'discussion' ? (project.counts?.unreadComments ?? 0) : 0;
            const pillLabel = unread > 0 ? `${t.label} (${unread})` : t.label;
            return (
              <Pressable
                key={t.value}
                onPress={() => setTab(t.value)}
                accessibilityRole="tab"
                accessibilityState={{selected: active}}
                accessibilityLabel={pillLabel}
                hitSlop={4}
                style={[
                  styles.tabPill,
                  {
                    backgroundColor: active ? tokens.brandFill : tokens.surfaceSecondary,
                  },
                ]}
              >
                <Text variant="labelSm" color={active ? 'onBrand' : 'secondary'}>
                  {pillLabel}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      {activeTab === 'overview' && <OverviewTab scope={scope} project={project} onChanged={reread} onGone={() => navigation.goBack()} onOpenProject={id => navigation.push('ProjectDetail', {projectId: id, workspaceId: scope.workspaceId})} />}
      {activeTab === 'tasks' && <StructureTab scope={scope} project={project} perms={perms} onOpenTask={taskId => navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId})} />}
      {activeTab === 'milestones' && <MilestonesTab scope={scope} project={project} perms={perms} />}
      {activeTab === 'people' && <PeopleTab scope={scope} project={project} perms={perms} onAccessChanged={reread} />}
      {activeTab === 'files' && <FilesTab scope={scope} project={project} perms={perms} />}
      {activeTab === 'discussion' && <DiscussionTab scope={scope} project={project} perms={perms} refreshTick={commentsTick} onRead={reread} />}
      {activeTab === 'activity' && <ActivityReportsTab scope={scope} project={project} perms={perms} />}
      {addingTask && (
        <CreateTaskSheet
          scope={scope}
          visible
          parent={{kind: 'project', id: project.id}}
          defaultProjectId={project.id}
          onClose={() => setAddingTask(false)}
          onCreated={() => {
            setAddingTask(false);
            reread();
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  skeletonHeader: {padding: spacing.base, gap: spacing.sm},
  headerWrap: {borderBottomWidth: hairlineWidth},
  headerInner: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', paddingHorizontal: spacing.base, paddingTop: spacing.md, paddingBottom: spacing.xs, gap: spacing.xs},
  titleRow: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  titleText: {flex: 1, minWidth: 0},
  headerActions: {flexDirection: 'row', justifyContent: 'flex-start'},
  titleBadges: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingTop: 2},
  emptyProgress: {gap: 4, paddingTop: 2},
  emptyProgressHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  emptyTrack: {height: 6, borderRadius: 3},
  tabScroll: {flexGrow: 0, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  tabs: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  tabPill: {minHeight: 38, paddingHorizontal: spacing.md, borderRadius: radius.full, justifyContent: 'center', alignItems: 'center'},
});
