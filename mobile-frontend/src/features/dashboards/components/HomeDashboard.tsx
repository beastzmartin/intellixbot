import React, {useEffect, useState} from 'react';
import {Pressable, StyleSheet, Switch, View} from 'react-native';

import {MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {formatDayKey, formatWorkspaceHeaderClock, serverDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice, formatSyncedAt} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonBlock, SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {attendanceStatusLabel} from '../../attendance/api';
import {TodayAttendanceCard} from '../../attendance/components/TodayAttendanceCard';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  DEFAULT_HOME_SECTIONS,
  useDashboardPrefs,
  type HomeSectionId,
} from '../useDashboardPrefs';
import type {useHomeDashboard} from '../useHomeDashboard';

import {DashboardWidget} from './DashboardWidget';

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

function MetricGridSkeleton(): React.JSX.Element {
  return (
    <View style={styles.skeletonGrid}>
      {[0, 1, 2, 3].map(i => (
        <View key={i} style={styles.skeletonCell}>
          <SkeletonBlock width="55%" height={10} />
          <SkeletonBlock width="40%" height={22} />
        </View>
      ))}
    </View>
  );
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
  const anyStale = p.stale || s.stale || home.upcoming.stale || home.approvals.stale;
  const oldest = [p, s, home.upcoming, home.approvals]
    .filter(q => q.stale && q.syncedAt != null)
    .map(q => q.syncedAt as number)
    .sort((a, b) => a - b)[0];
  const firstName = displayName?.trim().split(/\s+/)[0] ?? null;
  const team = s.data?.projectWidgets.employeeWorkload ?? [];
  const teamMax = Math.max(1, ...team.map(x => x.activeTasks));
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

      {dashPrefs.prefs.order.map(sectionId => {
        if (dashPrefs.prefs.hidden.includes(sectionId)) {
          return null;
        }
        if (sectionId === 'glance') {
          return (
            <Panel key="glance" title="Today at a glance" action={home.can.tasks ? {label: 'My tasks', onPress: nav.openTasks} : undefined}>
        {p.status === 'loading' ? (
          <View style={styles.skeletonWrap} accessibilityLabel="Loading today's summary" accessibilityRole="progressbar">
            <MetricGridSkeleton />
            <SkeletonBlock width="100%" height={8} />
          </View>
        ) : p.data == null ? (
          <Text variant="bodySm" color="muted">
            {p.status === 'offline' ? 'Offline, and no saved figures yet.' : p.error ?? 'Your figures couldn’t be loaded.'}
          </Text>
        ) : (
          <>
            <View style={styles.bleed}>
              <MetricGrid>
                <MetricCard label="My tasks" value={p.data.totalTasks} onPress={home.can.tasks ? nav.openTasks : undefined} />
                <MetricCard label="Completed" value={p.data.completedCount} tone="success" onPress={home.can.tasks ? nav.openTasks : undefined} />
                <MetricCard label="Due today" value={p.data.dueTodayCount} onPress={home.can.tasks ? nav.openTasks : undefined} />
                <MetricCard
                  label="Overdue"
                  value={p.data.overdueCount}
                  tone={p.data.overdueCount > 0 ? 'danger' : 'default'}
                  onPress={home.can.tasks ? nav.openTasks : undefined}
                />
              </MetricGrid>
            </View>
            <ProgressBar
              label="Completion progress"
              value={p.data.completedCount}
              max={p.data.totalTasks}
              valueLabel={`${p.data.completionRate}%`}
            />
            <View style={[styles.inline, {borderTopColor: tokens.hairline}]}>
              <Text variant="bodySm" color="secondary">
                Active projects{' '}
                <Text variant="bodySm" style={styles.mono}>
                  {s.data != null ? String(s.data.metrics.activeProjects) : '—'}
                </Text>
              </Text>
              <Text variant="bodySm" color="secondary">
                Tracked today{' '}
                <Text variant="bodySm" style={styles.mono}>
                  {p.data.totalTrackedHours}h
                </Text>
              </Text>
            </View>
          </>
        )}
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
                      <MetricGridSkeleton />
                    ) : (
                      <Text variant="bodySm" color="muted">
                        {home.approvals.error ?? 'Couldn’t load approvals.'}
                      </Text>
                    )
                  ) : (
                    <View style={styles.bleed}>
                      <MetricGrid>
                        <MetricCard label="Awaiting you" value={home.approvals.data.metrics.awaitingMyApproval} onPress={nav.openApprovals} />
                        <MetricCard
                          label="Overdue"
                          value={home.approvals.data.metrics.overdueApprovals}
                          tone={home.approvals.data.metrics.overdueApprovals > 0 ? 'danger' : 'default'}
                          onPress={nav.openApprovals}
                        />
                      </MetricGrid>
                    </View>
                  )}
                </Panel>
              )}

              {home.can.dashboard && s.data != null && home.can.workload && (
                <Panel title="Team task summary" action={{label: 'Analytics', onPress: nav.openAnalytics}}>
                  <Text variant="caption" color="muted">
                    Tasks you can see in this workspace
                  </Text>
                  <View style={styles.bleed}>
                    <MetricGrid>
                      <MetricCard label="Open" value={s.data.metrics.activeTasks} />
                      <MetricCard label="Completed" value={s.data.metrics.completedTasks} tone="success" />
                      <MetricCard label="Overdue" value={s.data.metrics.overdueTasks} tone={s.data.metrics.overdueTasks > 0 ? 'danger' : 'default'} />
                      <MetricCard label="Completion rate" value={`${s.data.metrics.completionRate}%`} />
                    </MetricGrid>
                  </View>
                </Panel>
              )}

              {home.can.workload && team.length > 0 && (
                <Panel title="Team workload" action={{label: 'See all', onPress: nav.openWorkload}}>
                  {[...team]
                    .sort((a, b) => b.activeTasks - a.activeTasks)
                    .slice(0, 5)
                    .map(m => (
                      <View key={m.userId} style={styles.member}>
                        <ProgressBar
                          label={m.displayName}
                          value={m.activeTasks}
                          max={teamMax}
                          valueLabel={`${m.activeTasks} open · ${m.overdueTasks} overdue`}
                          tone={m.overdueTasks > 0 ? 'warning' : 'brand'}
                        />
                      </View>
                    ))}
                  <Text variant="caption" color="muted">
                    Bars compare open tasks across the people listed.
                  </Text>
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
                      <View style={styles.bleed}>
                        <MetricGrid>
                          <MetricCard
                            label="Working"
                            value={home.commandCenterOverview.data.summary.currentlyWorking}
                            onPress={nav.openTeamAttendance}
                          />
                          <MetricCard
                            label="On break"
                            value={home.commandCenterOverview.data.summary.employeesOnBreak}
                            onPress={nav.openTeamAttendance}
                          />
                          <MetricCard
                            label="Late"
                            value={home.commandCenterOverview.data.summary.lateArrivals}
                            tone={home.commandCenterOverview.data.summary.lateArrivals > 0 ? 'warning' : 'default'}
                            onPress={nav.openTeamAttendance}
                          />
                          <MetricCard
                            label="Remote / WFH"
                            value={home.commandCenterOverview.data.summary.remoteAndWfhEmployees}
                            onPress={nav.openTeamAttendance}
                          />
                        </MetricGrid>
                      </View>
                      <Text variant="caption" color="muted">
                        Attendance rate:{' '}
                        {home.commandCenterOverview.data.summary.attendanceRate != null
                          ? `${home.commandCenterOverview.data.summary.attendanceRate}%`
                          : 'N/A'}{' '}
                        · Absent: {home.commandCenterOverview.data.summary.absentEmployees} · On leave:{' '}
                        {home.commandCenterOverview.data.summary.approvedLeave}
                      </Text>
                    </>
                  ) : home.teamAttendance.data == null ? (
                    home.teamAttendance.status === 'loading' ? (
                      <MetricGridSkeleton />
                    ) : (
                      <Text variant="bodySm" color="muted">
                        {home.teamAttendance.error ?? 'Couldn’t load team attendance.'}
                      </Text>
                    )
                  ) : (
                    <>
                      <View style={styles.bleed}>
                        <MetricGrid>
                          {['PRESENT', 'LATE', 'ON_LEAVE', 'ABSENT'].map(k => (
                            <MetricCard key={k} label={attendanceStatusLabel(k)} value={byStatus[k] ?? 0} onPress={nav.openTeamAttendance} />
                          ))}
                        </MetricGrid>
                      </View>
                      <Text variant="caption" color="muted">
                        Counts of attendance records for today. People with no record yet are not counted.
                      </Text>
                    </>
                  )}
                </Panel>
              )}

              {s.data != null && s.data.projectWidgets.recentProjectActivity.length > 0 && (
                <Panel title="Recent activity">
                  <View style={styles.bleed}>
                    {s.data.projectWidgets.recentProjectActivity.slice(0, 6).map(a => (
                      <ListRow
                        key={a.id}
                        title={`${a.actor?.displayName ?? 'Someone'} · ${humanize(a.activityType)}`}
                        subtitle={a.project?.name ?? null}
                        meta={formatSyncedAt(new Date(a.createdAt).getTime())}
                      />
                    ))}
                  </View>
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
            {dashPrefs.prefs.order.map((id: HomeSectionId, idx: number) => {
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
                          dashPrefs.moveSection(id, -1);
                        }}
                      />
                      <IconButton
                        icon="chevron-down"
                        label={`Move ${meta?.label ?? id} down`}
                        disabled={idx === dashPrefs.prefs.order.length - 1}
                        onPress={() => {
                          triggerHaptic('selection');
                          dashPrefs.moveSection(id, 1);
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
  hello: {paddingHorizontal: spacing.base, paddingTop: spacing.base, gap: 2},
  helloTop: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  bleed: {marginHorizontal: -spacing.base},
  inline: {flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.xs, borderTopWidth: 0.5},
  mono: {fontVariant: ['tabular-nums']},
  member: {paddingVertical: 2},
  skeletonWrap: {gap: spacing.md},
  skeletonGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  skeletonCell: {width: '47%', gap: spacing.xs, paddingVertical: spacing.xs},
  insightsWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.lg},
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
