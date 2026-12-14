/**
 * Person, Department and Team details — opened only through their authorised
 * reads, and only for the scope they were opened in. Fields render only when
 * the server returned them.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useLayoutEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ProgressBar} from '../../../components/charts';
import {Avatar} from '../../../design/components/Avatar';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {DirectoryStackParamList} from '../../../navigation/types';
import {useAdminGrants} from '../../people/hooks';
import {PersonAdminPanel} from '../../people/screens/PersonAdminPanel';
import {DepartmentAdminPanel, TeamAdminPanel} from '../../people/screens/StructureAdminPanels';
import {CreateTaskSheet} from '../../tasks/editor/CreateTaskSheet';
import {useScope} from '../../workspaces';
import {loadDepartment, loadPerson, loadTeam} from '../api';

function NotInThisWorkspace(): React.JSX.Element {
  return <ScreenState kind="denied" message="This item belongs to a different workspace." />;
}

export function PersonDetailScreen({route, navigation}: NativeStackScreenProps<DirectoryStackParamList, 'PersonDetail'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('directory.people') === 'allowed';
  const sameScope = route.params.workspaceId === scope.workspaceId;
  const grants = useAdminGrants(scope);
  const anyAdminGrant = Object.values(grants).some(Boolean);
  const [manageOpen, setManageOpen] = useState(false);

  const q = useScopedQuery({
    scope,
    key: ['person', route.params.memberId],
    enabled: allowed && sameScope,
    load: signal => loadPerson(scope, route.params.memberId, signal),
  });

  useLayoutEffect(() => {
    navigation?.setOptions?.({
      headerRight: () =>
        q.data?.kind === 'MEMBER' && anyAdminGrant ? (
          <Button
            label="Manage"
            size="sm"
            variant="ghost"
            icon="sliders"
            accessibilityLabel={`Manage ${q.data?.name ?? 'member'}`}
            onPress={() => setManageOpen(true)}
          />
        ) : null,
    });
  }, [anyAdminGrant, navigation, q.data?.kind, q.data?.name]);

  if (!sameScope) {return <NotInThisWorkspace />;}
  if (!allowed) {return <ScreenState kind="denied" />;}
  if (q.data == null) {
    if (q.status === 'loading') {
      return (
        <View style={{flex: 1, backgroundColor: tokens.canvas}}>
          <SkeletonList rows={6} leading="circle" label="Loading person profile" />
        </View>
      );
    }
    return <ScreenState kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status} message={q.error} onRetry={q.refresh} />;
  }
  const p = q.data;
  return (
    <View style={{flex: 1, backgroundColor: tokens.canvas}}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      >
        <SectionHeader title="Profile" />
        <ListRow title={p.name} subtitle={[p.designation, p.role?.name].filter(Boolean).join(' · ') || null} />
        {p.employeeCode != null && <ListRow title="Employee code" meta={p.employeeCode} />}
        {p.email != null && <ListRow title="Email" subtitle={p.email} />}
        {p.phoneNumber != null && <ListRow title="Mobile" subtitle={p.phoneNumber} />}
        {p.reportingManager != null && <ListRow title="Reports to" subtitle={p.reportingManager.displayName ?? null} />}
        {p.departments != null && p.departments.length > 0 && (
          <>
            <SectionHeader title="Departments" meta={String(p.departments.length)} />
            {p.departments.map(d => (
              <ListRow key={d.id} title={d.name} subtitle={d.role ?? null} />
            ))}
          </>
        )}
        {p.projects != null && p.projects.length > 0 && (
          <>
            <SectionHeader title="Projects" meta={String(p.projects.length)} />
            {p.projects.map(pr => (
              <ListRow key={pr.id} title={pr.name} subtitle={pr.role ?? null} />
            ))}
          </>
        )}
        {p.tasks != null && <ListRow title="Assigned tasks" meta={String(p.tasks.total)} />}
      </ScrollView>

      {manageOpen && p.kind === 'MEMBER' && (
        <Sheet title="Manage member" subtitle={p.name} onClose={() => setManageOpen(false)}>
          <PersonAdminPanel scope={scope} memberId={route.params.memberId} onChanged={q.refresh} />
        </Sheet>
      )}
    </View>
  );
}

export function DepartmentDetailScreen({
  route,
}: NativeStackScreenProps<DirectoryStackParamList, 'DepartmentDetail'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('directory.departments') === 'allowed';
  const canCreateTask = useCapability('tasks.create') === 'allowed';
  const sameScope = route.params.workspaceId === scope.workspaceId;
  const [assigning, setAssigning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const q = useScopedQuery({
    scope,
    key: ['department', route.params.departmentId],
    enabled: allowed && sameScope,
    load: signal => loadDepartment(scope, route.params.departmentId, signal),
  });
  if (!sameScope) {return <NotInThisWorkspace />;}
  if (!allowed) {return <ScreenState kind="denied" />;}
  if (q.data == null) {
    if (q.status === 'loading') {
      return (
        <View style={[styles.fill, {backgroundColor: tokens.canvas}]}>
          <SkeletonList rows={6} leading="circle" label="Loading department" />
        </View>
      );
    }
    return <ScreenState kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status} message={q.error} onRetry={q.refresh} />;
  }
  const {department: d, members} = q.data;
  const stats = d.taskStats;
  const total = stats?.totalTasks ?? 0;
  const pct = stats?.progressPercentage ?? (total > 0 ? Math.round(((stats?.completedTasks ?? 0) / total) * 100) : null);
  const memberCount = d._count?.members ?? members.length;
  return (
    <View style={[styles.fill, {backgroundColor: tokens.canvas}]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      >
        <View style={[styles.hero, {borderBottomColor: tokens.hairline}]}>
          <View style={styles.heroTitle}>
            <Text variant="headingMd" accessibilityRole="header" numberOfLines={2} style={styles.flexText}>
              {d.name}
            </Text>
            {d.status !== 'ACTIVE' && <StatusTag label={d.status.charAt(0) + d.status.slice(1).toLowerCase()} semantic={d.status === 'ARCHIVED' ? 'warning' : 'neutral'} />}
          </View>
          <Text variant="bodySm" color="secondary">
            {[d.code, `${memberCount} ${memberCount === 1 ? 'member' : 'members'}`, d.manager?.displayName != null ? `Head: ${d.manager.displayName}` : 'No head assigned'].filter(Boolean).join(' · ')}
          </Text>
          {d.description != null && d.description.trim() !== '' && (
            <Text variant="bodySm" color="muted" numberOfLines={3}>
              {d.description}
            </Text>
          )}
          {total > 0 ? (
            <>
              <ProgressBar compact label="Tasks done" value={pct ?? 0} max={100} valueLabel={`${pct ?? 0}%`} tone={(stats?.overdueTasks ?? 0) > 0 ? 'danger' : 'brand'} />
              <Text variant="bodySm" color={(stats?.overdueTasks ?? 0) > 0 ? 'danger' : 'secondary'}>
                {[`${stats?.pendingTasks ?? 0} open`, (stats?.overdueTasks ?? 0) > 0 ? `${stats?.overdueTasks} overdue` : null, `${stats?.completedTasks ?? 0} done`].filter(Boolean).join(' · ')}
              </Text>
            </>
          ) : (
            <Text variant="bodySm" color="muted">
              No tasks for this department yet
            </Text>
          )}
          {canCreateTask && d.status === 'ACTIVE' && (
            <View style={styles.heroActions}>
              <Button label="Assign task" icon="plus" size="sm" variant="secondary" onPress={() => setAssigning(true)} accessibilityLabel={`Assign a task to ${d.name}`} />
            </View>
          )}
          {notice != null && (
            <Text variant="bodySm" color="success" accessibilityLiveRegion="polite">
              {notice}
            </Text>
          )}
        </View>

        {d.parentDepartment != null && <ListRow title="Part of" subtitle={d.parentDepartment.name} icon="building" />}
        {d.childDepartments != null && d.childDepartments.length > 0 && (
          <>
            <SectionHeader title="Sub-departments" meta={String(d.childDepartments.length)} />
            {d.childDepartments.map(c => (
              <ListRow key={c.id} title={c.name} icon="building" />
            ))}
          </>
        )}

        <SectionHeader title="Members" meta={String(members.length)} />
        {members.length === 0 ? (
          <ListRow title="No members yet" />
        ) : (
          members.map(m => (
            <ListRow
              key={m.userId}
              title={m.user.displayName ?? 'Member'}
              subtitle={[m.departmentRole === 'HEAD' ? 'Head' : m.departmentRole === 'MANAGER' ? 'Manager' : null, m.designation].filter(Boolean).join(' · ') || null}
              leading={<Avatar name={m.user.displayName ?? 'Member'} url={m.user.avatarUrl ?? undefined} size="sm" />}
            />
          ))
        )}
        <DepartmentAdminPanel scope={scope} departmentId={d.id} name={d.name} status={d.status} onChanged={q.refresh} />
      </ScrollView>

      {assigning && (
        <CreateTaskSheet
          scope={scope}
          visible
          defaultDepartmentId={d.id}
          onClose={() => setAssigning(false)}
          onCreated={() => {
            setAssigning(false);
            setNotice(`Task assigned to ${d.name}.`);
            q.refresh();
          }}
        />
      )}
    </View>
  );
}

export function TeamDetailScreen({route}: NativeStackScreenProps<DirectoryStackParamList, 'TeamDetail'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const capability = useCapability('directory.teams');
  const sameScope = route.params.organizationId === scope.organizationId;
  const allowed = capability === 'allowed';
  const q = useScopedQuery({
    scope,
    key: ['team', route.params.teamId],
    enabled: allowed && sameScope,
    load: signal => loadTeam(scope, route.params.teamId, signal),
  });
  if (!sameScope) {return <NotInThisWorkspace />;}
  if (!allowed) {
    return (
      <ScreenState
        kind="denied"
        message={
          capability === 'unresolved'
            ? 'Team access has not been confirmed for this organization yet.'
            : null
        }
      />
    );
  }
  if (q.data == null) {
    return <ScreenState kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status} message={q.error} onRetry={q.refresh} />;
  }
  const t = q.data;
  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
    >
      <SectionHeader title="Team" />
      <ListRow title={t.name} subtitle={t.description ?? null} />
      {t.members != null && (
        <>
          <SectionHeader title="Members" meta={String(t.members.length)} />
          {t.members.map(m => (
            <ListRow key={m.id} title={m.user.displayName ?? 'Member'} subtitle={m.role ?? null} />
          ))}
        </>
      )}
      <TeamAdminPanel scope={scope} teamId={t.id} name={t.name} archived={t.status === 'ARCHIVED'} members={t.members ?? []} onChanged={q.refresh} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  fill: {flex: 1},
  hero: {paddingHorizontal: spacing.base, paddingTop: spacing.base, paddingBottom: spacing.md, gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth},
  heroTitle: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  heroActions: {flexDirection: 'row', paddingTop: spacing.xs},
  flexText: {flex: 1},
});
