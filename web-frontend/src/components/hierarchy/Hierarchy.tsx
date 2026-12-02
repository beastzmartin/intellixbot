'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Choice, field, Label, Note, People, Picker, Toggle } from '@/components/approvals/shared';
import { approvalsApi, hierarchyApi, Person } from '@/lib/api/approvals.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { POSITION_TEXT } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';

const POSITIONS = ['HEAD', 'MANAGER', 'ASSISTANT_MANAGER', 'TEAM_LEAD', 'QUALITY_REVIEWER', 'BACKUP_APPROVER'];
const ids = (list: Person[] = []) => list.map((p) => p.id);
const useMembers = (workspaceId: string) => {
  const [members, setMembers] = useState<Choice[]>([]);
  useEffect(() => {
    workspacesApi.getMembers(workspaceId).then((m: any[]) => setMembers(m.map((x) => ({ id: x.userId || x.id, name: x.user?.displayName || x.displayName || 'Member', note: x.designation })))).catch(() => setMembers([]));
  }, [workspaceId]);
  return members;
};

/** Positions, default approval policy and department permissions of one department. */
export function DepartmentStructure({ departmentId, workspaceId }: { departmentId: string; workspaceId: string }) {
  const members = useMembers(workspaceId);
  const [d, setD] = useState<any>(null);
  const [roles, setRoles] = useState<Record<string, string[]>>({});
  const [rule, setRule] = useState<string[]>([]);
  const [perms, setPerms] = useState<Record<string, string[]>>({});
  const [rules, setRules] = useState<Choice[]>([]);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const take = useCallback((x: any) => {
    setD(x);
    setRoles(Object.fromEntries(POSITIONS.map((p) => [p, ids(x.roles[p])])));
    setRule(x.defaultApprovalWorkflowId ? [x.defaultApprovalWorkflowId] : []);
    setPerms(x.rolePermissions || {});
  }, []);
  useEffect(() => { hierarchyApi.department(departmentId).then(take).catch((e) => setMsg({ text: e.message, bad: true })); }, [departmentId, take]);
  useEffect(() => { approvalsApi.listWorkflows(workspaceId).then((l) => setRules(l.map((r) => ({ id: r.id, name: r.name })))).catch(() => setRules([])); }, [workspaceId]);
  if (!d) return msg ? <Note bad text={msg.text} /> : <Skeleton className="h-40 w-full" />;
  const save = async () => {
    setBusy(true);
    try {
      take(await hierarchyApi.saveDepartment(departmentId, { roles, defaultApprovalWorkflowId: rule[0] || null, rolePermissions: perms }));
      setMsg({ text: 'Saved.' });
    } catch (e) { setMsg({ text: (e as Error).message, bad: true }); }
    setBusy(false);
  };
  return (
    <section className="space-y-5 rounded-2xl border border-border bg-surface p-5">
      <div>
        <h3 className="text-base font-medium">Positions</h3>
        <p className="text-sm text-muted-foreground">Positions decide who reviews work. They do not change anybody&apos;s workspace role.</p>
      </div>
      {msg && <Note text={msg.text} bad={msg.bad} onClose={() => setMsg(null)} />}
      {d.canManage ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">{POSITIONS.map((p) => <Label key={p} text={POSITION_TEXT[p]}><Picker label={POSITION_TEXT[p]} options={members} value={roles[p] || []} onChange={(v) => setRoles({ ...roles, [p]: v })} placeholder="Nobody" /></Label>)}</div>
          <Label text="Default approval policy" hint="Used for tasks of this department when no rule and no project policy applies"><Picker label="Default approval policy" multiple={false} options={rules} value={rule} onChange={setRule} placeholder="None" /></Label>
          <Label text="These positions see the approval requests of the department">
            <div className="grid gap-x-6 sm:grid-cols-3">{POSITIONS.map((p) => <Toggle key={p} label={POSITION_TEXT[p]} checked={(perms[p] || []).includes('approval.view_department')} onChange={(v) => setPerms({ ...perms, [p]: v ? ['approval.view_department'] : [] })} />)}</div>
          </Label>
          <div className="flex justify-end"><Button loading={busy} onClick={save}>Save positions</Button></div>
        </>
      ) : (
        <dl className="space-y-2">{POSITIONS.map((p) => <div key={p} className="grid grid-cols-[10rem_1fr] gap-3 text-sm"><dt className="text-muted-foreground">{POSITION_TEXT[p]}</dt><dd><People list={d.roles[p]} empty="Nobody" /></dd></div>)}</dl>
      )}
      {(d.parent || d.children.length > 0) && <p className="text-sm text-muted-foreground">{d.parent ? `Part of ${d.parent.name}. ` : ''}{d.children.length ? `Sub-departments: ${d.children.map((c: any) => c.name).join(', ')}` : ''}</p>}
    </section>
  );
}

