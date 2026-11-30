'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { Modal } from '@/components/auth/AuthDialogs';
import { Choice, Drawer, Field, LoadState, PageHeader, Panel, PlainTable, Status } from '@/components/admin/kit';
import { label, when } from '@/lib/admin/format';
import { saasApi } from '@/lib/api/saas.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function SupportPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const [tickets, setTickets] = useState<any[] | null>(null);
  const [grants, setGrants] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const business = (activeWorkspace?.type || '').toUpperCase() !== 'PERSONAL';
  const decides = business && hasPermission('settings.security');
  const load = useCallback(() => {
    saasApi.tickets().then((t) => { setTickets(t); setError(null); }, (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    setGrants([]);
    if (decides && activeWorkspaceId) saasApi.grants(activeWorkspaceId).then(setGrants, () => undefined);
  }, [decides, activeWorkspaceId]);
  const decide = (id: string, d: string) => saasApi.decideGrant(activeWorkspaceId as string, id, d).then(setGrants, (e) => setError(e.message));
  return (
    <>
      <PageHeader title="Support" hint="Your requests are visible only to you and the support team." actions={<Button onClick={() => setCreating(true)}>New request</Button>} />
      {error && tickets && <Notice className="mb-4">{error}</Notice>}
      <div className="space-y-6">
        {decides && grants.length > 0 && (
          <Panel title="Support access to this workspace" hint="Read-only and limited to what is listed. It ends automatically, and you can end it at any time.">
            <PlainTable rows={grants} empty="" columns={[{ key: 'reason', name: 'Reason' }, { key: 'scope', name: 'What they can see', render: (g) => g.scope.map(label).join(', ') }, { key: 'hours', name: 'Duration', render: (g) => `${g.hours} h` }, { key: 'status', name: 'Status', render: (g) => <Status value={g.status} /> }, { key: 'e', name: 'Ends', render: (g) => when(g.expiresAt) }, { key: 'u', name: 'Opened', right: true, render: (g) => g.useCount }, { key: 'x', name: 'Actions', render: (g) => g.status === 'REQUESTED' ? <div className="flex gap-1"><Button size="sm" onClick={() => decide(g.id, 'APPROVE')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(g.id, 'DENY')}>Decline</Button></div> : g.status === 'APPROVED' ? <Button size="sm" variant="destructive" onClick={() => decide(g.id, 'REVOKE')}>End access</Button> : null }]} />
          </Panel>
        )}
        <LoadState error={error} loading={!tickets} has={Boolean(tickets)} onRetry={load}>
          <Panel title="Your requests"><PlainTable rows={tickets || []} empty="You have no support requests." onRow={(t) => setOpen(t.id)} columns={[{ key: 'subject', name: 'Request', render: (t) => `#${t.number} ${t.subject}` }, { key: 'category', name: 'Category', render: (t) => label(t.category) }, { key: 'status', name: 'Status', render: (t) => <Status value={t.status} /> }, { key: 'updatedAt', name: 'Updated', render: (t) => when(t.updatedAt) }]} /></Panel>
        </LoadState>
      </div>
      {creating && <NewTicket workspaceId={business ? activeWorkspaceId : null} workspaceName={activeWorkspace?.name} onClose={() => setCreating(false)} onDone={(t) => { setCreating(false); load(); setOpen(t.id); }} />}
      {open && <Ticket id={open} onClose={() => { setOpen(null); load(); }} />}
    </>
  );
}

function NewTicket({ workspaceId, workspaceName, onClose, onDone }: { workspaceId: string | null; workspaceName?: string; onClose: () => void; onDone: (t: any) => void }) {
  const [f, setF] = useState({ category: 'TECHNICAL', subject: '', body: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="New support request" description={workspaceId ? `About ${workspaceName}` : undefined} onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { onDone(await saasApi.openTicket({ ...f, ...(workspaceId ? { workspaceId } : {}) })); } catch (x) { setErr((x as Error).message); setBusy(false); } }}>
        <Choice name="Category" value={f.category} onChange={(v) => setF({ ...f, category: v })} options={[['TECHNICAL', 'Technical issue'], ['BILLING', 'Billing issue'], ['FEATURE_REQUEST', 'Feature request'], ['ACCOUNT_ACCESS', 'Account access'], ['INTEGRATION', 'Integration problem'], ['GENERAL', 'General question']]} />
        <Field name="Subject" required value={f.subject} onChange={(v) => setF({ ...f, subject: v })} />
        <Field name="What happened?" required rows={5} value={f.body} onChange={(v) => setF({ ...f, body: v })} hint="Do not include passwords or verification codes." />
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Close</Button><Button type="submit" loading={busy} disabled={f.subject.trim().length < 3 || f.body.trim().length < 5}>Send request</Button></div>
      </form>
    </Modal>
  );
}

function Ticket({ id, onClose }: { id: string; onClose: () => void }) {
  const [t, setT] = useState<any>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    saasApi.ticket(id).then(setT, (e) => setErr(e.message));
  }, [id]);
  useEffect(load, [load]);
  return (
    <Drawer title={t ? `#${t.number} ${t.subject}` : 'Request'} subtitle={t && <Status value={t.status} />} onClose={onClose}>
      <LoadState error={err} loading={!t} has={Boolean(t)} onRetry={load}>
        {t && (
          <>
            <ol className="space-y-3">{t.messages.map((m: any) => <li key={m.id} className="rounded-xl border border-border bg-surface p-3 text-sm"><p className="mb-1 text-xs text-muted-foreground">{m.author} · {when(m.createdAt)}</p><p className="whitespace-pre-wrap break-words">{m.body}</p></li>)}</ol>
            {err && <Notice>{err}</Notice>}
            {t.status === 'CLOSED' ? <Notice tone="info">This request is closed. Open a new one if you need more help.</Notice> : (
              <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { setT(await saasApi.replyTicket(id, body)); setBody(''); setErr(null); } catch (x) { setErr((x as Error).message); } setBusy(false); }}>
                <Field name="Reply" rows={4} value={body} onChange={setBody} />
                <Button type="submit" loading={busy} disabled={!body.trim()}>Send reply</Button>
              </form>
            )}
          </>
        )}
      </LoadState>
    </Drawer>
  );
}
