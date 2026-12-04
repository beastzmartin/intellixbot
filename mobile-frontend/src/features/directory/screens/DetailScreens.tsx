/**
 * Person, Department and Team details — opened only through their authorised
 * reads, and only for the scope they were opened in. Fields render only when
 * the server returned them.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React from 'react';
import {RefreshControl, ScrollView, StyleSheet} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {spacing, useTheme} from '../../../design/theme';
import type {DirectoryStackParamList} from '../../../navigation/types';
import {PersonAdminPanel} from '../../people/screens/PersonAdminPanel';
import {DepartmentAdminPanel, TeamAdminPanel} from '../../people/screens/StructureAdminPanels';
import {useScope} from '../../workspaces';
import {loadDepartment, loadPerson, loadTeam} from '../api';

function NotInThisWorkspace(): React.JSX.Element {
  return <ScreenState kind="denied" message="This item belongs to a different workspace." />;
}

export function PersonDetailScreen({route}: NativeStackScreenProps<DirectoryStackParamList, 'PersonDetail'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('directory.people') === 'allowed';
  const sameScope = route.params.workspaceId === scope.workspaceId;
  const q = useScopedQuery({
    scope,
    key: ['person', route.params.memberId],
    enabled: allowed && sameScope,
    load: signal => loadPerson(scope, route.params.memberId, signal),
  });
  if (!sameScope) {return <NotInThisWorkspace />;}
  if (!allowed) {return <ScreenState kind="denied" />;}
  if (q.data == null) {
    return <ScreenState kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status} message={q.error} onRetry={q.refresh} />;
  }
  const p = q.data;
  return (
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
      {p.kind === 'MEMBER' && <PersonAdminPanel scope={scope} memberId={route.params.memberId} onChanged={q.refresh} />}
    </ScrollView>
  );
}

export function DepartmentDetailScreen({
  route,
}: NativeStackScreenProps<DirectoryStackParamList, 'DepartmentDetail'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('directory.departments') === 'allowed';
  const sameScope = route.params.workspaceId === scope.workspaceId;
  const q = useScopedQuery({
    scope,
    key: ['department', route.params.departmentId],
    enabled: allowed && sameScope,
    load: signal => loadDepartment(scope, route.params.departmentId, signal),
  });
  if (!sameScope) {return <NotInThisWorkspace />;}
  if (!allowed) {return <ScreenState kind="denied" />;}
  if (q.data == null) {
    return <ScreenState kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status} message={q.error} onRetry={q.refresh} />;
  }
  const {department: d, members} = q.data;
  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
    >
      <SectionHeader title="Department" />
      <ListRow title={d.name} subtitle={d.description ?? null} meta={d.code ?? null} />
      {d.manager != null && <ListRow title="Manager" subtitle={d.manager.displayName ?? null} />}
      {d.parentDepartment != null && <ListRow title="Part of" subtitle={d.parentDepartment.name} />}
      {d.childDepartments != null && d.childDepartments.length > 0 && (
        <>
          <SectionHeader title="Sub-departments" meta={String(d.childDepartments.length)} />
          {d.childDepartments.map(c => (
            <ListRow key={c.id} title={c.name} />
          ))}
        </>
      )}
      <SectionHeader title="Members" meta={String(members.length)} />
      <DepartmentAdminPanel scope={scope} departmentId={d.id} name={d.name} status={d.status} onChanged={q.refresh} />
    </ScrollView>
  );
}

export function TeamDetailScreen({route}: NativeStackScreenProps<DirectoryStackParamList, 'TeamDetail'>): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const capability = useCapability('directory.teams');
  const sameScope = route.params.organizationId === scope.organizationId;
  const q = useScopedQuery({
    scope,
    key: ['team', route.params.teamId],
    enabled: capability !== 'denied' && sameScope,
    load: signal => loadTeam(scope, route.params.teamId, signal),
  });
  if (!sameScope) {return <NotInThisWorkspace />;}
  if (capability === 'denied') {return <ScreenState kind="denied" />;}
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

const styles = StyleSheet.create({content: {paddingBottom: spacing['2xl']}});
