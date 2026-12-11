import React, {useEffect, useState} from 'react';
import {Pressable, StyleSheet, Switch, View} from 'react-native';

import {HeroMetricCard} from '../../../components/charts';
import {formatDayKey, formatWorkspaceHeaderClock, serverDayKey} from '../../../components/dates';
import {Panel as BasePanel} from '../../../components/Panel';
import {SyncNotice, formatSyncedAt} from '../../../components/SyncNotice';
import {Timeline} from '../../../components/Timeline';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {attendanceStatusLabel} from '../../attendance/api';
import {TodayAttendanceCard} from '../../attendance/components/TodayAttendanceCard';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  DEFAULT_HOME_SECTIONS,
  effectiveSectionOrder,
  useDashboardPrefs,
  type HomeSectionId,
} from '../useDashboardPrefs';
import type {useHomeDashboard} from '../useHomeDashboard';

import {DashboardWidget} from './DashboardWidget';
import {HeroProgressRing, HeroRingPlaceholder} from './HeroProgressRing';
import {GlanceBody, StatStrip, StatStripSkeleton, TeamWorkloadRows} from './HomeWidgets';

type Home = ReturnType<typeof useHomeDashboard>;

export interface HomeNavigation {
  openTasks: () => void;
  openTask: (taskId: string) => void;
  openApprovals: () => void;
  openApproval: (approvalId: string) => void;
  openAttendance: () => void;
  openTeamAttendance: () => void;
  openWorkload: () => void;
  openAnalytics: () => void;
  openDashboard?: () => void;
  /** HRMS hero targets (DEC-336): HRMS hub, Manager hub, My HR portal. */
  openHrmsHub?: () => void;
  openManagerHub?: () => void;
  openHrmsPortal?: () => void;
}

export function greeting(hour: number): string {
  if (hour < 12) {
    return 'Good morning';
  }
  if (hour < 17) {
    return 'Good afternoon';
  }
  return 'Good evening';
}

/** Every Home block is one quiet, hairline-bordered surface with the same 16pt inset. */
function Panel(props: Omit<React.ComponentProps<typeof BasePanel>, 'quiet'>): React.JSX.Element {
  return <BasePanel quiet {...props} />;
}

/**
 * Personal + manager dashboard on Workspace home.
 * Keeps top-level view clean (Header + Summary Strip + Hero Attendance +
 * middleSlot for Needs You & Quick Access), tucking secondary analytics
 * panels cleanly behind "More dashboard insights".
 */
