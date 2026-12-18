/**
 * Repo unit 16 — administrator actions on one member, shown under the
 * directory's Person detail. Reads GET /people/{memberId} (admin shape) and
 * offers only what logic.memberActions allows for this person and grant set.
 *
 * - Suspend / deactivate / remove: impact preview first (GET …/impact); the
 *   preview must name the same member (impactMatches) or nothing is sent.
 *   Deactivate/remove can hand open work to another active member (userId).
 * - Pending accounts: resend (WhatsApp / email / share the link yourself),
 *   activate now, change the contact.
 * - Every write is online only; afterwards the person (and, for self-changes,
 *   the workspace scope) is re-read.
 */

import React, {useCallback, useState} from 'react';
import {Share, StyleSheet, View} from 'react-native';

import {useScopedQuery, type ScopedWriteResult} from '../../../api/scoped';
import {DateField} from '../../../components/DateField';
import {ActionSheetModal as SheetModal, ChipGroup as Chips, ToggleRow} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import {loadDepartmentsPage, loadPeoplePage} from '../../directory/api';
import {loadAssignableRoles} from '../../invitations/api';
import {fetchProjects} from '../../projects/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  activatePendingNow,
  changeRole,
  deactivateMember,
  loadAdminPerson,
  loadImpact,
  loadReporting,
  reactivateMember,
  removeMember,
  requestPasswordReset,
  resendActivation,
  saveReporting,
  setMemberDepartments,
  setMemberProjects,
  setModuleAccess,
  suspendMember,
  updateMemberAccess,
  updatePendingContact,
} from '../api';
import {afterMemberChange, useAdminGrants} from '../hooks';
import {actionVerb, impactLines, impactMatches, memberActions, needsHandover, peopleError, stateLabel, type MemberAction} from '../logic';
import type {AdminPerson, MemberImpact} from '../schemas';

/** Display order of the backend's ALL_WORKSPACE_MODULES registry (rbac/constants/permissions.constant.ts). */
export const WORKSPACE_MODULES = ['tasks', 'projects', 'ideas', 'employees', 'departments', 'clients', 'templates', 'checklists', 'attendance', 'leave', 'hrms', 'approvals', 'automation', 'reports', 'activity', 'time_tracking', 'calendar', 'integrations', 'billing', 'records', 'inventory'] as const;

const MODULE_LABEL: Readonly<Record<string, string>> = {hrms: 'HRMS', time_tracking: 'Time tracking'};

export function moduleLabel(key: string): string {
  return MODULE_LABEL[key] ?? key.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
}

/**
 * Modules an administrator can switch per member (P1-6): the ones this workspace actually uses,
 * as the server reports them in /me/context, plus any the member already has a setting for, so
 * saving never drops a value. Unknown future modules are listed after the known ones. Without a
 * server list, the full known registry is shown; the server validates every change.
 */
export function assignableModules(enabledModules: ReadonlyArray<string> | null | undefined, current: Readonly<Record<string, boolean>> | null | undefined): string[] {
  const base = enabledModules != null && enabledModules.length > 0 ? enabledModules : WORKSPACE_MODULES;
  const wanted = new Set<string>([...base, ...Object.keys(current ?? {})]);
  const known = WORKSPACE_MODULES.filter(m => wanted.has(m));
  const extra = [...wanted].filter(m => !(WORKSPACE_MODULES as ReadonlyArray<string>).includes(m)).sort();
  return [...known, ...extra];
}
const LOGIN_METHOD_LABEL: Record<string, string> = {PASSWORD: 'Password', WHATSAPP_OTP: 'WhatsApp code', EMAIL_OTP: 'Email code', GOOGLE: 'Google'};

type Sheet = MemberAction | null;