/** Reporting line, positions and approval duties of one person. */
export function MemberReporting({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const members = useMembers(workspaceId);
  const [departments, setDepartments] = useState<Choice[]>([]);
  const [d, setD] = useState<any>(null);
  const [f, setF] = useState<{ manager: string[]; second: string[]; lead: string[]; primary: string[]; more: string[]; designation: string }>({ manager: [], second: [], lead: [], primary: [], more: [], designation: '' });
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const take = useCallback((x: any) => {
    setD(x);
    const one = (p: any) => (p ? [p.id] : []);
    setF({ manager: one(x.reportingManager), second: one(x.secondaryManager), lead: one(x.teamLead), primary: one(x.primaryDepartment), more: x.additionalDepartments.map((a: any) => a.id), designation: x.designation || '' });
  }, []);
  useEffect(() => { hierarchyApi.person(workspaceId, userId).then(take).catch((e) => setMsg({ text: e.message, bad: true })); }, [workspaceId, userId, take]);
  useEffect(() => { workspacesApi.getDepartments(workspaceId).then((l: any[]) => setDepartments(l.map((x) => ({ id: x.id, name: x.name })))).catch(() => setDepartments([])); }, [workspaceId]);
  if (!d) return msg ? <Note bad text={msg.text} /> : <Skeleton className="h-32 w-full" />;
  const others = members.filter((m) => m.id !== userId);
  const save = async () => {
    setBusy(true);
    try {
      take(await hierarchyApi.savePerson(workspaceId, userId, { reportingManagerId: f.manager[0] || null, secondaryManagerId: f.second[0] || null, teamLeadId: f.lead[0] || null, designation: f.designation || null, primaryDepartmentId: f.primary[0] || null, additionalDepartmentIds: f.more }));
      setMsg({ text: 'Saved.' });
    } catch (e) { setMsg({ text: (e as Error).message, bad: true }); }
    setBusy(false);
  };
  const row = (t: string, v: React.ReactNode) => <div className="grid grid-cols-[9rem_1fr] gap-3 py-1 text-sm"><dt className="text-muted-foreground">{t}</dt><dd className="min-w-0">{v}</dd></div>;
  return (
    <section className="space-y-4">
      <h3 className="text-sm font-medium">Reporting and approvals</h3>
      {msg && <Note text={msg.text} bad={msg.bad} onClose={() => setMsg(null)} />}
      {d.chain.length > 0 && <p className="text-sm text-muted-foreground">Reports to {d.chain.map((c: any) => c.displayName).join(', then ')}</p>}
      {d.canManage && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Label text="Reporting manager"><Picker label="Reporting manager" multiple={false} options={others} value={f.manager} onChange={(manager) => setF({ ...f, manager })} placeholder="Nobody" /></Label>
            <Label text="Secondary reporting manager"><Picker label="Secondary reporting manager" multiple={false} options={others} value={f.second} onChange={(second) => setF({ ...f, second })} placeholder="Nobody" /></Label>
            <Label text="Team lead"><Picker label="Team lead" multiple={false} options={others} value={f.lead} onChange={(lead) => setF({ ...f, lead })} placeholder="Nobody" /></Label>
            <Label text="Designation"><input className={field} value={f.designation} maxLength={120} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Label>
            <Label text="Primary department"><Picker label="Primary department" multiple={false} options={departments} value={f.primary} onChange={(primary) => setF({ ...f, primary })} placeholder="None" /></Label>
            <Label text="Additional departments"><Picker label="Additional departments" options={departments.filter((x) => x.id !== f.primary[0])} value={f.more} onChange={(more) => setF({ ...f, more })} placeholder="None" /></Label>
          </div>
          <div className="flex justify-end"><Button size="sm" loading={busy} onClick={save}>Save reporting</Button></div>
        </div>
      )}
      <dl>
        {!d.canManage && row('Reporting manager', d.reportingManager?.displayName || 'Nobody')}
        {!d.canManage && row('Team lead', d.teamLead?.displayName || 'Nobody')}
        {row('Direct reports', <People list={d.directReports} empty="Nobody" />)}
        {row('Positions', d.positions.map((p: any) => `${POSITION_TEXT[p.role]} of ${p.department.name}`).concat(d.projectRoles.map((p: any) => `${POSITION_TEXT[p.role] || p.role} of ${p.project.name}`)).join(', ') || 'None')}
        {row('Pending approvals', d.pendingApprovals)}
        {row('Delegated', d.delegations.map((x: any) => `to ${x.to.displayName} until ${new Date(x.endDate).toLocaleDateString()}`).join(', ') || 'No')}
      </dl>
    </section>
  );
}