export function HomeDashboard({
  scope,
  home,
  nav,
  displayName,
  middleSlot,
}: {
  scope: ConfirmedScope;
  home: Home;
  nav: HomeNavigation;
  displayName: string | null;
  middleSlot?: React.ReactNode;
}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const dashPrefs = useDashboardPrefs(scope);
  const [insightsExpanded, setInsightsExpanded] = useState(dashPrefs.prefs.defaultInsightsExpanded);
  const [customOpen, setCustomOpen] = useState(false);

  useEffect(() => {
    setInsightsExpanded(dashPrefs.prefs.defaultInsightsExpanded);
  }, [dashPrefs.prefs.defaultInsightsExpanded]);

  const p = home.personal;
  const s = home.summary;
  const anyStale =
    p.stale || s.stale || home.upcoming.stale || home.approvals.stale || home.commandCenterOverview.stale || home.custom.stale;
  const oldest = [p, s, home.upcoming, home.approvals, home.commandCenterOverview, home.custom]
    .filter(q => q.stale && q.syncedAt != null)
    .map(q => q.syncedAt as number)
    .sort((a, b) => a - b)[0];
  const firstName = displayName?.trim().split(/\s+/)[0] ?? null;
  const team = s.data?.projectWidgets.employeeWorkload ?? [];
  const byStatus = home.teamAttendance.data?.byStatus ?? {};
  const custom = home.custom.data;
  const tz = home.policyAllowances.data?.workspaceTimezone ?? home.commandCenterOverview.data?.selfService?.timezone ?? null;
  const clock = formatWorkspaceHeaderClock(Date.now(), tz);

  const insightSectionsCount = [
    home.can.tasks,
    home.can.approvals,
    home.can.dashboard && s.data != null && home.can.workload,
    home.can.workload && team.length > 0,
    s.data != null && s.data.projectWidgets.departmentProjects.length > 0,
    home.can.teamAttendance,
    s.data != null && s.data.projectWidgets.recentProjectActivity.length > 0,
    custom != null && custom.dashboard.widgets.length > 0,
  ].filter(Boolean).length;

  const ccSummary = home.commandCenterOverview.data?.summary;
  const selfAtt = home.attendance.state;
  const activeMod = scope.activeModule ?? 'tasks';
  const sectionOrder = effectiveSectionOrder(dashPrefs.prefs, activeMod);
  const selfAttValue =
    selfAtt?.kind === 'checked-in'
      ? 'Checked in'
      : selfAtt?.kind === 'checked-out'
        ? 'Checked out'
        : selfAtt?.kind === 'not-checked-in'
          ? 'Not clocked in'
          : selfAtt?.kind === 'recorded'
            ? attendanceStatusLabel(selfAtt.record.status)
            : null;

  const showTasksHero = activeMod !== 'attendance' && activeMod !== 'hrms';
  const heroLoading = showTasksHero
    ? p.status === 'loading' && p.data == null
    : activeMod === 'attendance'
      ? home.can.teamAttendance
        ? home.commandCenterOverview.status === 'loading' && ccSummary == null
        : home.attendance.status === 'loading' && selfAtt == null
      : false;

  const heroProps = (() => {
    if (activeMod === 'attendance') {
      const rate = ccSummary?.attendanceRate;
      const workingCount = ccSummary?.currentlyWorking;
      const attValue = home.can.teamAttendance && ccSummary != null ? `${workingCount} working` : selfAttValue;
      const attSub =
        home.can.teamAttendance && ccSummary != null
          ? `${ccSummary.lateArrivals} late · ${ccSummary.approvedLeave} on leave${rate != null ? ` · ${rate}% present` : ''}`
          : selfAtt != null && selfAtt.kind !== 'not-checked-in'
            ? `${attendanceStatusLabel(selfAtt.record.status)} today`
            : home.attendance.status === 'offline'
              ? 'Offline, and no saved attendance yet'
              : home.attendance.status === 'error'
                ? home.attendance.error ?? 'Attendance couldn’t be loaded'
                : 'Manage your shift and punches';
      return {
        label: 'Attendance command center',
        value: attValue,
        subtitle: attSub,
        badge: null,
        icon: 'clock' as const,
        action: home.can.attendance
          ? {label: 'My attendance', onPress: nav.openAttendance}
          : home.can.teamAttendance
            ? {label: 'Team view', onPress: nav.openTeamAttendance}
            : undefined,
      };
    }
    if (activeMod === 'hrms') {
      // Team figures only for people who may see the team (attendance.team); never a Team attendance link here.
      const teamFigures = home.can.teamAttendance && ccSummary != null ? ccSummary : null;
      if (home.can.hrmsAdmin) {
        return {
          label: 'HRMS Hub',
          value: teamFigures != null ? `${teamFigures.currentlyWorking} working` : 'Workforce overview',
          subtitle:
            teamFigures != null
              ? `${teamFigures.approvedLeave} on leave · ${teamFigures.absentEmployees} absent today`
              : 'People, leave, payroll and HR operations',
          icon: 'briefcase' as const,
          action: nav.openHrmsHub != null ? {label: 'Open HRMS hub', onPress: nav.openHrmsHub} : undefined,
        };
      }
      if (home.can.hrmsManager) {
        return {
          label: 'Manager Hub',
          value: teamFigures != null ? `${teamFigures.currentlyWorking} working` : 'Your team',
          subtitle:
            teamFigures != null
              ? `${teamFigures.approvedLeave} on leave · ${teamFigures.absentEmployees} absent today`
              : 'Leave, workforce and expense approvals',
          icon: 'users' as const,
          action: nav.openManagerHub != null ? {label: 'Open manager hub', onPress: nav.openManagerHub} : undefined,
        };
      }
      return {
        label: 'My HR Portal',
        value: selfAttValue ?? 'Self-service',
        subtitle: 'Leave, payslips, documents and requests',
        icon: 'user' as const,
        action: home.can.hrmsSelfService && nav.openHrmsPortal != null ? {label: 'Open my HR portal', onPress: nav.openHrmsPortal} : undefined,
      };
    }
    // Tasks: one question, "what is still open?". The explanation line says what the number is out of;
    // completion lives in the ring and in Today at a glance, so no figure is repeated here.
    const total = p.data?.totalTasks ?? 0;
    const open = p.data != null ? Math.max(0, p.data.totalTasks - p.data.completedCount) : 0;
    const taskFocus = (() => {
      if (p.data != null) {
        if (total === 0) {
          return {value: 'No tasks', subtitle: 'Nothing is assigned to you in this workspace.'};
        }
        return {
          value: String(open),
          subtitle: open === 0 ? `All ${total} assigned tasks are completed` : `of ${total} assigned to you are still open`,
        };
      }
      if (p.status === 'loading') {
        return {value: null, subtitle: 'Loading your tasks…'};
      }
      if (p.status === 'offline') {
        return {value: null, subtitle: 'Offline, and no saved task figures yet'};
      }
      if (p.status === 'error') {
        return {value: null, subtitle: p.error ?? 'Your task figures couldn’t be loaded'};
      }
      return {value: null, subtitle: 'Open Tasks to see what is assigned to you'};
    })();
    return {
      label: 'Open tasks',
      value: taskFocus.value,
      subtitle: taskFocus.subtitle,
      badge: null,
      icon: 'check-circle' as const,
      action: home.can.tasks ? {label: 'View tasks', onPress: nav.openTasks} : undefined,
    };
  })();

  return (
    <View>
      {/* 1. Personalized Header & Customize Trigger */}
      <View style={styles.hello}>
        <View style={styles.helloTop}>
          <View style={styles.flex}>
            <Text variant="headingMd" accessibilityRole="header">
              {greeting(new Date().getHours())}
              {firstName != null ? `, ${firstName}` : ''}
            </Text>
            <Text variant="bodySm" color="secondary">
              {clock.dateLabel} · {scope.roleName ?? (scope.isOwner ? 'Owner' : 'Member')}
            </Text>
          </View>
          <IconButton
            icon="sliders"
            label="Customize home sections"
            active={dashPrefs.prefs.hidden.length > 0}
            onPress={() => {
              triggerHaptic('selection');
              setCustomOpen(true);
            }}
          />
        </View>
      </View>

      <SyncNotice stale={anyStale} syncedAt={oldest ?? null} offline={!online} />

      <HeroMetricCard
        label={heroProps.label}
        value={heroProps.value}
        subtitle={heroProps.subtitle}
        badge={heroProps.badge}
        icon={heroProps.icon}
        tone="graphite"
        loading={heroLoading}
        trailing={
          showTasksHero ? (
            p.data != null ? (
              <HeroProgressRing done={p.data.completedCount} total={p.data.totalTasks} />
            ) : p.status === 'loading' ? (
              <HeroRingPlaceholder />
            ) : undefined
          ) : undefined
        }
        action={heroProps.action}
      />

      {sectionOrder.map(sectionId => {
        if (dashPrefs.prefs.hidden.includes(sectionId)) {
          return null;
        }
        if (sectionId === 'glance') {
          if (!home.can.personal) {
            return null;
          }
          return (
            <Panel key="glance" title="Today at a glance" action={home.can.tasks ? {label: 'See all', onPress: nav.openTasks} : undefined}>
              <GlanceBody
                personal={p}
                activeProjects={s.data != null ? s.data.metrics.activeProjects : null}
                onOpenTasks={home.can.tasks ? nav.openTasks : undefined}
              />
            </Panel>
          );
        }
        if (sectionId === 'attendance') {
          if (!home.can.attendance) {
            return null;
          }
          return (
            <Panel key="attendance" title="Today’s attendance" action={{label: 'Open', onPress: nav.openAttendance}}>
              <TodayAttendanceCard
                scope={scope}
                today={home.attendance}
                canAct={home.can.checkIn}
                online={online}
                compact
                allowedMethods={home.policyAllowances.data?.effectivePolicy?.allowedMethods ?? undefined}
                policyHints={
                  home.policyAllowances.data?.effectivePolicy != null
                    ? {
                        gpsMode: home.policyAllowances.data.effectivePolicy.gpsMode,
                        qrVerificationMode: home.policyAllowances.data.effectivePolicy.qrVerificationMode,
                        selfieVerificationMode: home.policyAllowances.data.effectivePolicy.selfieVerificationMode,
                        livenessMode: home.policyAllowances.data.effectivePolicy.livenessMode,
                        deviceTrustMode: home.policyAllowances.data.effectivePolicy.deviceTrustMode,
                        networkVerificationMode: home.policyAllowances.data.effectivePolicy.networkVerificationMode,
                        checkOutVerificationPolicy: home.policyAllowances.data.effectivePolicy.checkOutVerificationPolicy,
                        verificationCombinations: home.policyAllowances.data.effectivePolicy.verificationCombinations,
                        checkOutVerificationCombinations:
                          home.policyAllowances.data.effectivePolicy.checkOutVerificationCombinations,
                        allowOfflineCheckIn: home.policyAllowances.data.effectivePolicy.allowOfflineCheckIn,
                        offlineMaxAgeHours: home.policyAllowances.data.effectivePolicy.offlineMaxAgeHours,
                      }
                    : undefined
                }
                selfServiceOverview={home.commandCenterOverview.data?.selfService ?? null}
              />
            </Panel>
          );
        }
        if (sectionId === 'needs_you') {
          return middleSlot != null ? <View key="needs_you">{middleSlot}</View> : null;
        }
        if (insightSectionsCount === 0) {
          return null;
        }
        return (
          <View key="insights" style={styles.insightsWrap}>
            <MoreOptionsToggle
            label="More dashboard insights"
            summary="Upcoming tasks, approvals, team workload, attendance & widgets"
            badgeCount={insightSectionsCount}
            icon="chart"
            expanded={insightsExpanded}
            onToggle={() => setInsightsExpanded(v => !v)}
          >
            <View style={styles.insightsBody}>
              {home.can.tasks && (
                <Panel title="Upcoming tasks" action={{label: 'See all', onPress: nav.openTasks}}>
                  {home.upcoming.data == null ? (
                    home.upcoming.status === 'loading' ? (
                      <SkeletonList rows={3} label="Loading upcoming tasks" />
                    ) : (
                      <Text variant="bodySm" color="muted">
                        {home.upcoming.error ?? 'Couldn’t load upcoming tasks.'}
                      </Text>
                    )
                  ) : home.upcoming.data.length === 0 ? (
                    <Text variant="bodySm" color="muted">
                      Nothing due in the coming days.
                    </Text>
                  ) : (
                    <View style={styles.bleed}>
                      {home.upcoming.data.slice(0, 5).map(t => (
                        <ListRow
                          key={t.id}
                          title={t.title}
                          subtitle={t.project?.name ?? null}
                          meta={t.dueDate != null ? formatDayKey(serverDayKeyLocal(t.dueDate, t.isAllDay === true)) : null}
                          showChevron
                          onPress={() => nav.openTask(t.id)}
                        />
                      ))}
                    </View>
                  )}
                </Panel>
              )}

              {home.can.approvals && (
                <Panel title="Pending approvals" action={{label: 'Open', onPress: nav.openApprovals}}>
                  {home.approvals.data == null ? (
                    home.approvals.status === 'loading' ? (
                      <StatStripSkeleton count={2} />
                    ) : (
                      <Text variant="bodySm" color="muted">
                        {home.approvals.error ?? 'Couldn’t load approvals.'}
                      </Text>
                    )
                  ) : (
                    <StatStrip
                      items={[
                        {key: 'awaiting', label: 'Awaiting you', value: home.approvals.data.metrics.awaitingMyApproval, onPress: nav.openApprovals},
                        {key: 'overdue', label: 'Overdue', value: home.approvals.data.metrics.overdueApprovals, tone: 'danger', onPress: nav.openApprovals},
                      ]}
                    />
                  )}
                </Panel>
              )}

              {home.can.dashboard && s.data != null && home.can.workload && (
                <Panel title="Team task summary" action={{label: 'Analytics', onPress: nav.openAnalytics}}>
                  <StatStrip
                    items={[
                      {key: 'open', label: 'Open', value: s.data.metrics.activeTasks},
                      {key: 'overdue', label: 'Overdue', value: s.data.metrics.overdueTasks, tone: 'danger'},
                      {key: 'done', label: 'Completed', value: `${s.data.metrics.completionRate}%`},
                    ]}
                  />
                  <Text variant="caption" color="secondary" style={styles.tabular}>
                    {s.data.metrics.completedTasks} tasks completed across the workspace
                  </Text>
                </Panel>
              )}

              {home.can.workload && team.length > 0 && (
                <Panel title="Team workload" action={{label: 'See all', onPress: nav.openWorkload}}>
                  <TeamWorkloadRows members={[...team].sort((a, b) => b.activeTasks - a.activeTasks).slice(0, 5)} />
                </Panel>
              )}

              {s.data != null && s.data.projectWidgets.departmentProjects.length > 0 && (
                <Panel title="Department overview">
                  <View style={styles.bleed}>
                    {s.data.projectWidgets.departmentProjects.map(d => (
                      <ListRow key={d.id} title={d.name} meta={`${d.memberCount} people · ${d.projectCount} projects`} />
                    ))}
                  </View>
                </Panel>
              )}

              {home.can.teamAttendance && (
                <Panel title="Team attendance today" action={{label: 'Command Center', onPress: nav.openTeamAttendance}}>
                  {home.commandCenterOverview.data != null ? (
                    <>
                      <StatStrip
                        items={[
                          {key: 'working', label: 'Working', value: home.commandCenterOverview.data.summary.currentlyWorking, onPress: nav.openTeamAttendance},
                          {key: 'break', label: 'On break', value: home.commandCenterOverview.data.summary.employeesOnBreak, onPress: nav.openTeamAttendance},
                          {key: 'late', label: 'Late', value: home.commandCenterOverview.data.summary.lateArrivals, tone: 'warning', onPress: nav.openTeamAttendance},
                          {key: 'remote', label: 'Remote / WFH', value: home.commandCenterOverview.data.summary.remoteAndWfhEmployees, onPress: nav.openTeamAttendance},
                        ]}
                      />
                      <Text variant="caption" color="secondary" style={styles.tabular}>
                        Attendance rate{' '}
                        {home.commandCenterOverview.data.summary.attendanceRate != null
                          ? `${home.commandCenterOverview.data.summary.attendanceRate}%`
                          : 'not available'}{' '}
                        · Absent {home.commandCenterOverview.data.summary.absentEmployees} · On leave{' '}
                        {home.commandCenterOverview.data.summary.approvedLeave}
                      </Text>
                    </>
                  ) : home.teamAttendance.data == null ? (
                    home.teamAttendance.status === 'loading' ? (
                      <StatStripSkeleton count={4} />
                    ) : (
                      <Text variant="bodySm" color="muted">
                        {home.teamAttendance.error ?? 'Couldn’t load team attendance.'}
                      </Text>
                    )
                  ) : (
                    <>
                      <StatStrip
                        items={['PRESENT', 'LATE', 'ON_LEAVE', 'ABSENT'].map(k => ({
                          key: k,
                          label: attendanceStatusLabel(k),
                          value: byStatus[k] ?? 0,
                          onPress: nav.openTeamAttendance,
                        }))}
                      />
                      <Text variant="caption" color="secondary">
                        Counts of attendance records for today. People with no record yet are not counted.
                      </Text>
                    </>
                  )}
                </Panel>
              )}

              {s.data != null && s.data.projectWidgets.recentProjectActivity.length > 0 && (
                <Panel title="Recent activity">
                  <Timeline
                    items={s.data.projectWidgets.recentProjectActivity.slice(0, 6).map(a => ({
                      id: a.id,
                      title: `${a.actor?.displayName ?? 'Someone'} · ${humanize(a.activityType)}`,
                      subtitle: a.project?.name ?? null,
                      timestamp: formatSyncedAt(new Date(a.createdAt).getTime()),
                      actorName: a.actor?.displayName ?? 'Member',
                      actorAvatarUrl: null,
                    }))}
                  />
                </Panel>
              )}

              {custom != null && custom.dashboard.widgets.length > 0 && (
                <Panel title={custom.dashboard.name}>
                  {custom.dashboard.widgets.map(w => (
                    <DashboardWidget
                      key={w.id}
                      type={w.widgetType}
                      title={w.title}
                      data={custom.query.widgetData[w.id]}
                      onOpenApproval={home.can.approvals ? nav.openApproval : undefined}
                    />
                  ))}
                  <Text variant="caption" color="muted">
                    Updated {formatSyncedAt(new Date(custom.query.refreshedAt).getTime())}
                  </Text>
                </Panel>
              )}
            </View>
          </MoreOptionsToggle>
          </View>
        );
      })}

      {dashPrefs.prefs.hidden.length > 0 && (
        <View style={styles.hiddenHintRow}>
          <Text variant="caption" color="muted" style={styles.flex}>
            {String(dashPrefs.prefs.hidden.length)} home section{dashPrefs.prefs.hidden.length === 1 ? '' : 's'} hidden
          </Text>
          <Button label="Customize" size="sm" variant="ghost" onPress={() => setCustomOpen(true)} />
        </View>
      )}

      {customOpen && (
        <Sheet
          title="Customize home"
          subtitle="Show, hide, or reorder your home sections for this workspace"
          onClose={() => setCustomOpen(false)}
          footer={
            <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
              <Button
                label="Reset to default"
                variant="secondary"
                size="md"
                onPress={() => {
                  triggerHaptic('selection');
                  dashPrefs.resetPrefs();
                }}
              />
              {home.can.dashboard && nav.openDashboard != null && (
                <Button
                  label="Workspace widgets"
                  variant="ghost"
                  size="md"
                  icon="board"
                  onPress={() => {
                    setCustomOpen(false);
                    nav.openDashboard?.();
                  }}
                />
              )}
            </View>
          }
        >
          <View style={styles.sheetPad}>
            {sectionOrder.map((id: HomeSectionId, idx: number) => {
              const meta = DEFAULT_HOME_SECTIONS.find(s => s.id === id);
              const visible = !dashPrefs.prefs.hidden.includes(id);
              return (
                <ListRow
                  key={id}
                  title={meta?.label ?? id}
                  subtitle={meta?.description ?? null}
                  trailing={
                    <View style={styles.rowControls}>
                      <IconButton
                        icon="chevron-up"
                        label={`Move ${meta?.label ?? id} up`}
                        disabled={idx === 0}
                        onPress={() => {
                          triggerHaptic('selection');
                          dashPrefs.moveSection(id, -1, sectionOrder);
                        }}
                      />
                      <IconButton
                        icon="chevron-down"
                        label={`Move ${meta?.label ?? id} down`}
                        disabled={idx === sectionOrder.length - 1}
                        onPress={() => {
                          triggerHaptic('selection');
                          dashPrefs.moveSection(id, 1, sectionOrder);
                        }}
                      />
                      <Switch
                        value={visible}
                        onValueChange={() => {
                          triggerHaptic('selection');
                          dashPrefs.toggleVisible(id);
                        }}
                        accessibilityLabel={`Show ${meta?.label ?? id}`}
                        trackColor={{true: tokens.brandFill, false: tokens.borderStrong}}
                      />
                    </View>
                  }
                />
              );
            })}
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{checked: dashPrefs.prefs.defaultInsightsExpanded}}
              accessibilityLabel="Expand dashboard insights by default"
              onPress={() => {
                triggerHaptic('selection');
                dashPrefs.setDefaultInsightsExpanded(!dashPrefs.prefs.defaultInsightsExpanded);
              }}
              style={[styles.prefRow, {borderTopColor: tokens.hairline}]}
            >
              <View style={styles.flex}>
                <Text variant="bodyMd">Expand insights by default</Text>
                <Text variant="caption" color="muted">
                  Show upcoming tasks, approvals & workload on load
                </Text>
              </View>
              <Switch
                value={dashPrefs.prefs.defaultInsightsExpanded}
                onValueChange={v => {
                  triggerHaptic('selection');
                  dashPrefs.setDefaultInsightsExpanded(v);
                }}
                accessibilityLabel="Expand insights by default"
                trackColor={{true: tokens.brandFill, false: tokens.borderStrong}}
              />
            </Pressable>
          </View>
        </Sheet>
      )}
    </View>
  );
}

/** All-day due dates are calendar days (UTC midnight on the server); timed ones use the device day. */
function serverDayKeyLocal(iso: string, allDay: boolean): string | null {
  if (allDay) {
    return serverDayKey(iso);
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** TASK_CREATED -> "task created". */
export function humanize(code: string): string {
  return code.replace(/[_.]+/g, ' ').toLowerCase().trim();
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  hello: {paddingHorizontal: spacing.base, paddingTop: spacing.sm, gap: 2},
  helloTop: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  bleed: {marginHorizontal: -spacing.base},
  tabular: {fontVariant: ['tabular-nums']},
  insightsWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  insightsBody: {marginHorizontal: -spacing.base},
  hiddenHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  sheetPad: {paddingBottom: spacing.md},
  sheetFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderTopWidth: 0.5,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
  },
  rowControls: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderTopWidth: 0.5,
    gap: spacing.sm,
  },
});