export function PersonAdminPanel({scope, memberId, onChanged}: {scope: ConfirmedScope; memberId: string; onChanged: () => void}): React.JSX.Element | null {
  const tokens = useTheme();
  const grants = useAdminGrants(scope);
  const anyGrant = Object.values(grants).some(Boolean);
  const q = useScopedQuery({scope, key: ['person-admin', memberId], enabled: anyGrant, load: useCallback((s: AbortSignal) => loadAdminPerson(scope, memberId, s), [scope, memberId])});
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{tone: 'success' | 'danger'; text: string} | null>(null);
  const [inlineConfirm, setInlineConfirm] = useState<'reactivate' | 'passwordReset' | 'activateNow' | null>(null);

  if (!anyGrant || q.data == null) {
    return null;
  }
  const p = q.data;
  const actions = memberActions(p, grants, scope.accountId);

  const done = (message: string | null): void => {
    setSheet(null);
    setInlineConfirm(null);
    afterMemberChange(scope, p.userId);
    q.refresh();
    onChanged();
    if (message != null) {
      setFeedback({tone: 'success', text: message});
    }
  };

  /** Runs one write; a 403 means access changed mid-session, so the scope is re-checked too. */
  const write = async (work: () => Promise<ScopedWriteResult<unknown> | null>, ok: string | null): Promise<boolean> => {
    if (busy) {
      return false;
    }
    setBusy(true);
    setFeedback(null);
    const r = await work();
    setBusy(false);
    if (r == null || !r.stillCurrent) {
      return false;
    }
    if (!r.result.ok) {
      if (r.result.status === 403) {
        afterMemberChange(scope, scope.accountId);
      }
      setFeedback({
        tone: 'danger',
        text: r.result.isNetworkError
          ? 'You are offline. Administrative changes need a connection.'
          : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined),
      });
      return false;
    }
    done(ok);
    return true;
  };

  const label: Record<MemberAction, string> = {
    changeRole: 'Change role',
    suspend: 'Suspend',
    reactivate: 'Reactivate',
    deactivate: 'Deactivate',
    remove: 'Remove from workspace',
    departments: 'Departments',
    projects: 'Projects',
    access: 'Sign-in access',
    moduleAccess: 'Module access',
    reporting: 'Reporting line',
    passwordReset: 'Ask to reset password',
    activateNow: 'Activate now',
    resendActivation: 'Resend activation',
    editContact: 'Change contact',
  };

  return (
    <View>
      <SectionHeader title="Administration" />
      {feedback != null && (
        <View style={[styles.banner, {backgroundColor: tokens.surfaceSecondary}]}>
          <Text variant="bodySm" color={feedback.tone} accessibilityLiveRegion="polite">
            {feedback.text}
          </Text>
        </View>
      )}
      {inlineConfirm != null && (
        <View style={[styles.banner, {backgroundColor: tokens.surfaceSecondary}]}>
          <Text variant="labelMd" color="primary">
            {inlineConfirm === 'reactivate'
              ? `Reactivate ${p.name}?`
              : inlineConfirm === 'passwordReset'
                ? 'Ask to reset password?'
                : `Activate ${p.name} now?`}
          </Text>
          <Text variant="bodySm" color="secondary">
            {inlineConfirm === 'reactivate'
              ? 'They can open this workspace again with their current role.'
              : inlineConfirm === 'passwordReset'
                ? `${p.name} gets a notice to choose a new password. Their current sessions stay signed in.`
                : 'The account becomes active without them verifying the contact first.'}
          </Text>
          <View style={styles.confirmRow}>
            <Button
              label={inlineConfirm === 'reactivate' ? 'Reactivate' : inlineConfirm === 'passwordReset' ? 'Send reset notice' : 'Activate'}
              size="sm"
              loading={busy}
              onPress={() => {
                if (inlineConfirm === 'reactivate') {
                  void write(() => reactivateMember(scope, p.id), `${p.name} is active again.`);
                } else if (inlineConfirm === 'passwordReset') {
                  void write(() => requestPasswordReset(scope, p.id), 'Reset request sent.');
                } else {
                  void write(() => activatePendingNow(scope, p.id), `${p.name} is active.`);
                }
              }}
            />
            <Button label="Cancel" size="sm" variant="ghost" disabled={busy} onPress={() => setInlineConfirm(null)} />
          </View>
        </View>
      )}
      <ListRow title="Status" meta={stateLabel(p.state)} subtitle={p.role?.name ?? null} />
      {p.pending != null && (
        <ListRow
          title="Activation"
          subtitle={[p.pending.phone ?? p.pending.email, p.pending.deliveryStatus != null ? `delivery ${p.pending.deliveryStatus.toLowerCase()}` : null, p.pending.expiresAt != null ? `expires ${new Date(p.pending.expiresAt).toLocaleDateString()}` : null].filter(Boolean).join(' · ')}
          meta={p.pending.deliveryError != null ? 'Failed' : null}
        />
      )}
      <View style={styles.actions}>
        {actions.map(a => (
          <Button
            key={a}
            label={label[a]}
            size="sm"
            variant={a === 'remove' || a === 'deactivate' || a === 'suspend' ? 'ghost' : 'secondary'}
            disabled={busy}
            accessibilityLabel={`${label[a]} for ${p.name}`}
            onPress={() => {
              if (a === 'reactivate' || a === 'passwordReset' || a === 'activateNow') {
                setInlineConfirm(a);
              } else {
                setInlineConfirm(null);
                setSheet(a);
              }
            }}
          />
        ))}
      </View>
      {actions.length === 0 && (
        <Text variant="bodySm" color="muted" style={styles.pad}>
          {p.isOwner === true ? 'The workspace owner can’t be changed here.' : p.userId === scope.accountId ? 'Ask another administrator to change your own access.' : 'You can view this person but not change them.'}
        </Text>
      )}

      {sheet === 'changeRole' && <RoleSheet scope={scope} person={p} busy={busy} onClose={() => setSheet(null)} onSave={roleId => void write(() => changeRole(scope, p.id, roleId), null)} />}
      {(sheet === 'suspend' || sheet === 'deactivate' || sheet === 'remove') && (
        <ImpactSheet
          scope={scope}
          person={p}
          action={sheet}
          busy={busy}
          onClose={() => setSheet(null)}
          onConfirm={handoverUserId =>
            void write(
              () =>
                sheet === 'suspend'
                  ? suspendMember(scope, p.id)
                  : sheet === 'deactivate'
                    ? deactivateMember(scope, p.id, handoverUserId != null ? {reassignTasksToUserId: handoverUserId} : {})
                    : removeMember(scope, p.id, handoverUserId != null ? {reassignTasksToUserId: handoverUserId} : {}),
              `${p.name}: ${actionVerb(sheet).title.toLowerCase()} done.`,
            )
          }
        />
      )}
      {sheet === 'departments' && <DepartmentsSheet scope={scope} person={p} busy={busy} onClose={() => setSheet(null)} onSave={(primary, links) => void write(() => setMemberDepartments(scope, p.id, primary, links), null)} />}
      {sheet === 'projects' && <ProjectsSheet scope={scope} person={p} busy={busy} onClose={() => setSheet(null)} onSave={links => void write(() => setMemberProjects(scope, p.id, links), null)} />}
      {sheet === 'access' && <AccessSheet person={p} busy={busy} onClose={() => setSheet(null)} onSave={patch => void write(() => updateMemberAccess(scope, p.id, patch), null)} />}
      {sheet === 'moduleAccess' && <ModuleSheet person={p} modules={assignableModules(scope.enabledModules, p.moduleAccess)} busy={busy} onClose={() => setSheet(null)} onSave={m => void write(() => setModuleAccess(scope, p.id, m), null)} />}
      {sheet === 'reporting' && p.userId != null && <ReportingSheet scope={scope} userId={p.userId} busy={busy} onClose={() => setSheet(null)} onSave={patch => void write(() => saveReporting(scope, p.userId as string, patch), null)} />}
      {sheet === 'resendActivation' && (
        <ResendSheet
          person={p}
          busy={busy}
          onClose={() => setSheet(null)}
          onSend={async via => {
            setBusy(true);
            setFeedback(null);
            const r = await resendActivation(scope, p.id, via);
            setBusy(false);
            if (!r.stillCurrent) {
              return;
            }
            if (!r.result.ok) {
              setFeedback({
                tone: 'danger',
                text: r.result.isNetworkError ? 'You are offline.' : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined),
              });
              return;
            }
            const url = r.result.data.activationUrl;
            done(via === 'LINK' ? null : 'Activation sent again.');
            if (via === 'LINK' && url != null) {
              // Only the admin's explicit choice shares the link; it is never shown or stored.
              await Share.share({message: `Activate your account: ${url}`});
            }
          }}
        />
      )}
      {sheet === 'editContact' && <ContactSheet person={p} busy={busy} onClose={() => setSheet(null)} onSave={c => void write(() => updatePendingContact(scope, p.id, c), 'Contact updated. Send the activation again so it reaches the new contact.')} />}
    </View>
  );
}

