/**
 * Repo unit 16 — administration under Department detail and Team detail.
 *
 * Department (workspace grants; member routes take the account id = userId):
 *   archive / restore, manager, member role and removal, structure positions,
 *   and read-only tasks / reports / activity.
 * Team (organization grants, settled by the server's answer; member routes
 *   take the TeamMember row id): archive / restore, add, role, remove.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {organizationAnswers} from '../../../access/organizationAnswers';
import {useCapability} from '../../../access/usePermission';
import {useScopedQuery, type ScopedWriteResult} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {ActionSheetModal as SheetModal, ChipGroup as Chips} from '../../../components/Notice';
import {ActionMenuSheet, ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {spacing} from '../../../design/theme';
import {loadPeoplePage} from '../../directory/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  addTeamMember,
  archiveDepartment,
  archiveTeam,
  assignDepartmentManager,
  loadDepartmentActivity,
  loadDepartmentMembers,
  loadDepartmentReports,
  loadDepartmentStructure,
  loadDepartmentTasks,
  removeDepartmentMember,
  removeTeamMember,
  saveDepartmentStructure,
  setDepartmentMemberRole,
  setTeamMemberRole,
} from '../api';
import {afterMemberChange} from '../hooks';
import {peopleError} from '../logic';
import {DEPARTMENT_POSITIONS} from '../schemas';

type Write = () => Promise<ScopedWriteResult<unknown> | null>;

function useWriter(
  scope: ConfirmedScope,
  onDone: () => void,
  on403?: () => void,
): {busy: boolean; toastMessage: string | null; run: (w: Write, ok?: string) => Promise<void>} {
  const [busy, setBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const run = async (w: Write, ok?: string): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(true);
    const r = await w();
    setBusy(false);
    if (r == null || !r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      if (r.result.status === 403) {
        on403?.();
        afterMemberChange(scope, scope.accountId);
      }
      setToastMessage(
        r.result.isNetworkError
          ? 'You are offline. Changes need a connection.'
          : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined),
      );
      return;
    }
    afterMemberChange(scope, null);
    onDone();
    if (ok != null) {
      setToastMessage(ok);
    }
  };
  return {busy, toastMessage, run};
}

const POSITION_LABEL: Record<string, string> = {HEAD: 'Head', MANAGER: 'Manager', ASSISTANT_MANAGER: 'Assistant manager', TEAM_LEAD: 'Team lead', QUALITY_REVIEWER: 'Quality reviewer', BACKUP_APPROVER: 'Backup approver'};

// ------------------------------------------------------------ department

export function DepartmentAdminPanel({scope, departmentId, name, status, onChanged}: {scope: ConfirmedScope; departmentId: string; name: string; status: string; onChanged: () => void}): React.JSX.Element {
  const canArchive = useCapability('departments.archive', scope) === 'allowed';
  const canMembers = useCapability('departments.members', scope) === 'allowed';
  const canManagers = useCapability('departments.managers', scope) === 'allowed';
  const canReports = useCapability('departments.reports', scope) === 'allowed';
  const [tab, setTab] = useState<'people' | 'tasks' | 'reports' | 'activity'>('people');
  const members = useScopedQuery({scope, key: ['department', departmentId, 'members-admin'], enabled: true, load: useCallback((s: AbortSignal) => loadDepartmentMembers(scope, departmentId, s), [scope, departmentId])});
  const structure = useScopedQuery({scope, key: ['department', departmentId, 'structure'], enabled: true, load: useCallback((s: AbortSignal) => loadDepartmentStructure(scope, departmentId, s), [scope, departmentId])});
  const tasks = useScopedQuery({scope, key: ['department', departmentId, 'tasks'], enabled: tab === 'tasks', load: useCallback((s: AbortSignal) => loadDepartmentTasks(scope, departmentId, s), [scope, departmentId])});
  const reports = useScopedQuery({scope, key: ['department', departmentId, 'reports'], enabled: tab === 'reports' && canReports, load: useCallback((s: AbortSignal) => loadDepartmentReports(scope, departmentId, s), [scope, departmentId])});
  const activity = useScopedQuery({scope, key: ['department', departmentId, 'activity'], enabled: tab === 'activity', load: useCallback((s: AbortSignal) => loadDepartmentActivity(scope, departmentId, s), [scope, departmentId])});
  const refreshAll = (): void => {
    members.refresh();
    structure.refresh();
    onChanged();
  };
  const {busy, toastMessage, run} = useWriter(scope, refreshAll);
  const [positionsOpen, setPositionsOpen] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [memberTarget, setMemberTarget] = useState<{userId: string; display: string; role: string | null | undefined} | null>(null);
  const archived = status === 'ARCHIVED';
  const list = members.data ?? [];
  const rolesList: ReadonlyArray<'HEAD' | 'MANAGER' | 'MEMBER'> = ['MEMBER', 'MANAGER', 'HEAD'];

  return (
    <View>
      {(canArchive || canManagers) && <SectionHeader title="Administration" />}
      <View style={styles.actions}>
        {canArchive && (
          <Button
            label={archived ? 'Restore' : 'Archive'}
            size="sm"
            variant="secondary"
            disabled={busy}
            onPress={() => setArchiveConfirmOpen(true)}
          />
        )}
        {canManagers && structure.data?.canManage === true && <Button label="Positions" size="sm" variant="secondary" disabled={busy} onPress={() => setPositionsOpen(true)} />}
      </View>
      <Segmented options={[{value: 'people', label: 'People'}, {value: 'tasks', label: 'Tasks'}, ...(canReports ? [{value: 'reports' as const, label: 'Reports'}] : []), {value: 'activity', label: 'Activity'}]} value={tab} onChange={setTab} />
      {tab === 'people' && (
        <>
          {structure.data != null &&
            DEPARTMENT_POSITIONS.filter(p => (structure.data?.roles[p] ?? []).length > 0).map(p => (
              <ListRow key={p} title={POSITION_LABEL[p] ?? p} subtitle={(structure.data?.roles[p] ?? []).map(id => list.find(m => m.userId === id)?.user.displayName ?? 'Member').join(', ')} />
            ))}
          {list.map(m => (
            <ListRow
              key={m.userId}
              title={m.user.displayName ?? 'Member'}
              subtitle={[m.designation, m.departmentRole?.toLowerCase()].filter(Boolean).join(' · ') || null}
              trailing={canMembers || canManagers ? <Button label="Manage" size="sm" variant="ghost" accessibilityLabel={`Manage ${m.user.displayName ?? 'member'} in ${name}`} disabled={busy} onPress={() => setMemberTarget({userId: m.userId, display: m.user.displayName ?? 'Member', role: m.departmentRole})} /> : undefined}
            />
          ))}
          {list.length === 0 && (
            <Text variant="bodySm" color="muted" style={styles.pad}>
              Add people from their profile (Departments).
            </Text>
          )}
        </>
      )}
      {tab === 'tasks' &&
        (tasks.data == null ? (
          tasks.status === 'loading' ? (
            <SkeletonList rows={3} leading="none" label="Loading department tasks" />
          ) : (
            <Text variant="bodySm" color="muted" style={styles.pad}>
              {tasks.error ?? 'Tasks could not be loaded.'}
            </Text>
          )
        ) : tasks.data.length === 0 ? (
          <Text variant="bodySm" color="muted" style={styles.pad}>
            No tasks for this department.
          </Text>
        ) : (
          tasks.data.slice(0, 50).map(t => <ListRow key={t.id} title={t.title} subtitle={[t.taskKey, t.project?.name, t.dueDate != null ? `due ${new Date(t.dueDate).toLocaleDateString()}` : null].filter(Boolean).join(' · ') || null} />)
        ))}
      {tab === 'reports' && reports.data != null && (
        <MetricGrid>
          <MetricCard label="Tasks" value={reports.data.summary.totalTasks} />
          <MetricCard label="Open" value={reports.data.summary.pendingTasks} />
          <MetricCard label="Overdue" value={reports.data.summary.overdueTasks} tone={reports.data.summary.overdueTasks > 0 ? 'danger' : 'default'} />
          <MetricCard label="Completion" value={`${Math.round(reports.data.summary.completionRate)}%`} />
        </MetricGrid>
      )}
      {tab === 'activity' &&
        (activity.data ?? []).slice(0, 50).map(a => (
          <ListRow key={a.id} title={a.activityType.replace(/_/g, ' ').toLowerCase()} subtitle={`${a.actor?.displayName ?? 'Someone'} · ${new Date(a.createdAt).toLocaleString()}`} />
        ))}

      {positionsOpen && structure.data != null && (
        <PositionsSheet
          roles={structure.data.roles}
          members={list.map(m => ({userId: m.userId, name: m.user.displayName ?? 'Member'}))}
          busy={busy}
          onClose={() => setPositionsOpen(false)}
          onSave={roles => void run(() => saveDepartmentStructure(scope, departmentId, roles)).then(() => setPositionsOpen(false))}
        />
      )}

      <ConfirmActionSheet
        visible={archiveConfirmOpen}
        title={archived ? `Restore ${name}?` : `Archive ${name}?`}
        summary={archived ? 'It becomes active again.' : 'It stays in history but can’t receive new members or work.'}
        confirmLabel={archived ? 'Restore' : 'Archive'}
        destructive={!archived}
        busy={busy}
        onClose={() => setArchiveConfirmOpen(false)}
        onConfirm={async () => {
          setArchiveConfirmOpen(false);
          await run(() => archiveDepartment(scope, departmentId, !archived), archived ? `${name} restored.` : `${name} archived.`);
        }}
      />

      <ActionMenuSheet
        visible={memberTarget !== null}
        title={memberTarget?.display ?? 'Member'}
        subtitle={memberTarget != null ? `Current role: ${(memberTarget.role ?? 'MEMBER').toLowerCase()}` : null}
        onClose={() => setMemberTarget(null)}
        items={
          memberTarget != null
            ? [
                ...(canMembers
                  ? rolesList
                      .filter(r => r !== memberTarget.role)
                      .map(r => ({
                        key: `role-${r}`,
                        label: `Make ${r.toLowerCase()}`,
                        onPress: () => void run(() => setDepartmentMemberRole(scope, departmentId, memberTarget.userId, r)),
                      }))
                  : []),
                ...(canManagers
                  ? [
                      {
                        key: 'make-mgr',
                        label: 'Make department manager',
                        icon: 'shield' as const,
                        onPress: () =>
                          void run(
                            () => assignDepartmentManager(scope, departmentId, memberTarget.userId, 'MANAGER'),
                            `${memberTarget.display} manages ${name}.`,
                          ),
                      },
                    ]
                  : []),
                ...(canMembers
                  ? [
                      {
                        key: 'remove',
                        label: 'Remove from department',
                        icon: 'trash' as const,
                        destructive: true,
                        onPress: () => void run(() => removeDepartmentMember(scope, departmentId, memberTarget.userId)),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />

      {toastMessage != null && <Toast message={toastMessage} />}
    </View>
  );
}

function PositionsSheet({roles, members, busy, onClose, onSave}: {roles: Record<string, string[]>; members: Array<{userId: string; name: string}>; busy: boolean; onClose: () => void; onSave: (roles: Record<string, string[]>) => void}): React.JSX.Element {
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(DEPARTMENT_POSITIONS.map(p => [p, roles[p]?.[0] ?? ''])));
  return (
    <SheetModal visible title="Positions" onClose={onClose} actionLabel="Save" busy={busy} onAction={() => onSave(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v === '' ? [] : [v]])))}>
      <Text variant="bodySm" color="secondary">
        Positions route approvals. Only department members can hold one.
      </Text>
      {DEPARTMENT_POSITIONS.map(p => (
        <Chips key={p} label={POSITION_LABEL[p] ?? p} options={[{value: '', label: 'Nobody'}, ...members.map(m => ({value: m.userId, label: m.name}))]} value={draft[p] ?? ''} onChange={v => setDraft(prev => ({...prev, [p]: v}))} />
      ))}
    </SheetModal>
  );
}

// ------------------------------------------------------------ team

export function TeamAdminPanel({scope, teamId, name, archived, members, onChanged}: {
  scope: ConfirmedScope;
  teamId: string;
  name: string;
  archived: boolean;
  members: ReadonlyArray<{id: string; role?: string | null | undefined; user: {id?: string | undefined; displayName?: string | null | undefined}}>;
  onChanged: () => void;
}): React.JSX.Element | null {
  const update = useCapability('teams.archive', scope);
  const manage = useCapability('teams.members', scope);
  const denied = (id: 'teams.archive' | 'teams.members') => (): void => {
    if (scope.organizationId != null) {
      organizationAnswers.record(scope.accountId, scope.organizationId, id, 'denied');
    }
  };
  const archiveWriter = useWriter(scope, onChanged, denied('teams.archive'));
  const memberWriter = useWriter(scope, onChanged, denied('teams.members'));
  const [adding, setAdding] = useState(false);
  const [teamMemberMenu, setTeamMemberMenu] = useState<{id: string; role?: string | null | undefined; name: string} | null>(null);
  const busy = archiveWriter.busy || memberWriter.busy;
  const activeToast = archiveWriter.toastMessage ?? memberWriter.toastMessage;
  const canUpdate = update === 'allowed';
  const canManage = manage === 'allowed';
  if (!canUpdate && !canManage) {
    return null;
  }
  return (
    <View>
      <SectionHeader title="Team administration" />
      <View style={styles.actions}>
        {canUpdate && (
          <Button label={archived ? 'Restore team' : 'Archive team'} size="sm" variant="secondary" disabled={busy} onPress={() => void archiveWriter.run(() => archiveTeam(scope, teamId, !archived))} />
        )}
        {canManage && !archived && <Button label="Add member" size="sm" variant="secondary" disabled={busy} onPress={() => setAdding(true)} />}
      </View>
      {canManage &&
        members.map(m => (
          <ListRow
            key={m.id}
            title={m.user.displayName ?? 'Member'}
            meta={(m.role ?? 'MEMBER').toLowerCase()}
            trailing={
              <Button
                label="Manage"
                size="sm"
                variant="ghost"
                disabled={busy}
                accessibilityLabel={`Manage ${m.user.displayName ?? 'member'} in ${name}`}
                onPress={() =>
                  setTeamMemberMenu({id: m.id, role: m.role, name: m.user.displayName ?? 'Member'})
                }
              />
            }
          />
        ))}
      {adding && <AddTeamMemberSheet scope={scope} existing={members.map(m => m.user.id).filter((x): x is string => x != null)} busy={busy} onClose={() => setAdding(false)} onAdd={(userId, role) => void memberWriter.run(() => addTeamMember(scope, teamId, userId, role)).then(() => setAdding(false))} />}
      <ActionMenuSheet
        visible={teamMemberMenu !== null}
        title={teamMemberMenu?.name ?? 'Member'}
        subtitle={name}
        onClose={() => setTeamMemberMenu(null)}
        items={
          teamMemberMenu != null
            ? [
                {
                  key: 'toggle-role',
                  label: teamMemberMenu.role === 'LEADER' ? 'Make member' : 'Make leader',
                  onPress: () =>
                    void memberWriter.run(() =>
                      setTeamMemberRole(scope, teamId, teamMemberMenu.id, teamMemberMenu.role === 'LEADER' ? 'MEMBER' : 'LEADER'),
                    ),
                },
                {
                  key: 'remove',
                  label: 'Remove from team',
                  icon: 'trash',
                  destructive: true,
                  onPress: () => void memberWriter.run(() => removeTeamMember(scope, teamId, teamMemberMenu.id)),
                },
              ]
            : []
        }
      />
      {activeToast != null && <Toast message={activeToast} />}
    </View>
  );
}

function AddTeamMemberSheet({scope, existing, busy, onClose, onAdd}: {scope: ConfirmedScope; existing: ReadonlyArray<string>; busy: boolean; onClose: () => void; onAdd: (userId: string, role: 'LEADER' | 'MEMBER') => void}): React.JSX.Element {
  const people = useScopedQuery({scope, key: ['people', 'team-add'], enabled: true, load: useCallback((s: AbortSignal) => loadPeoplePage(scope, '', 0, s), [scope])});
  const [userId, setUserId] = useState<string | null>(null);
  const [role, setRole] = useState<'LEADER' | 'MEMBER'>('MEMBER');
  const candidates = (people.data?.items ?? []).filter(p => p.kind === 'MEMBER' && p.state === 'ACTIVE' && p.userId != null && !existing.includes(p.userId));
  return (
    <SheetModal visible title="Add team member" onClose={onClose} actionLabel="Add" busy={busy} onAction={() => userId != null && onAdd(userId, role)}>
      <Chips label="Person" options={candidates.map(c => ({value: c.userId as string, label: c.name}))} value={userId} onChange={setUserId} />
      <Chips label="Role" options={[{value: 'MEMBER', label: 'Member'}, {value: 'LEADER', label: 'Leader'}]} value={role} onChange={setRole} />
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
});