const PROJECT_POSITIONS: Array<[string, string]> = [['MANAGER', 'Project managers'], ['LEAD', 'Project leads'], ['REVIEWER', 'Project reviewers'], ['DEFAULT_APPROVER', 'Default approvers']];
export function ProjectApprovalSettings({ projectId, workspaceId }: { projectId: string; workspaceId: string }) {
  const members = useMembers(workspaceId);
  const [d, setD] = useState<any>(null);
  const [roles, setRoles] = useState<Record<string, string[]>>({});
  const [rule, setRule] = useState<string[]>([]);
  const [miles, setMiles] = useState<any[]>([]);
  const [clients, setClients] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const take = useCallback((x: any) => {
    setD(x);
    setRoles(Object.fromEntries(PROJECT_POSITIONS.map(([k]) => [k, ids(x.roles[k])])));
    setRule(x.approvalWorkflowId ? [x.approvalWorkflowId] : []);
    setMiles(x.milestones);
    setClients(x.clients.filter((c: any) => c.isApprover).map((c: any) => c.id));
  }, []);
  useEffect(() => { hierarchyApi.project(projectId).then(take).catch((e) => setMsg({ text: e.message, bad: true })); }, [projectId, take]);
  if (!d) return msg ? <Note bad text={msg.text} /> : <Skeleton className="h-32 w-full" />;
  const save = async () => {
    setBusy(true);
    try {
      take(await hierarchyApi.saveProject(projectId, { roles, approvalWorkflowId: rule[0] || null, milestones: miles.map((m) => ({ id: m.id, requiresApproval: m.requiresApproval, approvalWorkflowId: m.approvalWorkflowId || null })), clientApproverIds: clients }));
      setMsg({ text: 'Saved.' });
    } catch (e) { setMsg({ text: (e as Error).message, bad: true }); }
    setBusy(false);
  };
  return (
    <fieldset disabled={!d.canManage} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <div><h3 className="text-sm font-medium">Approvals</h3><p className="text-xs text-muted-foreground">Project owner: {d.owner?.displayName || 'Nobody'}</p></div>
      {msg && <Note text={msg.text} bad={msg.bad} onClose={() => setMsg(null)} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {PROJECT_POSITIONS.map(([k, t]) => <Label key={k} text={t}><Picker label={t} disabled={!d.canManage} options={members} value={roles[k] || []} onChange={(v) => setRoles({ ...roles, [k]: v })} placeholder="Nobody" /></Label>)}
        <Label text="Approval policy of the project" hint="Used when no approval rule matches"><Picker label="Approval policy" disabled={!d.canManage} multiple={false} options={d.rules} value={rule} onChange={setRule} placeholder="None" /></Label>
        {d.clients.length > 0 && <Label text="Client approvers" hint={d.externalAllowed ? 'They decide in the client portal' : 'Client approval is turned off in the approval settings'}><Picker label="Client approvers" disabled={!d.canManage || !d.externalAllowed} options={d.clients.map((c: any) => ({ id: c.id, name: c.client?.name || 'Client', note: c.user?.displayName }))} value={clients} onChange={setClients} placeholder="None" /></Label>}
      </div>
      {miles.length > 0 && (
        <Label text="Milestones that need approval">
          <ul className="divide-y divide-border rounded-xl border border-border">
            {miles.map((m, i) => <li key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2"><div className="min-w-[10rem] flex-1"><Toggle label={m.title} checked={m.requiresApproval} disabled={!d.canManage} onChange={(v) => setMiles(miles.map((x, j) => (j === i ? { ...x, requiresApproval: v } : x)))} /></div>{m.requiresApproval && <div className="w-56"><Picker label={`Rule for ${m.title}`} multiple={false} options={d.rules} value={m.approvalWorkflowId ? [m.approvalWorkflowId] : []} onChange={([v]) => setMiles(miles.map((x, j) => (j === i ? { ...x, approvalWorkflowId: v || null } : x)))} placeholder="Project managers" /></div>}</li>)}
          </ul>
        </Label>
      )}
      {d.canManage && <div className="flex justify-end"><Button size="sm" loading={busy} onClick={save}>Save approvals</Button></div>}
    </fieldset>
  );
}

/** Departments and reporting lines as one outline. */
export function OrgChart({ workspaceId }: { workspaceId: string }) {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'departments' | 'people'>('departments');
  useEffect(() => { hierarchyApi.chart(workspaceId).then(setD).catch((e) => setError(e.message)); }, [workspaceId]);
  if (error) return <Note bad text={error} />;
  if (!d) return <Skeleton className="h-40 w-full" />;
  const known = new Set(d.people.map((p: any) => p.id));
  const People_ = ({ parent, seen }: { parent: string | null; seen: string[] }) => {
    const list = d.people.filter((p: any) => (parent ? p.managerId === parent : !p.managerId || !known.has(p.managerId)) && !seen.includes(p.id));
    return list.length ? <ul className={cn('space-y-2', parent && 'ml-3 border-l border-border pl-4 pt-2')}>{list.map((p: any) => <li key={p.id}><div className="flex flex-wrap items-center gap-2"><People list={[p]} /><span className="text-xs text-muted-foreground">{p.designation}</span></div><People_ parent={p.id} seen={[...seen, p.id]} /></li>)}</ul> : null;
  };
  const Dept = ({ parent, seen }: { parent: string | null; seen: string[] }) => {
    const there = new Set(d.departments.map((x: any) => x.id));
    const list = d.departments.filter((x: any) => (parent ? x.parentId === parent : !x.parentId || !there.has(x.parentId)) && !seen.includes(x.id));
    return list.length ? <ul className={cn('space-y-3', parent && 'ml-3 border-l border-border pl-4 pt-3')}>{list.map((x: any) => <li key={x.id}><a href={`/departments/${x.id}`} className="text-sm font-medium hover:underline">{x.name}</a> <span className="text-xs text-muted-foreground">{x.members} {x.members === 1 ? 'member' : 'members'}{x.status !== 'ACTIVE' ? `, ${x.status.toLowerCase()}` : ''}</span><dl className="mt-1 space-y-1">{POSITIONS.filter((p) => x.roles[p]?.length).map((p) => <div key={p} className="flex flex-wrap items-center gap-2 text-sm"><dt className="text-xs text-muted-foreground">{POSITION_TEXT[p]}</dt><dd><People list={x.roles[p]} /></dd></div>)}</dl><Dept parent={x.id} seen={[...seen, x.id]} /></li>)}</ul> : null;
  };
  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-base font-medium">Organization</h2><select className={cn(field, 'w-auto')} aria-label="View" value={view} onChange={(e) => setView(e.target.value as 'people')}><option value="departments">Departments</option><option value="people">Reporting lines</option></select></div>
      {view === 'departments' ? (d.departments.length ? <Dept parent={null} seen={[]} /> : <p className="text-sm text-muted-foreground">No departments yet.</p>) : <People_ parent={null} seen={[]} />}
    </section>
  );
}