// ------------------------------------------------------------ sheets

function RoleSheet({scope, person, busy, onClose, onSave}: {scope: ConfirmedScope; person: AdminPerson; busy: boolean; onClose: () => void; onSave: (roleId: string) => void}): React.JSX.Element {
  const roles = useScopedQuery({scope, key: ['roles'], enabled: true, load: useCallback((s: AbortSignal) => loadAssignableRoles(scope, s), [scope])});
  const [roleId, setRoleId] = useState<string | null>(person.role?.id ?? null);
  return (
    <SheetModal visible title="Change role" onClose={onClose} actionLabel="Save" busy={busy} onAction={() => roleId != null && roleId !== person.role?.id && onSave(roleId)}>
      <Text variant="bodySm" color="secondary">
        {person.name} currently has {person.role?.name ?? 'no role'}. You can only grant roles up to your own access.
      </Text>
      {roles.data == null ? (
        roles.status === 'loading' ? (
          <SkeletonList rows={2} leading="none" label="Loading roles" />
        ) : (
          <Text variant="bodySm" color="muted">
            {roles.error ?? 'Roles could not be loaded.'}
          </Text>
        )
      ) : (
        <Chips label="Role" options={roles.data.filter(r => r.key !== 'OWNER').map(r => ({value: r.id, label: r.name}))} value={roleId} onChange={setRoleId} />
      )}
    </SheetModal>
  );
}

