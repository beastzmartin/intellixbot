/**
 * Project people and access (repo unit 12).
 *
 * Members: list, add (workspace members), role, custom permissions, remove
 * (optionally handing open tasks to someone), history. Departments: list,
 * assign, remove. Access: visibility and task-assignment policy
 * (PATCH …/access) — after any access change the project is re-read before
 * restricted data is shown again. Eligible assignees: the project's own
 * constrained list (GET …/eligible-assignees), which the task pickers also use
 * (create-context with projectId). Approval structure: roles → people.
 */

import React, {useCallback, useState} from 'react';
import {Alert, ScrollView, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Segmented} from '../../../design/components/Segmented';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {loadDepartmentsPage} from '../../directory/api';
import {memberOptions} from '../../tasks/collab/pickerState';
import {OptionPickerSheet} from '../../tasks/pickers/OptionPickerSheet';
import {loadStateOf, usePickerContext} from '../../tasks/pickers/TaskPickerFields';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  addMembers,
  assignDepartments,
  fetchApprovalStructure,
  fetchEligibleAssignees,
  fetchMemberHistory,
  fetchMembers,
  fetchProjectDepartments,
  PROJECT_ROLES,
  removeDepartment,
  removeMember,
  saveApprovalStructure,
  setMemberPermissions,
  setMemberRole,
  updateProjectAccess,
  type ProjectRole,
} from '../api';
import {canProject, label} from '../logic';
import type {ProjectDetail, ProjectMember, ProjectPermissions} from '../schemas';

type Write = Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>;
type Picker = {kind: 'add'} | {kind: 'transfer'; member: ProjectMember} | {kind: 'dept'} | {kind: 'approver'; role: string};

const PERMISSION_KEYS: ReadonlyArray<keyof ProjectPermissions> = ['assign_tasks', 'create_edit_tasks', 'manage_milestones', 'manage_files', 'view_reports'];
const POLICIES = ['ANY_WORKSPACE_MEMBER', 'PROJECT_MEMBERS_ONLY', 'SELECTED_DEPARTMENTS_ONLY', 'SELECTED_EMPLOYEES_ONLY'] as const;

