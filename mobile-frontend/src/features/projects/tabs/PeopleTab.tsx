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

import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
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
  const [managingId, setManagingId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<ProjectMember | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [deptOptions, setDeptOptions] = useState<Array<{id: string; label: string}>>([]);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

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
        setNotice(result.problem?.detail ?? 'The server refused this.');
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
  const managed = list.find(m => m.userId === managingId) ?? null;
  const nameOf = (id: string): string => list.find(m => m.userId === id)?.user?.displayName ?? 'Member';

  return (
    <View style={styles.flex}>
    <ScrollView contentContainerStyle={styles.body}>
      <View style={styles.row}>
        <Text variant="labelSm" style={styles.flex}>
          Members ({list.length})
        </Text>
        {canMembers && <Button label="Add people" size="sm" disabled={!online} onPress={() => setPicker({kind: 'add'})} />}
      </View>
      {members.data == null && (members.status === 'loading' ? <SkeletonList rows={3} /> : <Text variant="bodySm" color="muted">{members.error ?? 'Members could not be loaded.'}</Text>)}
      {list.map(m => (
        <Pressable
          key={m.userId}
          disabled={!canMembers}
          onPress={() => setManagingId(m.userId)}
          accessibilityRole={canMembers ? 'button' : 'text'}
          accessibilityLabel={`${m.user?.displayName ?? 'Member'}, ${label(m.role)}`}
          style={({pressed}) => [styles.card, {borderColor: tokens.hairline, backgroundColor: pressed && canMembers ? tokens.surfacePressed : tokens.surface}]}
        >
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text variant="labelMd">{m.user?.displayName ?? 'Member'}</Text>
              <Text variant="bodySm" color="muted">
                {m.membershipSource != null ? label(m.membershipSource) : m.isDirect === true ? 'Added directly' : 'Through a department'}
                {m.workload?.activeTasks != null ? ` · ${m.workload.activeTasks} open tasks` : ''}
              </Text>
            </View>
            <StatusTag label={label(m.role)} semantic="neutral" />
            {canMembers && <Icon name="chevron-right" color={tokens.textMuted} size={14} />}
          </View>
        </Pressable>
      ))}
      <MoreOptionsToggle label="Membership history" expanded={showHistory} onToggle={() => setShowHistory(v => !v)}>
        {(history.data ?? []).slice(0, 20).map(h => (
          <Text key={h.id} variant="bodySm" color="secondary">
            {new Date(h.createdAt).toLocaleDateString()} · {h.user?.displayName ?? 'Member'} · {label(h.action ?? h.activityType ?? 'changed')}
            {h.newRole != null ? ` → ${label(h.newRole)}` : ''}
          </Text>
        ))}
      </MoreOptionsToggle>

      <View style={styles.row}>
        <Text variant="labelSm" style={styles.flex}>
          Departments
        </Text>
        {canMembers && canDeptList && <Button label="Assign" size="sm" variant="secondary" disabled={!online} onPress={() => void openDeptPicker()} />}
      </View>
      {(depts.data ?? []).length === 0 && <Text variant="bodySm" color="muted">No departments assigned.</Text>}
      {(depts.data ?? []).map(d => (
        <View key={d.departmentId} style={styles.row}>
          <Text variant="bodyMd" style={styles.flex}>
            {d.department?.name ?? 'Department'}
          </Text>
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

    {managed != null && canMembers && (
      <Sheet title={managed.user?.displayName ?? 'Manage permissions'} subtitle={`Current role: ${label(managed.role)}`} onClose={() => setManagingId(null)}>
        <View style={styles.sheetBody}>
          <Text variant="labelSm" color="secondary">
            Role
          </Text>
          <Segmented
            options={PROJECT_ROLES.filter(r => r !== 'OWNER').map(r => ({value: r, label: label(r)}))}
            value={(PROJECT_ROLES.includes(managed.role as ProjectRole) && managed.role !== 'OWNER' ? managed.role : 'MEMBER') as Exclude<ProjectRole, 'OWNER'>}
            onChange={r => void run('role', () => setMemberRole(scope, project.id, managed.userId, r))}
          />
          <Text variant="labelSm" color="secondary">
            Custom permissions
          </Text>
          {PERMISSION_KEYS.map(k => (
            <View key={k} style={styles.row}>
              <Text variant="bodySm" style={styles.flex}>
                {label(k)}
              </Text>
              <Switch
                value={managed.customPermissions?.[k] ?? false}
                disabled={!online || busy != null}
                onValueChange={v => void run('perm', () => setMemberPermissions(scope, project.id, managed.userId, {...(managed.customPermissions ?? {}), [k]: v}))}
                accessibilityLabel={`${label(k)} for ${managed.user?.displayName ?? 'member'}`}
              />
            </View>
          ))}
          {managed.role !== 'OWNER' && (
            <View style={styles.sheetActions}>
              <Button
                label="Remove member"
                variant="destructive"
                size="sm"
                disabled={!online}
                onPress={() => {
                  const target = managed;
                  setManagingId(null);
                  setConfirmRemove(target);
                }}
              />
              <Button
                label="Remove & hand over tasks"
                variant="secondary"
                size="sm"
                disabled={!online || list.length < 2}
                onPress={() => {
                  const target = managed;
                  setManagingId(null);
                  setPicker({kind: 'transfer', member: target});
                }}
              />
            </View>
          )}
        </View>
      </Sheet>
    )}

    {confirmRemove != null && (
      <ConfirmActionSheet
        visible
        title={`Remove ${confirmRemove.user?.displayName ?? 'this person'}?`}
        summary="They will lose access to this project."
        confirmLabel="Remove"
        destructive
        busy={busy === 'rm'}
        onClose={() => setConfirmRemove(null)}
        onConfirm={() => {
          const target = confirmRemove;
          setConfirmRemove(null);
          void run('rm', () => removeMember(scope, project.id, target.userId));
        }}
      />
    )}

    {notice != null && <Toast message={notice} />}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    padding: spacing.base,
    gap: spacing.xs,
    paddingBottom: spacing.xl * 2,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44},
  flex: {flex: 1},
  card: {borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm, gap: 2},
  wrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  sheetActions: {gap: spacing.xs, paddingTop: spacing.sm},
});