function ImpactSheet({scope, person, action, busy, onClose, onConfirm}: {
  scope: ConfirmedScope;
  person: AdminPerson;
  action: 'suspend' | 'deactivate' | 'remove';
  busy: boolean;
  onClose: () => void;
  onConfirm: (handoverUserId: string | null) => void;
}): React.JSX.Element {
  const impact = useScopedQuery<MemberImpact>({scope, key: ['member-impact', person.id], enabled: true, load: useCallback((s: AbortSignal) => loadImpact(scope, person.id, s), [scope, person.id])});
  const people = useScopedQuery({scope, key: ['people', 'handover'], enabled: action !== 'suspend', load: useCallback((s: AbortSignal) => loadPeoplePage(scope, '', 0, s), [scope])});
  const [handover, setHandover] = useState<string | null>(null);
  const verb = actionVerb(action);
  const i = impact.data;
  const mismatch = i != null && !impactMatches(i, person);
  const candidates = (people.data?.items ?? []).filter(x => x.kind === 'MEMBER' && x.state === 'ACTIVE' && x.userId != null && x.userId !== person.userId);
  return (
    <SheetModal visible title={`${verb.title} ${person.name}`} onClose={onClose}>
      <Text variant="bodyMd">{verb.effect}</Text>
      {i == null ? (
        <Text variant="bodySm" color={impact.status === 'loading' ? 'muted' : 'danger'}>
          {impact.status === 'loading' ? 'Checking what they own…' : impact.error ?? 'The impact could not be checked, so nothing can be changed.'}
        </Text>
      ) : mismatch ? (
        <Text variant="bodySm" color="danger" accessibilityRole="alert">
          The preview doesn’t match this person. Close and try again.
        </Text>
      ) : (
        <>
          <Text variant="labelSm">Affects {i.employee?.fullName ?? i.user.displayName ?? person.name}</Text>
          {impactLines(i).length === 0 ? (
            <Text variant="bodySm" color="secondary">
              Nothing assigned to them needs attention.
            </Text>
          ) : (
            impactLines(i).map(line => (
              <Text key={line} variant="bodySm">
                • {line}
              </Text>
            ))
          )}
          {action !== 'suspend' && needsHandover(i) && (
            <Chips label="Hand their open tasks and projects to (optional)" options={candidates.map(c => ({value: c.userId as string, label: c.name}))} value={handover} onChange={setHandover} />
          )}
          <Button label={`${verb.button} ${person.name}`} variant="destructive" loading={busy} disabled={busy} onPress={() => onConfirm(handover)} />
        </>
      )}
    </SheetModal>
  );
}