export function PeopleTab({scope, project, perms, onAccessChanged}: {scope: ConfirmedScope; project: ProjectDetail; perms: ProjectPermissions | undefined; onAccessChanged: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canMembers = canProject(useCapability('projects.update', scope), perms, 'manage_members');
  const canSettings = canProject(useCapability('projects.update', scope), perms, 'manage_settings');
  const canDeptList = useCapability('directory.departments', scope) === 'allowed';
  const [busy, setBusy] = useState<string | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [deptOptions, setDeptOptions] = useState<Array<{id: string; label: string}>>([]);

  const members = useScopedQuery({scope, key: ['project-members', project.id], enabled: true, load: useCallback((s: AbortSignal) => fetchMembers(scope, project.id, s), [scope, project.id])});
  const depts = useScopedQuery({scope, key: ['project-depts', project.id], enabled: true, load: useCallback((s: AbortSignal) => fetchProjectDepartments(scope, project.id, s), [scope, project.id])});
  const eligible = useScopedQuery({scope, key: ['project-eligible', project.id], enabled: true, load: useCallback((s: AbortSignal) => fetchEligibleAssignees(scope, project.id, s), [scope, project.id])});
  const history = useScopedQuery({scope, key: ['project-member-history', project.id], enabled: showHistory, load: useCallback((s: AbortSignal) => fetchMemberHistory(scope, project.id, s), [scope, project.id])});
  const structure = useScopedQuery({scope, key: ['project-approval-structure', project.id], enabled: true, load: useCallback((s: AbortSignal) => fetchApprovalStructure(scope, project.id, s), [scope, project.id])});
  const workspaceMembers = usePickerContext(scope, null, picker?.kind === 'add' || picker?.kind === 'approver');

  const reload = useCallback(
    (access: boolean) => {
      for (const k of ['project-members', 'project-depts', 'project-eligible', 'project-member-history', 'project-approval-structure']) {
        invalidateScoped([k, project.id], scope);
      }
      invalidateScoped(['picker-context'], scope);
      members.refresh();
      depts.refresh();
      eligible.refresh();
      structure.refresh();
      if (access) {
        onAccessChanged(); // re-read the project (permissions may have changed) before rendering restricted data
      }
    },
    [scope, project.id, members, depts, eligible, structure, onAccessChanged],
  );

  const run = async (name: string, op: () => Write, access = true): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(name);
    try {
      const {result, stillCurrent} = await op();
      if (!stillCurrent) {
        return;
      }
      if (!result.ok) {
        Alert.alert('Not changed', result.problem?.detail ?? 'The server refused this.');
      }
      reload(access);
    } finally {
      setBusy(null);
    }
  };

  const openDeptPicker = async (): Promise<void> => {
    const r = await loadDepartmentsPage(scope, '', 0, new AbortController().signal);
    setDeptOptions(r != null && r.ok ? r.data.items.map(d => ({id: d.id, label: d.name})) : []);
    setPicker({kind: 'dept'});
  };

  const list = members.data ?? [];
  const nameOf = (id: string): string => list.find(m => m.userId === id)?.user?.displayName ?? 'Member';

  return (
    <ScrollView contentContainerStyle={styles.body}>
      <View style={styles.row}>
        <Text variant="labelSm" style={styles.flex}>
          Members ({list.length})
        </Text>
        {canMembers && <Button label="Add people" size="sm" disabled={!online} onPress={() => setPicker({kind: 'add'})} />}
      </View>
      {members.data == null && <Text variant="bodySm" color="muted">{members.status === 'loading' ? 'Loading…' : members.error ?? 'Members could not be loaded.'}</Text>}
      {list.map(m => (
        <View key={m.userId} style={[styles.card, {borderColor: tokens.hairline}]}>
          <View style={styles.row}>
            <Text style={styles.flex} onPress={() => setOpen(o => (o === m.userId ? null : m.userId))} accessibilityRole="button" accessibilityLabel={`${m.user?.displayName ?? 'Member'}, ${label(m.role)}`}>
              {m.user?.displayName ?? 'Member'}
            </Text>
            <StatusTag label={label(m.role)} semantic="neutral" />
          </View>
          <Text variant="bodySm" color="muted">
            {m.membershipSource != null ? label(m.membershipSource) : m.isDirect === true ? 'Added directly' : 'Through a department'}
            {m.workload?.activeTasks != null ? ` · ${m.workload.activeTasks} open tasks` : ''}
          </Text>
          {canMembers && open === m.userId && (
            <View style={styles.form}>
              <Segmented options={PROJECT_ROLES.filter(r => r !== 'OWNER').map(r => ({value: r, label: label(r)}))} value={(PROJECT_ROLES.includes(m.role as ProjectRole) && m.role !== 'OWNER' ? m.role : 'MEMBER') as Exclude<ProjectRole, 'OWNER'>} onChange={r => void run('role', () => setMemberRole(scope, project.id, m.userId, r))} />
              {PERMISSION_KEYS.map(k => (
                <View key={k} style={styles.row}>
                  <Text variant="bodySm" style={styles.flex}>
                    {label(k)}
                  </Text>
                  <Switch
                    value={m.customPermissions?.[k] ?? false}
                    disabled={!online || busy != null}
                    onValueChange={v => void run('perm', () => setMemberPermissions(scope, project.id, m.userId, {...(m.customPermissions ?? {}), [k]: v}))}
                    accessibilityLabel={`${label(k)} for ${m.user?.displayName ?? 'member'}`}
                  />
                </View>
              ))}
              {m.role !== 'OWNER' && (
                <View style={styles.row}>
                  <Button label="Remove" variant="destructive" size="sm" disabled={!online} onPress={() => Alert.alert(`Remove ${m.user?.displayName ?? 'this person'}?`, 'They lose access to this project.', [{text: 'Cancel', style: 'cancel'}, {text: 'Remove', style: 'destructive', onPress: () => void run('rm', () => removeMember(scope, project.id, m.userId))}])} />
                  <Button label="Remove and hand over tasks" variant="ghost" size="sm" disabled={!online || list.length < 2} onPress={() => setPicker({kind: 'transfer', member: m})} />
                </View>
              )}
            </View>
          )}
        </View>
      ))}
      <Button label={showHistory ? 'Hide membership history' : 'Membership history'} variant="ghost" size="sm" onPress={() => setShowHistory(v => !v)} />
      {showHistory &&
        (history.data ?? []).slice(0, 20).map(h => (
          <Text key={h.id} variant="bodySm" color="secondary">
            {new Date(h.createdAt).toLocaleDateString()} · {h.user?.displayName ?? 'Member'} · {label(h.action ?? h.activityType ?? 'changed')}
            {h.newRole != null ? ` → ${label(h.newRole)}` : ''}
          </Text>
        ))}

      <View style={styles.row}>
        <Text variant="labelSm" style={styles.flex}>
          Departments
        </Text>
        {canMembers && canDeptList && <Button label="Assign" size="sm" variant="secondary" disabled={!online} onPress={() => void openDeptPicker()} />}
      </View>
      {(depts.data ?? []).length === 0 && <Text variant="bodySm" color="muted">No departments assigned.</Text>}
      {(depts.data ?? []).map(d => (
        <View key={d.departmentId} style={styles.row}>
          <Text style={styles.flex}>{d.department?.name ?? 'Department'}</Text>
          {canMembers && <Button label="Remove" variant="ghost" size="sm" disabled={!online} onPress={() => void run('rmdept', () => removeDepartment(scope, project.id, d.departmentId))} />}
        </View>
      ))}

      <Text variant="labelSm">Access</Text>
      {canSettings ? (
        <>
          <Segmented
            options={[
              {value: 'PUBLIC', label: 'Public'},
              {value: 'PRIVATE', label: 'Private'},
              {value: 'RESTRICTED', label: 'Restricted'},
            ]}
            value={(project.visibility === 'PRIVATE' || project.visibility === 'RESTRICTED' ? project.visibility : 'PUBLIC') as 'PUBLIC' | 'PRIVATE' | 'RESTRICTED'}
            onChange={v => void run('vis', () => updateProjectAccess(scope, project.id, {visibility: v}))}
          />
          <Text variant="bodySm" color="secondary">
            Who can be assigned tasks
          </Text>
          <View style={styles.wrap}>
            {POLICIES.map(p => (
              <Button key={p} label={label(p)} size="sm" variant={project.taskAssignmentPolicy === p ? 'primary' : 'ghost'} disabled={!online || busy != null} onPress={() => void run('policy', () => updateProjectAccess(scope, project.id, {taskAssignmentPolicy: p}))} />
            ))}
          </View>
        </>
      ) : (
        <Text variant="bodySm" color="secondary">
          {label(project.visibility)} · {label(project.taskAssignmentPolicy)}
        </Text>
      )}
      <Text variant="bodySm" color="secondary">
        Can be assigned ({label(eligible.data?.policy)}):{' '}
        {eligible.data == null ? '…' : eligible.data.members.length === 0 ? eligible.data.emptyReason ?? 'nobody' : eligible.data.members.map(m => m.user?.displayName ?? 'Member').join(', ')}
      </Text>

      {structure.data != null && (
        <>
          <Text variant="labelSm">Approval structure</Text>
          {Object.entries(structure.data.roles).map(([role, ids]) => (
            <View key={role} style={styles.row}>
              <Text variant="bodySm" style={styles.flex}>
                {label(role)}: {ids.length === 0 ? '—' : ids.map(nameOf).join(', ')}
              </Text>
              {structure.data?.canManage === true && <Button label="Set" variant="ghost" size="sm" disabled={!online} onPress={() => setPicker({kind: 'approver', role})} />}
            </View>
          ))}
        </>
      )}

      {picker != null && (
        <OptionPickerSheet
          visible
          title={picker.kind === 'add' ? 'Add people' : picker.kind === 'transfer' ? `Hand ${picker.member.user?.displayName ?? 'their'} tasks to` : picker.kind === 'dept' ? 'Assign departments' : `${label(picker.role)} approvers`}
          options={
            picker.kind === 'add'
              ? memberOptions(workspaceMembers.data?.eligibleMembers ?? []).filter(o => !list.some(m => m.userId === o.id))
              : picker.kind === 'transfer'
                ? list.filter(m => m.userId !== picker.member.userId).map(m => ({id: m.userId, label: m.user?.displayName ?? 'Member'}))
                : picker.kind === 'dept'
                  ? deptOptions.filter(o => !(depts.data ?? []).some(d => d.departmentId === o.id))
                  : list.map(m => ({id: m.userId, label: m.user?.displayName ?? 'Member'}))
          }
          state={picker.kind === 'add' ? loadStateOf(workspaceMembers) : 'ready'}
          mode={picker.kind === 'transfer' ? 'single' : 'multiple'}
          selected={picker.kind === 'approver' ? structure.data?.roles[picker.role] ?? [] : []}
          onDismiss={() => setPicker(null)}
          onConfirm={ids => {
            const p = picker;
            setPicker(null);
            if (p.kind === 'add' && ids.length > 0) {
              void run('add', () => addMembers(scope, project.id, ids.map(userId => ({userId, role: 'MEMBER' as const}))));
            } else if (p.kind === 'transfer' && ids[0] != null) {
              void run('rm', () => removeMember(scope, project.id, p.member.userId, ids[0]));
            } else if (p.kind === 'dept' && ids.length > 0) {
              void run('dept', () => assignDepartments(scope, project.id, ids));
            } else if (p.kind === 'approver') {
              void run('approvers', () => saveApprovalStructure(scope, project.id, {roles: {...(structure.data?.roles ?? {}), [p.role]: ids}}), false);
            }
          }}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: {padding: spacing.base, gap: spacing.xs, paddingBottom: spacing.xl * 2},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44},
  flex: {flex: 1},
  card: {borderWidth: 0.5, borderRadius: radius.md, padding: spacing.sm, gap: 2},
  form: {gap: spacing.xs, marginTop: spacing.xs},
  wrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
