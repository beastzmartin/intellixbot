import {useNavigation} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useMemo, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon, type IconName} from '../../../design/components/Icon';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {ActionCenterPanel} from '../../daily/screens/ActionCenterPanel';
import {HomeDashboard, type HomeNavigation} from '../../dashboards/components/HomeDashboard';
import {useHomeDashboard} from '../../dashboards/useHomeDashboard';
import {useTrackingSnapshot} from '../../location-intel/useLocationTracking';
import {AnnouncementsCard} from '../../notifications/AnnouncementsCard';
import {ChecklistCard} from '../../onboarding/ChecklistCard';
import {useScope, useShellState, workspaceContext, type AppModule} from '../index';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'WorkspaceHome'>;

interface QuickTile {
  key: string;
  label: string;
  icon: IconName;
  onPress: () => void;
}

/**
 * Workspace home redesigned around clear progressive disclosure:
 *  1) Personalized header + summary strip (HomeDashboard)
 *  2) Hero TodayAttendanceCard (HomeDashboard)
 *  3) Needs You (ActionCenterPanel compact max 3 + See all)
 *  4) Quick Access Grid (2x3 / 3-column tiles)
 *  5) "More dashboard insights" & categorized "More workspace tools"
 */
export function WorkspaceHomeScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const rootNavigation = useNavigation();
  const scope = useScope();
  const state = useShellState();
  const home = useHomeDashboard(scope);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);

  const canTasks = useCapability('tasks.read', scope) === 'allowed';
  const canIdeas = useCapability('ideas.read', scope) === 'allowed';
  const canDirPeople = useCapability('directory.people', scope) === 'allowed';
  const canDirDepts = useCapability('directory.departments', scope) === 'allowed';
  const canDirTeams = useCapability('directory.teams', scope) === 'allowed';
  const canDirectory = canDirPeople || canDirDepts || canDirTeams;
  const canSeeSent = useCapability('invitations.sent', scope) === 'allowed';
  const canInvite = useCapability('invitations.create', scope) === 'allowed';
  const canAiUse = useCapability('ai.use', scope) === 'allowed';
  const canAiRead = useCapability('ai.read', scope) === 'allowed';
  const canWorkload = useCapability('workload.read', scope) === 'allowed';
  const canProjects = useCapability('projects.read', scope) === 'allowed';
  const canApprovals = useCapability('approvals.read', scope) === 'allowed';
  const canAttendance = useCapability('attendance.view', scope) === 'allowed';
  const canTeamAttendance = useCapability('attendance.team', scope) === 'allowed';
  const canLeave = useCapability('leave.view', scope) === 'allowed';
  const canHrms = useCapability('hrms.view', scope) === 'allowed';
  const canHrmsDirectory = useCapability('hrms.directory', scope) === 'allowed';
  const canHrmsOrg = useCapability('hrms.org', scope) === 'allowed';
  const canHrmsDocs = useCapability('hrms.documents', scope) === 'allowed';
  const canHrmsLeave = useCapability('hrms.leave', scope) === 'allowed';
  const canHrmsShifts = useCapability('hrms.shifts', scope) === 'allowed';
  const canHrmsPayslips = useCapability('hrms.payslipsSelf', scope) === 'allowed';
  const canDashboard = useCapability('dashboard.read', scope) === 'allowed';
  const canViews = useCapability('views.read', scope) === 'allowed';
  const canActivity = useCapability('activity.feed', scope) === 'allowed';
  const canLeaveApprove = useCapability('leave.approve', scope) === 'allowed';
  const canLeaveReject = useCapability('leave.reject', scope) === 'allowed';
  const canReports = useCapability('reports.access', scope) === 'allowed';
  const canMyTracking = useCapability('locationIntel.self', scope) === 'allowed';
  const canTeamLocation = useCapability('locationIntel.live', scope) === 'allowed';
  const canAnalyticsGrant = useCapability('analytics.read', scope) === 'allowed';
  const isGuest = (scope.memberType ?? '').toUpperCase() === 'GUEST';
  const canAnalytics = !isGuest && (scope.isPersonal || canAnalyticsGrant);
  const canBilling = !isGuest && (scope.isPersonal || scope.grants.has('billing.view') || scope.grants.has('billing.manage'));

  const tracking = useTrackingSnapshot(scope);
  const showLocation = canMyTracking && tracking.reason !== 'MODULE_OFF';
  const received = state.phase === 'ready' ? state.snapshot.pendingInvitations.length : 0;
  const displayName = state.phase === 'ready' ? state.snapshot.displayName : null;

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
      openDashboard: () => navigation.navigate('Dashboard'),
    }),
    [navigation, rootNavigation, scope.workspaceId],
  );

  const showAttendance = canAttendance || canTeamAttendance;
  const showLeave = canLeave;
  const showHrms =
    canHrms ||
    canHrmsDirectory ||
    canHrmsOrg ||
    canHrmsDocs ||
    canHrmsLeave ||
    canHrmsShifts ||
    canHrmsPayslips;

  const availableModules = useMemo<Array<{key: AppModule; label: string; icon: IconName}>>(() => {
    const mods: Array<{key: AppModule; label: string; icon: IconName}> = [
      {key: 'tasks', label: 'Tasks', icon: 'check-circle'},
    ];
    if (showAttendance || showLeave) {
      mods.push({key: 'attendance', label: 'Attendance', icon: 'clock'});
    }
    if (showHrms) {
      mods.push({key: 'hrms', label: 'HRMS', icon: 'briefcase'});
    }
    return mods;
  }, [showAttendance, showLeave, showHrms]);

  const activeModule: AppModule =
    scope.activeModule === 'attendance' && (showAttendance || showLeave)
      ? 'attendance'
      : scope.activeModule === 'hrms' && showHrms
        ? 'hrms'
        : 'tasks';

  const hrmsLandingScreen = canHrms
    ? ('HrmsHome' as const)
    : canHrmsDirectory
      ? ('HrmsDirectory' as const)
      : canHrmsLeave
        ? ('HrmsLeave' as const)
        : canHrmsShifts
          ? ('HrmsShifts' as const)
          : canHrmsPayslips
            ? ('HrmsPayslips' as const)
            : canHrmsOrg
              ? ('HrmsOrgChart' as const)
              : ('HrmsDocuments' as const);

  const quickTiles: QuickTile[] = [];
  if (activeModule === 'attendance') {
    if (canAttendance) {
      quickTiles.push({key: 'attendance', label: 'Daily log', icon: 'clock', onPress: nav.openAttendance});
    }
    if (canTeamAttendance) {
      quickTiles.push({key: 'team-attendance', label: 'Team ops', icon: 'users', onPress: nav.openTeamAttendance});
    }
    if (showLeave || canHrmsLeave) {
      quickTiles.push({
        key: 'leave',
        label: 'Leave',
        icon: 'calendar',
        onPress: () => navigation.navigate(canHrmsLeave ? 'HrmsLeave' : 'Leave'),
      });
    }
    if (canLeaveApprove || canLeaveReject) {
      quickTiles.push({
        key: 'leave-approvals',
        label: 'Approvals',
        icon: 'check',
        onPress: () => navigation.navigate('LeaveApprovals'),
      });
    }
    if (canHrmsShifts) {
      quickTiles.push({
        key: 'shifts',
        label: 'Shifts',
        icon: 'calendar',
        onPress: () => navigation.navigate('HrmsShifts'),
      });
    }
    if (canTasks) {
      quickTiles.push({key: 'tasks', label: 'Tasks', icon: 'check-circle', onPress: nav.openTasks});
    }
  } else if (activeModule === 'hrms') {
    if (canHrms) {
      quickTiles.push({key: 'hrms-hub', label: 'HRMS hub', icon: 'briefcase', onPress: () => navigation.navigate('HrmsHome')});
    }
    if (canHrmsDirectory) {
      quickTiles.push({key: 'hrms-dir', label: 'Directory', icon: 'users', onPress: () => navigation.navigate('HrmsDirectory')});
    }
    if (canHrmsLeave) {
      quickTiles.push({key: 'hrms-leave', label: 'Leave', icon: 'calendar', onPress: () => navigation.navigate('HrmsLeave')});
    }
    if (canHrmsShifts) {
      quickTiles.push({key: 'hrms-shifts', label: 'Roster', icon: 'clock', onPress: () => navigation.navigate('HrmsShifts')});
    }
    if (canHrmsPayslips) {
      quickTiles.push({key: 'hrms-payslips', label: 'Payslips', icon: 'file-text', onPress: () => navigation.navigate('HrmsPayslips')});
    }
    if (canHrmsDocs) {
      quickTiles.push({key: 'hrms-docs', label: 'Documents', icon: 'folder', onPress: () => navigation.navigate('HrmsDocuments')});
    }
  } else {
    if (canTasks) {
      quickTiles.push({
        key: 'tasks',
        label: 'Tasks',
        icon: 'check-circle',
        onPress: nav.openTasks,
      });
    }
    if (canProjects) {
      quickTiles.push({
        key: 'projects',
        label: 'Projects',
        icon: 'folder',
        onPress: () => navigation.navigate('Projects'),
      });
    }
    if (canApprovals) {
      quickTiles.push({
        key: 'approvals',
        label: 'Approvals',
        icon: 'check',
        onPress: nav.openApprovals,
      });
    }
    if (showHrms || showLeave) {
      quickTiles.push({
        key: 'hrms',
        label: showHrms ? 'Leave & HRMS' : 'Leave',
        icon: 'briefcase',
        onPress: () => navigation.navigate(showHrms ? hrmsLandingScreen : 'Leave'),
      });
    }
    if (showAttendance) {
      quickTiles.push({
        key: 'attendance',
        label: 'Attendance',
        icon: 'clock',
        onPress: canAttendance ? nav.openAttendance : nav.openTeamAttendance,
      });
    }
    if (canIdeas) {
      quickTiles.push({
        key: 'ideas',
        label: 'Ideas',
        icon: 'sparkles',
        onPress: () => rootNavigation.navigate('Tenant', {screen: 'IdeasTab', params: {screen: 'IdeasHome'}}),
      });
    }
    if (canDirectory || (showHrms && canHrmsDirectory)) {
      quickTiles.push({
        key: 'team',
        label: 'Team',
        icon: 'users',
        onPress: () => {
          if (canDirectory) {
            rootNavigation.navigate('Tenant', {screen: 'DirectoryTab', params: {screen: 'DirectoryHome'}});
          } else {
            navigation.navigate('HrmsDirectory');
          }
        },
      });
    }
  }

  const middleSlot = (
    <View style={styles.sectionBlock}>
      <AnnouncementsCard />
      <ChecklistCard scope={scope} />

      <View style={styles.paddedSection}>
        {availableModules.length > 1 && (
          <View
            style={[styles.moduleBar, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}
            accessibilityRole="tablist"
            accessibilityLabel="Workspace modules"
          >
            {availableModules.map(mod => {
              const selected = activeModule === mod.key;
              return (
                <Pressable
                  key={mod.key}
                  onPress={() => workspaceContext.setActiveModule(mod.key)}
                  accessibilityRole="tab"
                  accessibilityState={{selected}}
                  accessibilityLabel={`${mod.label} module`}
                  style={({pressed}) => [
                    styles.modulePill,
                    selected
                      ? {backgroundColor: tokens.brandSubtle}
                      : pressed
                        ? {backgroundColor: tokens.surfacePressed}
                        : null,
                  ]}
                >
                  <Icon
                    name={mod.icon}
                    size={16}
                    color={selected ? tokens.brandPrimary : tokens.textSecondary}
                  />
                  <Text
                    variant="labelSm"
                    color={selected ? 'primary' : 'secondary'}
                    style={selected ? {color: tokens.brandPrimary} : undefined}
                  >
                    {mod.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {canDashboard && (
          <ActionCenterPanel
            scope={scope}
            compact
            onSeeAll={() => navigation.navigate('Dashboard')}
          />
        )}

        {quickTiles.length > 0 && (
          <View style={styles.quickSection}>
            <Text variant="labelSm" color="secondary" accessibilityRole="header" style={styles.quickHeading}>
              Quick access
            </Text>
            <View style={styles.quickGrid}>
              {quickTiles.map(tile => (
                <Pressable
                  key={tile.key}
                  onPress={tile.onPress}
                  accessibilityRole="button"
                  accessibilityLabel={tile.label}
                  style={({pressed}) => [
                    styles.quickTile,
                    {
                      backgroundColor: pressed ? tokens.surfacePressed : tokens.surface,
                      borderColor: tokens.hairline,
                    },
                  ]}
                >
                  <View style={[styles.tileIconBox, {backgroundColor: tokens.brandSubtle}]}>
                    <Icon name={tile.icon} color={tokens.brandPrimary} size={20} />
                  </View>
                  <Text variant="labelSm" color="primary" numberOfLines={2} style={styles.tileLabel}>
                    {tile.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </View>
    </View>
  );

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={home.refreshing} onRefresh={home.refreshAll} tintColor={tokens.brandPrimary} />}
    >
      <View style={styles.column}>
        <HomeDashboard scope={scope} home={home} nav={nav} displayName={displayName} middleSlot={middleSlot} />

        <View style={styles.toolsWrap}>
          <MoreOptionsToggle
            label="More workspace tools"
            summary="Analytics, workload, reports, tracking, views & workspace management"
            icon="layers"
            expanded={moreToolsOpen}
            onToggle={() => setMoreToolsOpen(v => !v)}
          >
            <View style={styles.toolsList}>
              <ListGroup title="Productivity & views">
                <ListRow
                  icon="check"
                  title="My Work"
                  subtitle="Your tasks across every workspace"
                  showChevron
                  onPress={() => navigation.navigate('MyWork')}
                />
                {canDashboard && (
                  <ListRow
                    icon="board"
                    title="Dashboard"
                    subtitle="Full workspace overview and layout"
                    showChevron
                    onPress={() => navigation.navigate('Dashboard')}
                  />
                )}
                {canViews && (
                  <ListRow
                    icon="layers"
                    title="Custom views"
                    subtitle="Saved filters and task presets"
                    showChevron
                    onPress={() => rootNavigation.navigate('Tenant', {screen: 'TasksTab', params: {screen: 'SavedViews'}})}
                  />
                )}
                {(canAiUse || canAiRead) && (
                  <ListRow
                    icon="sparkles"
                    title="AI assistant"
                    subtitle="Voice-to-task drafting, text assist and usage"
                    showChevron
                    onPress={() => navigation.navigate('AiAssistant')}
                  />
                )}
                {canActivity && (
                  <ListRow
                    icon="activity"
                    title="Activity feed"
                    subtitle="What changed, with filters and export"
                    showChevron
                    onPress={() => navigation.navigate('ActivityFeed')}
                  />
                )}
              </ListGroup>

              {(canAnalytics || canWorkload || canReports || (showAttendance && canTeamAttendance) || (showLeave && (canLeaveApprove || canLeaveReject)) || showLocation) && (
                <ListGroup title="Insights & operations">
                  {canAnalytics && (
                    <ListRow
                      icon="chart"
                      title="Analytics"
                      subtitle="Personal, project and team figures"
                      showChevron
                      onPress={() => navigation.navigate('Analytics')}
                    />
                  )}
                  {canWorkload && (
                    <ListRow
                      icon="users"
                      title="Team workload"
                      subtitle="Open tasks and capacity per person"
                      showChevron
                      onPress={() => navigation.navigate('Workload')}
                    />
                  )}
                  {canReports && (
                    <ListRow
                      icon="file-text"
                      title="Reports"
                      subtitle="Generate, view and share reports"
                      showChevron
                      onPress={() => navigation.navigate('Reports')}
                    />
                  )}
                  {showAttendance && canTeamAttendance && (
                    <ListRow
                      icon="clock"
                      title="Team attendance"
                      subtitle="Command center, crew and field roll call"
                      showChevron
                      onPress={() => navigation.navigate('TeamAttendance')}
                    />
                  )}
                  {showLeave && (canLeaveApprove || canLeaveReject) && (
                    <ListRow
                      icon="calendar"
                      title="Leave approvals"
                      subtitle="Review pending leave requests"
                      showChevron
                      onPress={() => navigation.navigate('LeaveApprovals')}
                    />
                  )}
                  {showLocation && (
                    <ListRow
                      icon="pin"
                      title="My location tracking"
                      subtitle="Status, policy and recorded visits"
                      showChevron
                      onPress={() => navigation.navigate('MyTracking')}
                    />
                  )}
                  {showLocation && canTeamLocation && (
                    <ListRow
                      icon="compass"
                      title="Team locations"
                      subtitle="Live status across field members"
                      showChevron
                      onPress={() => navigation.navigate('TeamLocation')}
                    />
                  )}
                </ListGroup>
              )}

              {(showHrms || canDirectory || canBilling || canInvite || canSeeSent || received > 0) && (
                <ListGroup title="People, invitations & workspace">
                  {(canDirectory || (showHrms && canHrmsOrg)) && (
                    <ListRow
                      icon="building"
                      title="Organization chart"
                      subtitle="Reporting lines and departments"
                      showChevron
                      onPress={() => {
                        if (showHrms && canHrmsOrg) {
                          navigation.navigate('HrmsOrgChart');
                        } else {
                          rootNavigation.navigate('Tenant', {screen: 'DirectoryTab', params: {screen: 'OrgChart'}});
                        }
                      }}
                    />
                  )}
                  {showHrms && canHrmsDocs && (
                    <ListRow
                      icon="folder"
                      title="Employee documents"
                      subtitle="Contracts, acknowledgments and expiry"
                      showChevron
                      onPress={() => navigation.navigate('HrmsDocuments')}
                    />
                  )}
                  <ListRow
                    icon="inbox"
                    title="Invitations"
                    subtitle="Received workspace invitations"
                    meta={received > 0 ? String(received) : undefined}
                    showChevron
                    onPress={() => navigation.navigate('Invitations', {initialTab: 'received'})}
                  />
                  {canSeeSent && (
                    <ListRow
                      icon="mail"
                      title="Sent invitations"
                      subtitle="Track pending workspace invites"
                      showChevron
                      onPress={() => navigation.navigate('Invitations', {initialTab: 'sent'})}
                    />
                  )}
                  {canInvite && (
                    <ListRow
                      icon="plus"
                      title="Invite someone"
                      subtitle="Send a member or collaborator invite"
                      showChevron
                      onPress={() => navigation.navigate('InviteCreate')}
                    />
                  )}
                  <ListRow
                    icon="sliders"
                    title="Switch workspace"
                    subtitle="Change active workspace or organize order"
                    showChevron
                    onPress={() => rootNavigation.navigate('WorkspaceSwitcher')}
                  />
                  {canBilling && (
                    <ListRow
                      icon="key"
                      title="Billing & plan"
                      subtitle={scope.isPersonal ? 'Free personal plan' : 'Plan, seats, invoices and AI credits'}
                      showChevron
                      onPress={() => rootNavigation.navigate('TenantAccount', {screen: 'Billing'})}
                    />
                  )}
                </ListGroup>
              )}
            </View>
          </MoreOptionsToggle>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  sectionBlock: {paddingTop: spacing.sm, gap: spacing.lg},
  paddedSection: {paddingHorizontal: spacing.base, gap: spacing.lg},
  moduleBar: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: radius.lg,
    borderWidth: hairlineWidth,
    gap: 4,
  },
  modulePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
  quickSection: {gap: spacing.sm},
  quickHeading: {paddingHorizontal: spacing.xs},
  quickGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  quickTile: {
    width: '31%',
    minWidth: 96,
    flexGrow: 1,
    minHeight: 88,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  tileIconBox: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileLabel: {textAlign: 'center'},
  toolsWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.base},
  toolsList: {gap: spacing.lg, paddingTop: spacing.xs},
});