type DeptRole = 'HEAD' | 'MANAGER' | 'MEMBER';

function DepartmentsSheet({scope, person, busy, onClose, onSave}: {scope: ConfirmedScope; person: AdminPerson; busy: boolean; onClose: () => void; onSave: (primary: string | null, links: Array<{departmentId: string; role: DeptRole}>) => void}): React.JSX.Element {
  const depts = useScopedQuery({scope, key: ['departments', 'picker'], enabled: true, load: useCallback((s: AbortSignal) => loadDepartmentsPage(scope, '', 0, s), [scope])});
  const [links, setLinks] = useState<Record<string, DeptRole>>(() => Object.fromEntries((person.departments ?? []).map(d => [d.id, (d.role as DeptRole | null) ?? 'MEMBER'])));
  const [primary, setPrimary] = useState<string | null>(person.departmentId ?? null);
  const list = (depts.data?.items ?? []).filter(d => d.status === 'ACTIVE' || links[d.id] != null);
  return (
    <SheetModal
      visible
      title="Departments"
      onClose={onClose}
      actionLabel="Save"
      busy={busy}
      onAction={() => onSave(primary != null && links[primary] != null ? primary : null, Object.entries(links).map(([departmentId, role]) => ({departmentId, role})))}
    >
      {list.length === 0 && (
        depts.status === 'loading' ? (
          <SkeletonList rows={2} leading="none" label="Loading departments" />
        ) : (
          <Text variant="bodySm" color="muted">
            No departments yet.
          </Text>
        )
      )}
      {list.map(d => (
        <View key={d.id} style={styles.block}>
          <ToggleRow
            label={d.name}
            value={links[d.id] != null}
            onChange={on =>
              setLinks(prev => {
                const next = {...prev};
                if (on) {
                  next[d.id] = 'MEMBER';
                } else {
                  delete next[d.id];
                }
                return next;
              })
            }
          />
          {links[d.id] != null && (
            <>
              <Chips label={`Role in ${d.name}`} options={[{value: 'MEMBER', label: 'Member'}, {value: 'MANAGER', label: 'Manager'}, {value: 'HEAD', label: 'Head'}]} value={links[d.id] ?? 'MEMBER'} onChange={r => setLinks(prev => ({...prev, [d.id]: r}))} />
              <ToggleRow label="Primary department" value={primary === d.id} onChange={on => setPrimary(on ? d.id : null)} />
            </>
          )}
        </View>
      ))}
    </SheetModal>
  );
}

type ProjectRole = 'MANAGER' | 'TEAM_LEAD' | 'MEMBER' | 'VIEWER';

function ProjectsSheet({scope, person, busy, onClose, onSave}: {scope: ConfirmedScope; person: AdminPerson; busy: boolean; onClose: () => void; onSave: (links: Array<{projectId: string; role: ProjectRole}>) => void}): React.JSX.Element {
  const projects = useScopedQuery({scope, key: ['projects', 'picker'], enabled: true, load: useCallback((s: AbortSignal) => fetchProjects(scope, {}, s), [scope])});
  const direct = (person.projects ?? []).filter(p => p.inherited !== true);
  const [links, setLinks] = useState<Record<string, ProjectRole>>(() => Object.fromEntries(direct.map(p => [p.id, (['MANAGER', 'TEAM_LEAD', 'MEMBER', 'VIEWER'].includes(p.role ?? '') ? p.role : 'MEMBER') as ProjectRole])));
  return (
    <SheetModal visible title="Projects" onClose={onClose} actionLabel="Save" busy={busy} onAction={() => onSave(Object.entries(links).map(([projectId, role]) => ({projectId, role})))}>
      <Text variant="caption" color="muted">
        Projects they reach through a department or team stay as they are.
      </Text>
      {(projects.data ?? []).map(pr => (
        <View key={pr.id} style={styles.block}>
          <ToggleRow
            label={pr.name}
            value={links[pr.id] != null}
            onChange={on =>
              setLinks(prev => {
                const next = {...prev};
                if (on) {
                  next[pr.id] = 'MEMBER';
                } else {
                  delete next[pr.id];
                }
                return next;
              })
            }
          />
          {links[pr.id] != null && (
            <Chips label={`Role in ${pr.name}`} options={[{value: 'VIEWER', label: 'Viewer'}, {value: 'MEMBER', label: 'Member'}, {value: 'TEAM_LEAD', label: 'Team lead'}, {value: 'MANAGER', label: 'Manager'}]} value={links[pr.id] ?? 'MEMBER'} onChange={r => setLinks(prev => ({...prev, [pr.id]: r}))} />
          )}
        </View>
      ))}
    </SheetModal>
  );
}

