import {useNavigation} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useMemo} from 'react';
import {StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import type {IconName} from '../../../design/components/Icon';
import {ListRow, RowPlacementContext} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {ActionCenterPanel} from '../../daily/screens/ActionCenterPanel';
import {HomeDashboard, type HomeNavigation} from '../../dashboards/components/HomeDashboard';
import {QuickAccessGrid} from '../../dashboards/components/QuickAccessGrid';
import {useHomeDashboard} from '../../dashboards/useHomeDashboard';
import {AnnouncementsCard} from '../../notifications/AnnouncementsCard';
import {ChecklistCard} from '../../onboarding/ChecklistCard';
import {isModuleAvailableForScope, useScope, useShellState, type AppModule} from '../index';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'WorkspaceHome'>;

interface QuickTile {
  key: string;
  label: string;
  icon: IconName;
  onPress: () => void;
}

/**
 * Workspace home (DEC-336): the active module decides the hero and the first section
 * (HomeDashboard); "Needs you" and module quick access sit in the middle slot. Every
 * other tool lives in the More tab, so Home has no "More workspace tools" list and
 * makes no location-tracking request when it mounts.
 */
export function WorkspaceHomeScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const rootNavigation = useNavigation();
  const scope = useScope();
  const state = useShellState();
  const home = useHomeDashboard(scope);

  const canTasks = useCapability('tasks.read', scope) === 'allowed';
  const canIdeas = useCapability('ideas.read', scope) === 'allowed';
  const canDirPeople = useCapability('directory.people', scope) === 'allowed';
  const canDirDepts = useCapability('directory.departments', scope) === 'allowed';
  const canDirTeams = useCapability('directory.teams', scope) === 'allowed';
  const canDirectory = canDirPeople || canDirDepts || (scope.organizationId != null && canDirTeams);
  const canProjects = useCapability('projects.read', scope) === 'allowed';
  const canApprovals = useCapability('approvals.read', scope) === 'allowed';
  const canAttendance = useCapability('attendance.view', scope) === 'allowed';
  const canTeamAttendance = useCapability('attendance.team', scope) === 'allowed';
  const canLeave = useCapability('leave.view', scope) === 'allowed';
  const canLeaveApprove = useCapability('leave.approve', scope) === 'allowed';
  const canLeaveReject = useCapability('leave.reject', scope) === 'allowed';
  const canLeaveDecide = useCapability('leave.decide', scope) === 'allowed' || canLeaveApprove || canLeaveReject;
  const canAttendanceField = useCapability('attendance.field', scope) === 'allowed';
  const canAttendanceOps = useCapability('attendance.ops', scope) === 'allowed';
  const canHrms = useCapability('hrms.view', scope) === 'allowed';
  const canHrmsDirectory = useCapability('hrms.directory', scope) === 'allowed';
  const canHrmsOrg = useCapability('hrms.org', scope) === 'allowed';
  const canHrmsDocs = useCapability('hrms.documents', scope) === 'allowed';
  const canHrmsLeave = useCapability('hrms.leave', scope) === 'allowed';
  const canHrmsShifts = useCapability('hrms.shifts', scope) === 'allowed';
  const canHrmsPayslips = useCapability('hrms.payslipsSelf', scope) === 'allowed';
  const canWorkplace = useCapability('workplace.home', scope) === 'allowed';
  const canDashboard = useCapability('dashboard.read', scope) === 'allowed';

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
      openHrmsHub: () => navigation.navigate('HrmsHome'),
      openManagerHub: () => navigation.navigate('HrmsManagerHub'),
      openHrmsPortal: () => navigation.navigate('HrmsSelfService'),
    }),
    [navigation, rootNavigation, scope.workspaceId],
  );

  const openMore = (): void => rootNavigation.navigate('Tenant', {screen: 'MoreTab', params: {screen: 'MoreHub'}});
  const openDirectory = (): void => {
    if (canDirectory) {
      const segment = canDirPeople ? 'people' : canDirDepts ? 'departments' : 'teams';
      rootNavigation.navigate('Tenant', {screen: 'MoreTab', params: {screen: 'DirectoryHome', params: {segment}}});
    } else {
      navigation.navigate('HrmsDirectory');
    }
  };

  const showHrms = canHrms || canHrmsDirectory || canHrmsOrg || canHrmsDocs || canHrmsLeave || canHrmsShifts || canHrmsPayslips;

  const activeModule: AppModule =
    scope.activeModule != null && isModuleAvailableForScope(scope.activeModule, scope) ? scope.activeModule : 'tasks';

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
    if (canTeamAttendance || canAttendanceOps || canAttendanceField) {
      quickTiles.push({
        key: 'team-attendance',
        label: canTeamAttendance || canAttendanceOps ? 'Team ops' : 'Field ops',
        icon: 'users',
        onPress: () =>
          navigation.navigate('TeamAttendance', {
            initialTab: canTeamAttendance || canAttendanceOps ? 'DAILY' : 'FIELD',
          }),
      });
    }
    if (canLeave || canHrmsLeave) {
      quickTiles.push({key: 'leave', label: 'Leave', icon: 'calendar', onPress: () => navigation.navigate(canHrmsLeave ? 'HrmsLeave' : 'Leave')});
    }
    if (canLeaveDecide) {
      quickTiles.push({key: 'leave-approvals', label: 'Approvals', icon: 'check', onPress: () => navigation.navigate('LeaveApprovals')});
    }
    if (canHrmsShifts) {
      quickTiles.push({key: 'shifts', label: 'Shifts', icon: 'calendar', onPress: () => navigation.navigate('HrmsShifts')});
    }
    if (canTasks) {
      quickTiles.push({key: 'tasks', label: 'Tasks', icon: 'check-circle', onPress: nav.openTasks});
    }
    if (canWorkplace) {
      quickTiles.push({
        key: 'my-workplace',
        label: 'My Workplace',
        icon: 'briefcase',
        onPress: () => navigation.navigate('MyWorkplace'),
      });
    }
  } else if (activeModule === 'hrms') {
    if (canWorkplace) {
      quickTiles.push({
        key: 'my-workplace',
        label: 'My Workplace',
        icon: 'briefcase',
        onPress: () => navigation.navigate('MyWorkplace'),
      });
    }
    if (home.can.hrmsSelfService) {
      quickTiles.push({key: 'hr-portal', label: 'My HR portal', icon: 'user', onPress: () => navigation.navigate('HrmsSelfService')});
    }
    if (home.can.hrmsManager) {
      quickTiles.push({key: 'manager-hub', label: 'Manager hub', icon: 'briefcase', onPress: () => navigation.navigate('HrmsManagerHub')});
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
      quickTiles.push({key: 'tasks', label: 'Tasks', icon: 'check-circle', onPress: nav.openTasks});
    }
    if (canProjects) {
      quickTiles.push({
        key: 'projects',
        label: 'Projects',
        icon: 'folder',
        onPress: () => rootNavigation.navigate('Tenant', {screen: 'ProjectsTab', params: {screen: 'ProjectsHome'}}),
      });
    }
    if (canApprovals) {
      quickTiles.push({key: 'approvals', label: 'Approvals', icon: 'check', onPress: nav.openApprovals});
    }
    if (canWorkplace) {
      quickTiles.push({
        key: 'my-workplace',
        label: 'My Workplace',
        icon: 'briefcase',
        onPress: () => navigation.navigate('MyWorkplace'),
      });
    }
    if (showHrms || canLeave) {
      quickTiles.push({
        key: 'hrms',
        label: showHrms ? 'Leave & HRMS' : 'Leave',
        icon: canWorkplace ? 'users' : 'briefcase',
        onPress: () => navigation.navigate(showHrms ? hrmsLandingScreen : 'Leave'),
      });
    }
    if (canAttendance || canTeamAttendance || canAttendanceField) {
      quickTiles.push({
        key: 'attendance',
        label: 'Attendance',
        icon: 'clock',
        onPress: canAttendance
          ? nav.openAttendance
          : canTeamAttendance
            ? nav.openTeamAttendance
            : () => navigation.navigate('TeamAttendance', {initialTab: 'FIELD'}),
      });
    }
    if (canIdeas) {
      quickTiles.push({
        key: 'ideas',
        label: 'Ideas',
        icon: 'sparkles',
        onPress: () => rootNavigation.navigate('Tenant', {screen: 'MoreTab', params: {screen: 'IdeasHome'}}),
      });
    }
    if (canDirectory || canHrmsDirectory) {
      quickTiles.push({key: 'team', label: 'Team', icon: 'users', onPress: openDirectory});
    }
  }

  // "What needs my attention today?": Needs you first, then shortcuts. Announcements and the
  // onboarding checklist keep their behaviour and sit below as secondary content.
  const middleSlot = (
    <View style={styles.sectionBlock}>
      <View style={styles.paddedSection}>
        {canDashboard && <ActionCenterPanel scope={scope} compact onSeeAll={() => navigation.navigate('Dashboard')} />}
        <QuickAccessGrid tiles={quickTiles} />
      </View>
      <AnnouncementsCard />
      <ChecklistCard scope={scope} />
    </View>
  );

  return (
    <ScreenContainer scroll refreshing={home.refreshing} onRefresh={home.refreshAll} contentContainerStyle={styles.content}>
      <View style={styles.column}>
        <HomeDashboard scope={scope} home={home} nav={nav} displayName={displayName} middleSlot={middleSlot} />
        <View style={styles.moreLink}>
          <View style={[styles.moreCard, {backgroundColor: tokens.canvas, borderColor: tokens.borderDefault}]}>
            <RowPlacementContext.Provider value="grouped">
              <ListRow icon="more" title="All tools" subtitle="Reports, HR, attendance, admin and settings live in More" showChevron onPress={openMore} />
            </RowPlacementContext.Provider>
          </View>
        </View>
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  sectionBlock: {paddingTop: spacing.md, gap: spacing.md},
  paddedSection: {paddingHorizontal: spacing.base, gap: spacing.md},
  moreLink: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  moreCard: {borderRadius: radius.lg, borderWidth: hairlineWidth, overflow: 'hidden'},
});
