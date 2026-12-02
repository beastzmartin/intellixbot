'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { approvalsApi, Delegation } from '@/lib/api/approvals.api';
import { projectsApi } from '@/lib/api/projects.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { CHECKPOINT_SHORT } from '@/lib/approvals/helpers';
import { useAuth } from '@/lib/auth/AuthContext';
import { area, Choice, Confirm, field, Label, Note, People, Picker, Toggle } from './shared';

const STATE: Record<string, string> = { ACTIVE: 'Active', SCHEDULED: 'Scheduled', EXPIRED: 'Expired', ENDED: 'Ended' };
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function DelegationsPanel({ workspaceId, canCreate, canManage }: { workspaceId: string; canCreate: boolean; canManage: boolean }) {
  const { user } = useAuth();
  const [list, setList] = useState<Delegation[] | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [ending, setEnding] = useState<Delegation | null>(null);
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<{ members: Choice[]; departments: Choice[]; projects: Choice[] }>({ members: [], departments: [], projects: [] });
  const blank = () => ({ from: [] as string[], to: [] as string[], start: local(new Date()), end: local(new Date(Date.now() + 7 * 86_400_000)), departments: [] as string[], projects: [] as string[], types: [] as string[], reason: '', existing: false });
  const [f, setF] = useState(blank);
  const load = useCallback(() => approvalsApi.delegations(workspaceId).then(setList).catch((e) => { setError(e.message); setList([]); }), [workspaceId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!open) return;
    setF(blank());
    Promise.all([workspacesApi.getMembers(workspaceId).catch(() => []), workspacesApi.getDepartments(workspaceId).catch(() => []), projectsApi.getProjects(workspaceId).catch(() => [])]).then(([m, d, p]) => setChoices({ members: (m as any[]).map((x) => ({ id: x.userId || x.id, name: x.user?.displayName || x.displayName || 'Member' })), departments: d.map((x: any) => ({ id: x.id, name: x.name })), projects: (p as any[]).map((x) => ({ id: x.id, name: x.name })) }));
  }, [open, workspaceId]);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await approvalsApi.createDelegation(workspaceId, { primaryUserId: f.from[0] && f.from[0] !== user?.id ? f.from[0] : undefined, backupUserId: f.to[0], startDate: new Date(f.start).toISOString(), endDate: new Date(f.end).toISOString(), departmentIds: f.departments, projectIds: f.projects, approvalTypes: f.types, reason: f.reason || undefined, applyToExisting: f.existing });
      setNote(`Delegated to ${r.backupUser.displayName}.${r.movedRequests ? ` ${r.movedRequests} pending ${r.movedRequests === 1 ? 'request was' : 'requests were'} handed over.` : ''}`);
      setOpen(false);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">While a delegation is active, approvals go to the other person. It ends by itself, and what is still undecided comes back.</p>
        {canCreate && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden /> Delegate</Button>}
      </div>
      {error && !open && <Note bad text={error} onClose={() => setError('')} />}
      {note && <Note text={note} onClose={() => setNote('')} />}
      {!list ? <Skeleton className="h-24 w-full" /> : !list.length ? <p className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">Nothing is delegated.</p> : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {list.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2"><People list={[d.primaryUser]} /><span className="text-muted-foreground">to</span><People list={[d.backupUser]} /></div>
                <p className="text-xs text-muted-foreground">{new Date(d.startDate).toLocaleString()} to {new Date(d.endDate).toLocaleString()}{d.reason ? `, ${d.reason}` : ''}{d.departmentIds.length || d.projectIds.length || d.approvalTypes.length ? ', limited' : ''}</p>
              </div>
              <div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{STATE[d.state] || d.state}</span>{['ACTIVE', 'SCHEDULED'].includes(d.state) && (d.primaryUserId === user?.id || canManage) && <Button size="sm" variant="ghost" onClick={() => setEnding(d)}>End</Button>}</div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title="Delegate approvals">
        <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {error && <Note bad text={error} />}
          {canManage && <Label text="On behalf of"><Picker label="On behalf of" multiple={false} options={choices.members} value={f.from} onChange={(from) => setF({ ...f, from })} placeholder="Me" /></Label>}
          <Label text="Delegate to"><Picker label="Delegate to" multiple={false} options={choices.members.filter((m) => m.id !== (f.from[0] || user?.id))} value={f.to} onChange={(to) => setF({ ...f, to })} /></Label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Label text="From" htmlFor="d-start"><input id="d-start" type="datetime-local" className={field} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Label>
            <Label text="Until" htmlFor="d-end"><input id="d-end" type="datetime-local" className={field} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Label>
            <Label text="Departments"><Picker label="Departments" options={choices.departments} value={f.departments} onChange={(departments) => setF({ ...f, departments })} placeholder="All" /></Label>
            <Label text="Projects"><Picker label="Projects" options={choices.projects} value={f.projects} onChange={(projects) => setF({ ...f, projects })} placeholder="All" /></Label>
          </div>
          <Label text="Kinds of approval"><Picker label="Kinds of approval" options={Object.entries(CHECKPOINT_SHORT).map(([id, name]) => ({ id, name }))} value={f.types} onChange={(types) => setF({ ...f, types })} placeholder="All" /></Label>
          <Label text="Reason" htmlFor="d-reason"><textarea id="d-reason" rows={2} className={area} value={f.reason} maxLength={500} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Label>
          <Toggle label="Also hand over what is already pending" checked={f.existing} onChange={(existing) => setF({ ...f, existing })} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={busy} disabled={!f.to[0] || !f.start || !f.end}>Delegate</Button></div>
        </form>
      </Dialog>
      <Confirm open={Boolean(ending)} title="End this delegation" text="Approvals that are still undecided go back." action="End" onClose={() => setEnding(null)} onConfirm={async () => { const d = ending!; setEnding(null); try { await approvalsApi.endDelegation(d.id); } catch (e) { setError((e as Error).message); } load(); }} />
    </div>
  );
}