function AccessSheet({person, busy, onClose, onSave}: {person: AdminPerson; busy: boolean; onClose: () => void; onSave: (patch: {allowedLoginMethods?: string[]; accessExpiresAt?: string | null}) => void}): React.JSX.Element {
  const all = Object.keys(LOGIN_METHOD_LABEL);
  const [methods, setMethods] = useState<string[]>(person.allowedLoginMethods ?? all);
  const [expiry, setExpiry] = useState(person.expiresAt != null ? person.expiresAt.slice(0, 10) : '');
  const expiryValid = expiry === '' || (/^\d{4}-\d{2}-\d{2}$/.test(expiry) && Date.parse(`${expiry}T23:59:59Z`) > Date.now());
  return (
    <SheetModal
      visible
      title="Sign-in access"
      onClose={onClose}
      actionLabel="Save"
      busy={busy}
      onAction={() => expiryValid && methods.length > 0 && onSave({allowedLoginMethods: methods, accessExpiresAt: expiry === '' ? null : `${expiry}T23:59:59.000Z`})}
    >
      <Text variant="bodySm" color="secondary">
        Which sign-in methods {person.name} may use in this workspace.
      </Text>
      {all.map(m => (
        <ToggleRow key={m} label={LOGIN_METHOD_LABEL[m] ?? m} value={methods.includes(m)} onChange={on => setMethods(prev => (on ? [...prev, m] : prev.filter(x => x !== m)))} />
      ))}
      {methods.length === 0 && (
        <Text variant="caption" color="danger">
          Keep at least one method.
        </Text>
      )}
      <DateField
        label="Access ends on (optional)"
        value={expiry}
        minDate={new Date().toISOString().slice(0, 10)}
        clearable
        error={expiryValid ? null : 'Choose a future expiry date.'}
        onChange={setExpiry}
      />
    </SheetModal>
  );
}

function ModuleSheet({person, modules, busy, onClose, onSave}: {person: AdminPerson; modules: ReadonlyArray<string>; busy: boolean; onClose: () => void; onSave: (m: Record<string, boolean>) => void}): React.JSX.Element {
  const [access, setAccess] = useState<Record<string, boolean>>(person.moduleAccess ?? {});
  return (
    <SheetModal visible title="Module access" onClose={onClose} actionLabel="Save" busy={busy} onAction={() => onSave(access)}>
      <Text variant="bodySm" color="secondary">
        Turn a module off to hide it from {person.name} even if their role allows it. Modules the workspace doesn’t use stay hidden anyway.
      </Text>
      {modules.map(m => (
        <ToggleRow key={m} label={moduleLabel(m)} value={access[m] !== false} onChange={on => setAccess(prev => ({...prev, [m]: on}))} />
      ))}
    </SheetModal>
  );
}

