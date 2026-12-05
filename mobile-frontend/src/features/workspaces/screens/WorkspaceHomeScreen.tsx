import {useNavigation} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useMemo, useSyncExternalStore} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {CountBadge} from '../../../design/components/Badge';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {ActionCenterPanel} from '../../daily/screens/ActionCenterPanel';
import {HomeDashboard, type HomeNavigation} from '../../dashboards/components/HomeDashboard';
import {useHomeDashboard} from '../../dashboards/useHomeDashboard';
import {useTrackingSnapshot} from '../../location-intel/useLocationTracking';
import {AnnouncementsCard} from '../../notifications/AnnouncementsCard';
import {notificationCenter} from '../../notifications/notificationCenter';
import {ChecklistCard} from '../../onboarding/ChecklistCard';
import {useScope, useShellState} from '../index';

import {scopeKindLabel} from './WorkspaceHeaderTitle';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'WorkspaceHome'>;

/**
 * Workspace home: the personal / manager dashboard (Part 9) followed by the
 * "More" list of every feature this person may open. Tabs are unchanged.
 */
export function WorkspaceHomeScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const rootNavigation = useNavigation();
  const scope = useScope();
  const state = useShellState();
  const home = useHomeDashboard(scope);
  const canSeeSent = useCapability('invitations.sent');
  const canInvite = useCapability('invitations.create');
  const canApprovals = useCapability('approvals.read');
  const canAutomations = useCapability('automations.read');
  const canIdeas = useCapability('ideas.read');
  const canAiUse = useCapability('ai.use');
  const canAiRead = useCapability('ai.read');
  const canWorkload = useCapability('workload.read') === 'allowed';
  const canProjects = useCapability('projects.read') === 'allowed';
  const canAttendance = useCapability('attendance.view') === 'allowed';
  const canTeamAttendance = useCapability('attendance.team') === 'allowed';
  const canLeave = useCapability('leave.view') === 'allowed';
  const canHrms = useCapability('hrms.view') === 'allowed';
  const canHrmsDirectory = useCapability('hrms.directory') === 'allowed';
  const canHrmsOrg = useCapability('hrms.org') === 'allowed';
  const canHrmsDocs = useCapability('hrms.documents') === 'allowed';
  const canDashboard = useCapability('dashboard.read') === 'allowed';
  const canSearch = useCapability('search.read') === 'allowed';
  const canActivity = useCapability('activity.feed') === 'allowed';
  const unread = useSyncExternalStore(l => notificationCenter.subscribe(l), notificationCenter.getState);
  const canLeaveApprove = useCapability('leave.approve') === 'allowed';
  const canLeaveReject = useCapability('leave.reject') === 'allowed';
  const canReports = useCapability('reports.access') === 'allowed';
  const canMyTracking = useCapability('locationIntel.self') === 'allowed';
  const canTeamLocation = useCapability('locationIntel.live') === 'allowed';
  // The tracking engine learns from the server whether the module is on; hide the entries when it is not
  const tracking = useTrackingSnapshot(scope);
  const showLocation = canMyTracking && tracking.reason !== 'MODULE_OFF';
  const received = state.phase === 'ready' ? state.snapshot.pendingInvitations.length : 0;
  const displayName = state.phase === 'ready' ? state.snapshot.displayName : null;
  const ws = state.phase === 'ready' ? state.snapshot.workspaces.find(w => w.id === scope.workspaceId) : undefined;
  // `enabledModules` from /me/context: when the server lists modules, hide disabled ones (it refuses them anyway).
  const moduleOn = (key: string): boolean => ws?.enabledModules == null || ws.enabledModules.includes(key);

  const nav: HomeNavigation = useMemo(
    () => ({
      openTasks: () => rootNavigation.navigate('Tenant', {screen: 'TasksTab', params: {screen: 'TasksHome'}}),
      openTask: (taskId: string) => navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId}),
      openApprovals: () => rootNavigation.navigate('Tenant', {screen: 'ApprovalsTab', params: {screen: 'ApprovalsInbox'}}),
      openApproval: (approvalId: string) =>
        rootNavigation.navigate('Tenant', {
          screen: 'ApprovalsTab',
          params: {screen: 'ApprovalDetail', params: {approvalId, workspaceId: scope.workspaceId}},
        }),
      openAttendance: () => navigation.navigate('Attendance'),
      openTeamAttendance: () => navigation.navigate('TeamAttendance'),
      openWorkload: () => navigation.navigate('Workload'),
      openAnalytics: () => navigation.navigate('Analytics'),
    }),
    [navigation, rootNavigation, scope.workspaceId],
  );

  const showAttendance = canAttendance && moduleOn('attendance');
  const showLeave = canLeave && moduleOn('leave');
  const showHrms = canHrms && moduleOn('hrms');

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={home.refreshing} onRefresh={home.refreshAll} tintColor={tokens.textMuted} />}
    >
      <HomeDashboard scope={scope} home={home} nav={nav} displayName={displayName} />

      <AnnouncementsCard />
      <ChecklistCard scope={scope} />
      {canDashboard && <ActionCenterPanel scope={scope} compact />}

      <View style={styles.menu}>
        <ListGroup title="Today">
          <ListRow
            icon="bell"
            title="Inbox"
            subtitle={unread.at == null ? 'Notifications' : `${unread.byWorkspace[scope.workspaceId] ?? 0} unread here · ${unread.total} in all workspaces`}
            trailing={<CountBadge count={unread.byWorkspace[scope.workspaceId] ?? 0} />}
            accessibilityLabel={`Inbox, ${unread.byWorkspace[scope.workspaceId] ?? 0} unread`}
            showChevron
            onPress={() => navigation.navigate('Inbox')}
          />
          {canSearch && <ListRow icon="search" title="Search" subtitle={`Tasks, projects, people and files in ${scope.workspaceName}`} showChevron onPress={() => navigation.navigate('Search')} />}
          <ListRow icon="check" title="My Work" subtitle="Your tasks across every workspace" showChevron onPress={() => navigation.navigate('MyWork')} />
          {canDashboard && <ListRow icon="board" title="Dashboard" subtitle="Workspace overview and your layout" showChevron onPress={() => navigation.navigate('Dashboard')} />}
          {canActivity && <ListRow icon="clock" title="Activity" subtitle="What changed, with filters and export" showChevron onPress={() => navigation.navigate('ActivityFeed')} />}
          <ListRow icon="filter" title="Notification settings" subtitle="What reaches you, quiet hours and push" showChevron onPress={() => navigation.navigate('NotificationSettings')} />
        </ListGroup>

        {(canApprovals === 'allowed' || canAutomations === 'allowed' || canIdeas === 'allowed' || canAiUse === 'allowed' || canAiRead === 'allowed') && (
          <ListGroup title="More">
            {canApprovals === 'allowed' && (
              <ListRow icon="check" title="Approvals" subtitle="Review pending decisions and audit trail" showChevron onPress={() => rootNavigation.navigate('Tenant', {screen: 'ApprovalsTab'})} />
            )}
            {canAutomations === 'allowed' && (
              <ListRow icon="list" title="Automations" subtitle="Rules, dry-run simulations and executions" showChevron onPress={() => navigation.navigate('AutomationsHome')} />
            )}
            {canIdeas === 'allowed' && (
              <ListRow icon="plus" title="Ideas" subtitle="Capture ideas and convert them into tasks" showChevron onPress={() => rootNavigation.navigate('Tenant', {screen: 'IdeasTab'})} />
            )}
            {(canAiUse === 'allowed' || canAiRead === 'allowed') && (
              <ListRow icon="mic" title="AI assistant" subtitle="Voice-to-task drafting, text assist and usage limits" showChevron onPress={() => navigation.navigate('AiAssistant')} />
            )}
          </ListGroup>
        )}

        {canProjects && (
          <ListGroup title="Work">
            <ListRow icon="folder" title="Projects" subtitle="Portfolio, structure, milestones and people" showChevron onPress={() => navigation.navigate('Projects')} />
          </ListGroup>
        )}

        <ListGroup title="Insights">
          {/* Personal analytics needs only a session; team views are permission-gated inside. */}
          <ListRow icon="chart" title="Analytics" subtitle="Personal, project and team figures" showChevron onPress={() => navigation.navigate('Analytics')} />
          {canWorkload && <ListRow icon="user" title="Team workload" subtitle="Open tasks and capacity per person" showChevron onPress={() => navigation.navigate('Workload')} />}
          {canReports && moduleOn('reports') && <ListRow icon="list" title="Reports" subtitle="Generate, view and share reports" showChevron onPress={() => navigation.navigate('Reports')} />}
        </ListGroup>

        {showLocation && (
          <ListGroup title="Location">
            <ListRow icon="pin" title="My location tracking" subtitle="Status, policy, disclosure and what was recorded" showChevron onPress={() => navigation.navigate('MyTracking')} />
            {canTeamLocation && <ListRow icon="user" title="Team locations" subtitle="Who is moving, still, offline or paused" showChevron onPress={() => navigation.navigate('TeamLocation')} />}
          </ListGroup>
        )}

        {(showAttendance || showLeave) && (
          <ListGroup title="Attendance & leave">
            {showAttendance && <ListRow icon="clock" title="Attendance" subtitle="Check in, check out and history" showChevron onPress={() => navigation.navigate('Attendance')} />}
            {showAttendance && canTeamAttendance && (
              <ListRow icon="user" title="Team attendance" subtitle="Who is present, late or on leave" showChevron onPress={() => navigation.navigate('TeamAttendance')} />
            )}
            {showLeave && <ListRow icon="calendar" title="Leave" subtitle="Apply for leave and track requests" showChevron onPress={() => navigation.navigate('Leave')} />}
            {showLeave && (canLeaveApprove || canLeaveReject) && (
              <ListRow icon="check" title="Leave approvals" subtitle="Approve or reject pending requests" showChevron onPress={() => navigation.navigate('LeaveApprovals')} />
            )}
          </ListGroup>
        )}

        {showHrms && (
          <ListGroup title="HRMS">
            <ListRow icon="board" title="HRMS dashboard" subtitle="Workforce overview, seats and compliance" showChevron onPress={() => navigation.navigate('HrmsHome')} />
            {canHrmsDirectory && <ListRow icon="user" title="People directory" subtitle="Employee profiles, statuses and managers" showChevron onPress={() => navigation.navigate('HrmsDirectory')} />}
            {canHrmsOrg && <ListRow icon="list" title="Organization chart" subtitle="Reporting lines and departments" showChevron onPress={() => navigation.navigate('HrmsOrgChart')} />}
            {canHrmsDocs && <ListRow icon="folder" title="Employee documents" subtitle="Contracts, expiry tracking and acknowledgments" showChevron onPress={() => navigation.navigate('HrmsDocuments')} />}
          </ListGroup>
        )}

        <ListGroup title="Workspace">
          <ListRow title={scope.workspaceName} subtitle={scopeKindLabel(scope)} />
          <ListRow title="Your role" meta={scope.roleName ?? (scope.isOwner ? 'Owner' : '—')} />
          <ListRow title="Switch workspace" showChevron onPress={() => rootNavigation.navigate('WorkspaceSwitcher')} />
        </ListGroup>

        <ListGroup title="Invitations">
          <ListRow
            icon="inbox"
            title="Received"
            meta={String(received)}
            showChevron
            accessibilityLabel={`Received invitations, ${received}`}
            onPress={() => navigation.navigate('Invitations', {initialTab: 'received'})}
          />
          {canSeeSent === 'allowed' && <ListRow title="Sent from this workspace" showChevron onPress={() => navigation.navigate('Invitations', {initialTab: 'sent'})} />}
          {canInvite === 'allowed' && <ListRow icon="plus" title="Invite someone" showChevron onPress={() => navigation.navigate('InviteCreate')} />}
        </ListGroup>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  menu: {paddingHorizontal: spacing.base, paddingTop: spacing.lg, gap: spacing.lg, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
});