function ReportingSheet({scope, userId, busy, onClose, onSave}: {scope: ConfirmedScope; userId: string; busy: boolean; onClose: () => void; onSave: (patch: {reportingManagerId: string | null; designation: string | null}) => void}): React.JSX.Element {
  const r = useScopedQuery({scope, key: ['reporting', userId], enabled: true, load: useCallback((s: AbortSignal) => loadReporting(scope, userId, s), [scope, userId])});
  const people = useScopedQuery({scope, key: ['people', 'managers'], enabled: true, load: useCallback((s: AbortSignal) => loadPeoplePage(scope, '', 0, s), [scope])});
  const [manager, setManager] = useState<string | null | undefined>(undefined);
  const [designation, setDesignation] = useState<string | null>(null);
  const d = r.data;
  const currentManager = manager === undefined ? d?.reportingManager?.id ?? null : manager;
  const managers = (people.data?.items ?? []).filter(x => x.kind === 'MEMBER' && x.state === 'ACTIVE' && x.userId != null && x.userId !== userId);
  return (
    <SheetModal visible title="Reporting line" onClose={onClose} actionLabel={d?.canManage === true ? 'Save' : undefined} busy={busy} onAction={() => onSave({reportingManagerId: currentManager, designation: designation ?? d?.designation ?? null})}>
      {d == null ? (
        r.status === 'loading' ? (
          <SkeletonList rows={3} leading="none" label="Loading reporting line" />
        ) : (
          <Text variant="bodySm" color="muted">
            {r.error ?? 'Could not load.'}
          </Text>
        )
      ) : (
        <>
          {(d.chain ?? []).length > 0 && <Text variant="bodySm">Chain: {(d.chain ?? []).map(c => c.displayName ?? 'Member').join(' → ')}</Text>}
          <Text variant="bodySm">Direct reports: {(d.directReports ?? []).length === 0 ? 'none' : (d.directReports ?? []).map(c => c.displayName ?? 'Member').join(', ')}</Text>
          {d.canManage ? (
            <>
              <Field label="Designation" value={designation ?? d.designation ?? ''} onChangeText={setDesignation} />
              <Chips label="Reports to" options={[{value: '', label: 'Nobody'}, ...managers.map(m => ({value: m.userId as string, label: m.name}))]} value={currentManager ?? ''} onChange={v => setManager(v === '' ? null : v)} />
            </>
          ) : (
            <Text variant="bodySm" color="muted">
              You can view this reporting line but not change it.
            </Text>
          )}
        </>
      )}
    </SheetModal>
  );
}

function ResendSheet({person, busy, onClose, onSend}: {person: AdminPerson; busy: boolean; onClose: () => void; onSend: (via: 'WHATSAPP' | 'EMAIL' | 'LINK') => void}): React.JSX.Element {
  return (
    <SheetModal visible title="Resend activation" onClose={onClose}>
      <Text variant="bodySm" color="secondary">
        Sending again replaces the previous link.
      </Text>
      {person.pending?.phone != null && <Button label="Send on WhatsApp" loading={busy} onPress={() => onSend('WHATSAPP')} />}
      {person.pending?.email != null && <Button label="Send by email" variant="secondary" loading={busy} onPress={() => onSend('EMAIL')} />}
      <Button label="Share the link myself" variant="ghost" loading={busy} onPress={() => onSend('LINK')} />
    </SheetModal>
  );
}

function ContactSheet({person, busy, onClose, onSave}: {person: AdminPerson; busy: boolean; onClose: () => void; onSave: (c: {email?: string; phoneNumber?: string}) => void}): React.JSX.Element {
  const [email, setEmail] = useState(person.pending?.email ?? '');
  const [phone, setPhone] = useState(person.pending?.phone ?? '');
  return (
    <SheetModal visible title="Change contact" onClose={onClose} actionLabel="Save" busy={busy} onAction={() => onSave({...(email.trim() !== '' ? {email: email.trim()} : {}), ...(phone.trim() !== '' ? {phoneNumber: phone.trim()} : {})})}>
      <Text variant="bodySm" color="secondary">
        Only before {person.name} activates. They verify the new contact when activating.
      </Text>
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
      <Field label="Mobile (with country code, +…)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  banner: {
    marginHorizontal: spacing.base,
    marginBottom: spacing.xs,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  block: {gap: spacing.xs},
  confirmRow: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs},
  pad: {paddingHorizontal: spacing.base},
});
