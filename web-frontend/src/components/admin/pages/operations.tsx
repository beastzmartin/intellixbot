'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { saasApi } from '@/lib/api/saas.api';
import { day, label, num, when } from '@/lib/admin/format';
import { useAdminAccess, useOpenParam } from '../AdminShell';
import { ActionDialog, Bars, Check, Choice, DataTable, Drawer, Facts, Field, LoadState, PageHeader, Panel, PlainTable, Row, Status, Tabs, adminSend, useAdmin } from '../kit';
import { AccessRequest } from './workspace-drawer';
import { LoaderPreview } from '@/components/loading/LoaderPreview';
import { LOADER_STYLES } from '@/lib/site/loaderConfig';

const opts = (a: string[]) => a.map((s) => [s, label(s)] as [string, string]);

// ------------------------------------------------------------------ Flags

export function FlagsPage({ modules = false }: { modules?: boolean }) {
  const me = useAdminAccess();
  const { data, error, loading, reload } = useAdmin<any[]>('/flags');
  const [edit, setEdit] = useState<any | null>(null);
  const rows = (data || []).filter((f) => !modules || f.isModule);
  const scope = (f: any) => {
    const r = f.rules || {};
    if (f.mode !== 'RULES') return '—';
    return [r.workspaceIds?.length && `${r.workspaceIds.length} workspaces`, r.planCodes?.length && `plans: ${r.planCodes.join(', ')}`, r.rolloutPercent !== undefined && r.rolloutPercent !== null && `${r.rolloutPercent}% rollout`, r.excludeWorkspaceIds?.length && `${r.excludeWorkspaceIds.length} excluded`].filter(Boolean).join(' · ') || '—';
  };
  const groups = modules ? ['Tasks', 'People', 'Attendance', 'Platform'] : [''];
  return (
    <>
      <PageHeader title={modules ? 'Modules' : 'Feature Flags'} hint={modules ? 'Platform availability of each module. Plans, workspace settings, and user permissions still apply on top.' : 'A flag can only narrow access. It never grants what a plan or a person’s role does not, and turning one off keeps all data.'} />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <div className="space-y-5">
          {groups.map((g) => (
            <Panel key={g} title={g || undefined}>
              <PlainTable
                empty="None."
                rows={rows.filter((f) => !g || f.group === g)}
                columns={[
                  { key: 'name', name: 'Feature', render: (f) => <><div className="font-medium">{f.name}</div>{f.message && <div className="text-xs text-muted-foreground">{f.message}</div>}</> },
                  { key: 'mode', name: 'State', render: (f) => <Status value={f.mode} /> },
                  { key: 'scope', name: 'Applies to', render: scope },
                  { key: 'version', name: 'Version', right: true },
                  { key: 'updatedAt', name: 'Changed', render: (f) => day(f.updatedAt) },
                  { key: 'a', name: 'Actions', render: (f) => <Button size="sm" variant="ghost" onClick={() => setEdit(f)}>{me.can('flags.manage') ? 'Change' : 'History'}</Button> },
                ]}
              />
            </Panel>
          ))}
        </div>
      </LoadState>
      {edit && <FlagDrawer f={edit} onClose={() => { setEdit(null); void reload(); }} />}
    </>
  );
}

const lines = (t: string) => t.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

function FlagDrawer({ f, onClose }: { f: any; onClose: () => void }) {
  const me = useAdminAccess();
  const { data: history } = useAdmin<any[]>(`/flags/${f.id}/history`);
  const { data: plans } = useAdmin<any[]>(me.can('plans.read') ? '/plans' : null);
  const [mode, setMode] = useState(f.mode);
  const [ws, setWs] = useState((f.rules?.workspaceIds || []).join('\n'));
  const [ex, setEx] = useState((f.rules?.excludeWorkspaceIds || []).join('\n'));
  const [codes, setCodes] = useState<string[]>(f.rules?.planCodes || []);
  const [pct, setPct] = useState(f.rules?.rolloutPercent === undefined || f.rules?.rolloutPercent === null ? '' : String(f.rules.rolloutPercent));
  const [message, setMessage] = useState(f.message || '');
  const [saving, setSaving] = useState(false);
  const [back, setBack] = useState<any | null>(null);
  return (
    <Drawer title={f.name} subtitle={<Status value={f.mode} />} onClose={onClose}>
      {me.can('flags.manage') && (
        <div className="space-y-4">
          <Choice name="State" value={mode} onChange={setMode} options={[['ON', 'On for everyone'], ['OFF', 'Off for everyone'], ['RULES', 'Selected workspaces, plans, or rollout'], ['MAINTENANCE', 'Under maintenance']]} />
          {mode === 'RULES' && (
            <>
              <Field name="Workspace IDs" rows={3} value={ws} onChange={setWs} hint="Always on for these. One per line." />
              <fieldset><legend className="mb-2 text-sm font-medium">Only these plans</legend><div className="grid grid-cols-2 gap-2">{(plans || []).map((p) => <Check key={p.code} name={p.name} checked={codes.includes(p.code)} onChange={(v) => setCodes(v ? [...codes, p.code] : codes.filter((c) => c !== p.code))} />)}</div></fieldset>
              <Field name="Rollout percentage" type="number" value={pct} onChange={setPct} placeholder="No rollout" hint="A stable share of workspaces." />
              <Field name="Excluded workspace IDs" rows={2} value={ex} onChange={setEx} />
            </>
          )}
          <Field name="Message (optional)" value={message} onChange={setMessage} />
          <Button onClick={() => setSaving(true)}>Save state</Button>
        </div>
      )}
      <Panel title="History"><PlainTable rows={history || []} empty="No changes yet." columns={[{ key: 'version', name: 'Version' }, { key: 'mode', name: 'State', render: (h) => <Status value={h.mode} /> }, { key: 'changedBy', name: 'By' }, { key: 'reason', name: 'Reason' }, { key: 'createdAt', name: 'When', render: (h) => when(h.createdAt) }, { key: 'a', name: 'Actions', render: (h) => me.can('flags.manage') && <Button size="sm" variant="ghost" onClick={() => setBack(h)}>Restore</Button> }]} /></Panel>
      {saving && <ActionDialog title={`Change ${f.name}`} description="Takes effect within 15 seconds. Data is never deleted." confirm="Apply" danger={mode === 'OFF'} onClose={() => setSaving(false)} onConfirm={async (reason) => { await adminSend('PUT', `/flags/${f.id}`, { mode, reason, message, ...(mode === 'RULES' ? { workspaceIds: lines(ws), excludeWorkspaceIds: lines(ex), planCodes: codes, ...(pct !== '' ? { rolloutPercent: Number(pct) } : {}) } : {}) }); onClose(); }} />}
      {back && <ActionDialog title={`Restore version ${back.version}`} confirm="Restore" onClose={() => setBack(null)} onConfirm={async (reason) => { await adminSend('POST', `/flags/${f.id}/rollback`, { version: back.version, reason }); onClose(); }} />}
    </Drawer>
  );
}

// ---------------------------------------------------------- Integrations

export { IntegrationsPage } from './integrations';

export function MessagingPage({ channel }: { channel: 'whatsapp' | 'email' }) {
  const { data: d, error, loading, reload } = useAdmin<any>(`/messaging/${channel}?limit=1`);
  const wa = channel === 'whatsapp';
  const bars = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => ({ name: label(k), value: v })).sort((a, b) => b.value - a.value);
  return (
    <>
      <PageHeader title={wa ? 'WhatsApp Management' : 'Email Management'} hint="The last 30 days. Message content, one-time codes, and full contacts are not stored." />
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {d && (
          <div className="space-y-6">
            {!d.configured && <Notice tone="info">{wa ? 'IntellixAPI is not configured on the server, so WhatsApp messages are not sent.' : 'No email provider is configured on the server, so emails are not sent.'}</Notice>}
            <div className="grid gap-6 lg:grid-cols-3">
              <Panel title="By purpose"><Bars items={bars(d.byCategory)} empty="No messages." /></Panel>
              <Panel title="By result"><Bars items={bars(d.byStatus)} empty="No messages." /></Panel>
              <Panel title="By workspace"><Bars items={d.perWorkspace.map((w: any) => ({ name: w.name || 'Removed workspace', value: w.count }))} empty="No workspace messages." /></Panel>
            </div>
            {wa && <Panel title="Templates" hint="Approved in WhatsApp Business and set on the server. Limits and charges are set in plans and usage rates. Workspace-owned WhatsApp numbers are not supported yet."><PlainTable rows={d.templates} empty="" columns={[{ key: 'purpose', name: 'Purpose' }, { key: 'template', name: 'Template', render: (t) => t.template || '—' }, { key: 's', name: 'Status', render: (t) => <Status value={t.template ? 'ACTIVE' : 'OFF'} /> }, { key: 'env', name: 'Server setting', render: (t) => <code className="text-xs">{t.env}</code> }]} /></Panel>}
            <DataTable path={`/messaging/${channel}`} searchable={false} pick={(x) => x.log} empty="No messages yet." filters={[{ key: 'status', name: 'Any result', options: opts(['ACCEPTED', 'SENT', 'FAILED', 'UNKNOWN', 'CONFIGURATION_ERROR', 'BLOCKED']) }, { key: 'category', name: 'Any purpose', options: opts(['OTP', 'INVITATION', 'REMINDER', 'APPROVAL', 'REPORT', 'NOTICE', 'SECURITY', 'ANNOUNCEMENT']) }]} columns={[{ key: 'category', name: 'Purpose', render: (m) => label(m.category) }, { key: 'workspace', name: 'Workspace', render: (m) => m.workspace || 'Platform' }, { key: 'recipientMasked', name: 'To' }, { key: 'status', name: 'Result', render: (m) => <><Status value={m.status} />{m.errorMessage && <div className="max-w-64 truncate text-xs text-muted-foreground" title={m.errorMessage}>{m.errorMessage}</div>}</> }, { key: 'createdAt', name: 'When', render: (m) => when(m.createdAt) }]} />
          </div>
        )}
      </LoadState>
    </>
  );
}

// ---------------------------------------------------------- Announcements

export function AnnouncementsPage() {
  const me = useAdminAccess();
  const [edit, setEdit] = useState<Row | null>(null);
  const [act, setAct] = useState<{ a: Row; kind: 'send' | 'cancel' } | null>(null);
  const [key, setKey] = useState(0);
  const manage = me.can('announcements.manage');
  return (
    <>
      <PageHeader title="Announcements" hint="Offers are emailed or sent on WhatsApp only to people who opted in." actions={manage && <Button onClick={() => setEdit({})}>New announcement</Button>} />
      <DataTable path="/announcements" reloadKey={key} filters={[{ key: 'status', name: 'Any status', options: opts(['DRAFT', 'SCHEDULED', 'SENDING', 'SENT', 'CANCELLED']) }]} columns={[{ key: 'title', name: 'Title', render: (a) => <><div className="font-medium">{a.title}</div><div className="text-xs text-muted-foreground">{label(a.type)}</div></> }, { key: 'aud', name: 'Audience', render: (a) => label(a.audience?.kind) }, { key: 'ch', name: 'Channels', render: (a) => a.channels.map(label).join(', ') }, { key: 'status', name: 'Status', render: (a) => <Status value={a.status} /> }, { key: 'res', name: 'Results', render: (a) => a.results.map((r: any) => <div key={r.channel + r.status} className="text-xs">{label(r.channel)}: {label(r.status)} {num(r.count)}</div>) }, { key: 'startsAt', name: 'Starts', render: (a) => when(a.startsAt) }, { key: 'x', name: 'Actions', render: (a) => manage && <div className="flex gap-1">{a.status === 'DRAFT' && <><Button size="sm" variant="ghost" onClick={() => setEdit(a)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => setAct({ a, kind: 'send' })}>Send</Button></>}{['DRAFT', 'SCHEDULED', 'SENT'].includes(a.status) && <Button size="sm" variant="ghost" onClick={() => setAct({ a, kind: 'cancel' })}>{a.status === 'SENT' ? 'Withdraw' : 'Cancel'}</Button>}</div> }]} />
      {edit && <AnnouncementEditor a={edit} onClose={() => setEdit(null)} onSaved={() => setKey(key + 1)} />}
      {act && <ActionDialog reason={false} title={act.kind === 'send' ? `Send “${act.a.title}”` : `Cancel “${act.a.title}”`} description={act.kind === 'send' ? `Goes to ${label(act.a.audience?.kind).toLowerCase()} by ${act.a.channels.map(label).join(', ')}. Messages cannot be unsent.` : 'It is no longer shown in the app. Messages already sent stay sent.'} confirm={act.kind === 'send' ? 'Send' : 'Cancel announcement'} danger={act.kind === 'cancel'} onClose={() => setAct(null)} onConfirm={async () => { await adminSend('POST', `/announcements/${act.a.id}/${act.kind}`); setKey(key + 1); }} />}
    </>
  );
}

function AnnouncementEditor({ a, onClose, onSaved }: { a: Row; onClose: () => void; onSaved: () => void }) {
  const me = useAdminAccess();
  const { data: plans } = useAdmin<any[]>(me.can('plans.read') ? '/plans' : null);
  const local = (d?: string | null) => (d ? new Date(new Date(d).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  const [f, setF] = useState<Record<string, string>>({ type: a.type || 'NEW_FEATURE', title: a.title || '', body: a.body || '', actionUrl: a.actionUrl || '', audience: a.audience?.kind || 'ALL', targets: (a.audience?.targets || []).join('\n'), startsAt: local(a.startsAt), endsAt: local(a.endsAt) });
  const [channels, setChannels] = useState<string[]>(a.channels || ['IN_APP']);
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const needsTargets = ['WORKSPACES', 'PLANS', 'ROLES'].includes(f.audience);
  return (
    <ActionDialog title={a.id ? 'Edit announcement' : 'New announcement'} description="Saved as a draft." reason={false} confirm="Save draft" disabled={f.title.trim().length < 3 || f.body.trim().length < 3 || !channels.length || (needsTargets && !lines(f.targets).length)} onClose={onClose} onConfirm={async () => { await adminSend(a.id ? 'PUT' : 'POST', a.id ? `/announcements/${a.id}` : '/announcements', { type: f.type, title: f.title, body: f.body, ...(f.actionUrl ? { actionUrl: f.actionUrl } : {}), audience: f.audience, targets: needsTargets ? lines(f.targets) : [], channels, ...(f.startsAt ? { startsAt: new Date(f.startsAt).toISOString() } : {}), ...(f.endsAt ? { endsAt: new Date(f.endsAt).toISOString() } : {}) }); onSaved(); }}>
      <Choice name="Type" value={f.type} onChange={set('type')} options={[['MAINTENANCE', 'Maintenance'], ['NEW_FEATURE', 'New feature'], ['RENEWAL', 'Subscription renewal'], ['PROMOTION', 'Promotional offer'], ['SECURITY', 'Security update'], ['INCIDENT', 'System incident']]} />
      <Field name="Title" required value={f.title} onChange={set('title')} />
      <Field name="Message" required rows={4} value={f.body} onChange={set('body')} />
      <Field name="Link" value={f.actionUrl} onChange={set('actionUrl')} placeholder="/billing or https://" />
      <Choice name="Audience" value={f.audience} onChange={set('audience')} options={[['ALL', 'All customers'], ['WORKSPACES', 'Selected workspaces'], ['PLANS', 'Selected plans'], ['TRIAL', 'Trial workspaces'], ['PAID', 'Paid workspaces'], ['ROLES', 'Selected roles']]} />
      {needsTargets && <Field name={f.audience === 'WORKSPACES' ? 'Workspace IDs' : f.audience === 'PLANS' ? 'Plan codes' : 'Role keys'} rows={3} value={f.targets} onChange={set('targets')} hint={f.audience === 'PLANS' && plans ? plans.map((p) => p.code).join(', ') : f.audience === 'ROLES' ? 'For example OWNER, ADMIN, MANAGER, MEMBER' : 'One per line.'} />}
      <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Channels</legend>{[['IN_APP', 'In the app'], ['EMAIL', 'Email'], ['WHATSAPP', 'WhatsApp']].map(([k, n]) => <Check key={k} name={n} checked={channels.includes(k)} onChange={(v) => setChannels(v ? [...channels, k] : channels.filter((c) => c !== k))} />)}<p className="text-xs text-muted-foreground">Mobile push is not available until the mobile app exists.</p></fieldset>
      <div className="grid grid-cols-2 gap-3"><Field name="Starts" type="datetime-local" value={f.startsAt} onChange={set('startsAt')} /><Field name="Ends" type="datetime-local" value={f.endsAt} onChange={set('endsAt')} /></div>
    </ActionDialog>
  );
}

export function NotificationsPage() {
  return (
    <>
      <PageHeader title="Notifications" hint="What actually happened to each announcement delivery." />
      <DataTable path="/announcement-deliveries" searchable={false} filters={[{ key: 'status', name: 'Any result', options: opts(['SENT', 'FAILED', 'SKIPPED', 'CONFIGURATION_ERROR', 'PENDING']) }, { key: 'type', name: 'Any channel', options: opts(['IN_APP', 'EMAIL', 'WHATSAPP']) }]} columns={[{ key: 'a', name: 'Announcement', render: (d) => d.announcement.title }, { key: 'user', name: 'Recipient', render: (d) => d.user || '—' }, { key: 'channel', name: 'Channel', render: (d) => label(d.channel) }, { key: 'status', name: 'Result', render: (d) => <Status value={d.status} /> }, { key: 'detail', name: 'Detail', render: (d) => d.detail || '—' }, { key: 'createdAt', name: 'When', render: (d) => when(d.createdAt) }]} />
    </>
  );
}

// ---------------------------------------------------------------- Support

export function TicketsPage() {
  const me = useAdminAccess();
  const [open, setOpen] = useOpenParam();
  const [tab, setTab] = useState<'tickets' | 'access'>('tickets');
  const [key, setKey] = useState(0);
  return (
    <>
      <PageHeader title="Support Tickets" />
      {me.can('support.access') && <div className="mb-4"><Tabs tabs={[['tickets', 'Tickets'], ['access', 'My support access']]} value={tab} onChange={setTab} /></div>}
      {tab === 'tickets' ? (
        <DataTable path="/tickets" reloadKey={key} onRow={(r) => setOpen(r.id)} filters={[{ key: 'status', name: 'Any status', options: opts(['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED']) }, { key: 'type', name: 'Any priority', options: opts(['LOW', 'NORMAL', 'HIGH', 'URGENT']) }, { key: 'category', name: 'Any category', options: opts(['TECHNICAL', 'BILLING', 'FEATURE_REQUEST', 'ACCOUNT_ACCESS', 'INTEGRATION', 'GENERAL']) }]} columns={[{ key: 'number', name: 'Ticket', sort: true, render: (t) => `#${t.number} ${t.subject}` }, { key: 'user', name: 'Customer', render: (t) => t.user.displayName || t.user.email }, { key: 'w', name: 'Workspace', render: (t) => t.workspace?.name || '—' }, { key: 'category', name: 'Category', render: (t) => label(t.category) }, { key: 'priority', name: 'Priority', render: (t) => <Status value={t.priority} /> }, { key: 'status', name: 'Status', render: (t) => <Status value={t.status} /> }, { key: 'updatedAt', name: 'Updated', sort: true, render: (t) => when(t.updatedAt) }]} />
      ) : (
        <AccessList />
      )}
      {open && tab === 'tickets' && <TicketDrawer id={open} onClose={() => { setOpen(null); setKey(key + 1); }} />}
    </>
  );
}

function AccessList() {
  const { data, error, loading, reload } = useAdmin<any[]>('/support-access');
  const [view, setView] = useState<string | null>(null);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      <Panel hint="Only customer-approved, unexpired access can be opened. Each opening is recorded."><PlainTable rows={data || []} empty="You have not requested access." columns={[{ key: 'w', name: 'Workspace', render: (g) => g.workspace.name }, { key: 'scope', name: 'Scope', render: (g) => g.scope.map(label).join(', ') }, { key: 'status', name: 'Status', render: (g) => <Status value={g.status} /> }, { key: 'expiresAt', name: 'Ends', render: (g) => when(g.expiresAt) }, { key: 'useCount', name: 'Opened', right: true }, { key: 'a', name: 'Actions', render: (g) => g.status === 'APPROVED' && <Button size="sm" onClick={() => setView(g.id)}>Open diagnostics</Button> }]} /></Panel>
      {view && <Diagnostics id={view} onClose={() => { setView(null); void reload(); }} />}
    </LoadState>
  );
}

function Diagnostics({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: d, error, loading, reload } = useAdmin<any>(`/support-access/${id}/diagnostics`);
  return (
    <Drawer title="Support diagnostics" subtitle={d && <span>Read-only until {when(d.expiresAt)}</span>} onClose={onClose}>
      <Notice tone="info">You are viewing customer data with their approval. This is recorded.</Notice>
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {d?.settings && <Panel title="Settings"><Facts items={Object.entries(d.settings).map(([k, v]) => [label(k.replace(/([A-Z])/g, ' $1')), String(v)] as [string, string])} /></Panel>}
        {d?.members && <Panel title="Members"><PlainTable rows={d.members} empty="None." columns={[{ key: 'n', name: 'Name', render: (m) => m.user.displayName }, { key: 'r', name: 'Role', render: (m) => m.role.name }, { key: 'status', name: 'Status', render: (m) => <Status value={m.status} /> }]} /></Panel>}
        {d?.delivery && <Panel title="Message delivery, 30 days"><PlainTable rows={d.delivery} empty="None." columns={[{ key: 'c', name: 'Message', render: (m) => `${label(m.channel)} ${label(m.category).toLowerCase()}` }, { key: 'recipientMasked', name: 'To' }, { key: 'status', name: 'Result', render: (m) => <Status value={m.status} /> }, { key: 'errorMessage', name: 'Error', render: (m) => m.errorMessage || '—' }]} /></Panel>}
        {d?.automation && <Panel title="Failed automations, 30 days"><PlainTable rows={d.automation} empty="None." columns={[{ key: 'triggerEvent', name: 'Trigger' }, { key: 'status', name: 'Result', render: (m) => <Status value={m.status} /> }, { key: 'failureCode', name: 'Code' }, { key: 'createdAt', name: 'When', render: (m) => when(m.createdAt) }]} /></Panel>}
        {d?.tasks && <Panel title="Task counts by priority"><Bars items={d.tasks.map((t: any) => ({ name: label(t.priority), value: t._count }))} /></Panel>}
      </LoadState>
    </Drawer>
  );
}

function TicketDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useAdminAccess();
  const { data: t, error, loading, reload, setData } = useAdmin<any>(`/tickets/${id}`);
  const { data: people } = useAdmin<any[]>('/tickets/assignees');
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [access, setAccess] = useState(false);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    setErr(null);
    try {
      setData(await fn());
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const patch = (b: object) => void run(() => adminSend('PATCH', `/tickets/${id}`, b));
  const manage = me.can('support.manage');
  return (
    <Drawer title={t ? `#${t.number} ${t.subject}` : 'Ticket'} subtitle={t && <><Status value={t.status} /><span>{label(t.category)}</span></>} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(t)} onRetry={reload}>
        {t && (
          <>
            <Facts items={[['Customer', t.user.displayName], ['Contact', t.user.email || t.user.phoneNumber || '—'], ['Workspace', t.workspace ? (t.workspace.type === 'PERSONAL' ? 'Personal workspace' : t.workspace.name) : '—'], ['Opened', when(t.createdAt)]]} />
            {manage && (
              <div className="grid gap-3 sm:grid-cols-3">
                <Choice name="Status" value={t.status} disabled={busy} onChange={(v) => patch({ status: v })} options={opts(['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'])} />
                <Choice name="Priority" value={t.priority} disabled={busy} onChange={(v) => patch({ priority: v })} options={opts(['LOW', 'NORMAL', 'HIGH', 'URGENT'])} />
                <Choice name="Assigned to" value={t.assigneeId || ''} disabled={busy} onChange={(v) => patch({ assigneeId: v || null })} options={[['', 'Nobody'], ...(people || []).map((p) => [p.id, p.displayName || 'Administrator'] as [string, string])]} />
              </div>
            )}
            {err && <Notice>{err}</Notice>}
            <ol className="space-y-3">
              {t.messages.map((m: any) => (
                <li key={m.id} className={m.authorKind === 'SYSTEM' ? 'text-xs text-muted-foreground' : `rounded-xl border p-3 text-sm ${m.isInternal ? 'border-dashed border-warning' : 'border-border bg-surface'}`}>
                  {m.authorKind !== 'SYSTEM' && <p className="mb-1 text-xs text-muted-foreground">{m.author}{m.authorKind === 'ADMIN' ? ' (support)' : ''}{m.isInternal ? ' · internal note' : ''} · {when(m.createdAt)}</p>}
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                </li>
              ))}
            </ol>
            {manage && (
              <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => adminSend('POST', `/tickets/${id}/messages`, { body, internal }))) setBody(''); }}>
                <Field name={internal ? 'Internal note' : 'Reply to the customer'} rows={4} value={body} onChange={setBody} />
                <Check name="Internal note (the customer never sees it)" checked={internal} onChange={setInternal} />
                <div className="flex gap-2">
                  <Button type="submit" loading={busy} disabled={!body.trim()}>{internal ? 'Save note' : 'Send reply'}</Button>
                  {me.can('support.access') && t.workspace && t.workspace.type !== 'PERSONAL' && <Button type="button" variant="secondary" onClick={() => setAccess(true)}>Request support access</Button>}
                </div>
              </form>
            )}
            {t.recentErrors.length > 0 && <Panel title="Recent delivery problems in this workspace"><PlainTable rows={t.recentErrors} empty="" columns={[{ key: 'c', name: 'Message', render: (m) => `${label(m.channel)} ${label(m.category).toLowerCase()}` }, { key: 'status', name: 'Result', render: (m) => <Status value={m.status} /> }, { key: 'e', name: 'Error', render: (m) => m.errorMessage || m.errorCode || '—' }, { key: 'd', name: 'When', render: (m) => when(m.createdAt) }]} /></Panel>}
            {access && <AccessRequest workspaceId={t.workspace.id} ticketId={t.id} onClose={() => setAccess(false)} />}
          </>
        )}
      </LoadState>
    </Drawer>
  );
}

// ------------------------------------------------------------------- Team

export function TeamPage() {
  const me = useAdminAccess();
  const { data, error, loading, reload, setData } = useAdmin<any[]>('/admins');
  const { data: roles } = useAdmin<any>('/roles');
  const [edit, setEdit] = useState<any | null>(null);
  const manage = me.can('admins.manage');
  return (
    <>
      <PageHeader title="Admin Team" hint="Platform access is separate from every workspace role. Two-factor authentication is required." actions={manage && <Button onClick={() => setEdit({})}>Add administrator</Button>} />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <Panel><PlainTable rows={data || []} empty="No administrators." columns={[{ key: 'u', name: 'Administrator', render: (a) => <><div className="font-medium">{a.user.displayName}</div><div className="text-xs text-muted-foreground">{a.user.email || a.user.phoneNumber}</div></> }, { key: 'r', name: 'Role', render: (a) => a.role.name }, { key: 'status', name: 'Status', render: (a) => <Status value={a.status} /> }, { key: 'm', name: 'Two-factor', render: (a) => (a.mfaEnabled ? 'On' : 'Off: access blocked') }, { key: 'l', name: 'Last access', render: (a) => when(a.lastAccessAt) }, { key: 'x', name: 'Actions', render: (a) => manage && !a.isPrimaryOwner && <Button size="sm" variant="ghost" onClick={() => setEdit(a)}>Change</Button> }]} /></Panel>
      </LoadState>
      {edit && roles && <AdminDialog a={edit} roles={roles.roles.filter((r: any) => r.key !== 'PLATFORM_OWNER' && r.permissions.every((p: string) => me.permissions.includes(p)))} onClose={() => setEdit(null)} onSaved={setData} />}
    </>
  );
}

function AdminDialog({ a, roles, onClose, onSaved }: { a: any; roles: any[]; onClose: () => void; onSaved: (d: any) => void }) {
  const [q, setQ] = useState('');
  const [userId, setUserId] = useState('');
  const [roleId, setRoleId] = useState(a.role?.id || '');
  const [status, setStatus] = useState(a.status || 'ACTIVE');
  const { data: users } = useAdmin<any>(!a.id && q.trim().length > 1 ? `/users?status=ACTIVE&limit=10&search=${encodeURIComponent(q.trim())}` : null);
  return (
    <ActionDialog title={a.id ? `Change ${a.user.displayName}` : 'Add administrator'} description={a.id ? undefined : 'The person needs an active, verified account.'} confirm="Save" disabled={!roleId || (!a.id && !userId)} danger={status === 'REVOKED'} onClose={onClose} onConfirm={async (reason) => onSaved(a.id ? await adminSend('PATCH', `/admins/${a.id}`, { roleId, status, reason }) : await adminSend('POST', '/admins', { userId, roleId, reason }))}>
      {!a.id && <><Field name="Find the account" value={q} onChange={setQ} placeholder="Name, email, or number" />{users && <Choice name="Account" value={userId} onChange={setUserId} options={[['', 'Choose an account'], ...users.items.map((u: any) => [u.id, `${u.name || 'Unnamed'} (${u.email || u.phoneNumber})`] as [string, string])]} />}</>}
      <Choice name="Role" value={roleId} onChange={setRoleId} options={[['', 'Choose a role'], ...roles.map((r) => [r.id, r.name] as [string, string])]} hint="Only roles within your own permissions are listed." />
      {a.id && <Choice name="Access" value={status} onChange={setStatus} options={opts(['ACTIVE', 'SUSPENDED', 'REVOKED'])} />}
    </ActionDialog>
  );
}

export function RolesPage() {
  const me = useAdminAccess();
  const { data, error, loading, reload, setData } = useAdmin<any>('/roles');
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Roles & Permissions" hint="System roles are fixed. Custom roles cannot exceed the permissions of the person creating them." actions={me.can('admins.manage') && <Button onClick={() => setEdit({})}>Create role</Button>} />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <Panel><PlainTable rows={data?.roles || []} empty="" columns={[{ key: 'name', name: 'Role', render: (r) => <><div className="font-medium">{r.name}</div><div className="max-w-sm whitespace-normal text-xs text-muted-foreground">{r.description}</div></> }, { key: 'k', name: 'Kind', render: (r) => (r.isSystem ? 'System' : 'Custom') }, { key: 'n', name: 'Permissions', right: true, render: (r) => `${r.permissions.length} of ${data.permissions.length}` }, { key: 'c', name: 'Administrators', right: true, render: (r) => num(r._count.admins) }, { key: 'x', name: 'Actions', render: (r) => <Button size="sm" variant="ghost" onClick={() => setEdit(r)}>{r.isSystem || !me.can('admins.manage') ? 'View' : 'Edit'}</Button> }]} /></Panel>
      </LoadState>
      {edit && data && <RoleDialog r={edit} all={data.permissions} onClose={() => setEdit(null)} onSaved={setData} />}
    </>
  );
}

function RoleDialog({ r, all, onClose, onSaved }: { r: any; all: Array<{ key: string; name: string }>; onClose: () => void; onSaved: (d: any) => void }) {
  const me = useAdminAccess();
  const [name, setName] = useState(r.name || '');
  const [description, setDescription] = useState(r.description || '');
  const [perms, setPerms] = useState<string[]>(r.permissions || []);
  const ro = r.isSystem || !me.can('admins.manage');
  return (
    <ActionDialog title={r.id ? r.name : 'Create role'} reason={!ro} confirm={ro ? 'Close' : 'Save role'} disabled={!ro && (name.trim().length < 2 || !perms.length)} onClose={onClose} onConfirm={async (reason) => { if (!ro) onSaved(await adminSend(r.id ? 'PUT' : 'POST', r.id ? `/roles/${r.id}` : '/roles', { name, description, permissions: perms, reason })); }}>
      {!ro && <><Field name="Name" required value={name} onChange={setName} /><Field name="Description" value={description} onChange={setDescription} /></>}
      <div className="max-h-80 space-y-2 overflow-y-auto">{all.map((p) => <Check key={p.key} name={p.name} disabled={ro || !me.permissions.includes(p.key)} checked={perms.includes(p.key)} onChange={(v) => setPerms(v ? [...perms, p.key] : perms.filter((x) => x !== p.key))} />)}</div>
    </ActionDialog>
  );
}

// ------------------------------------------------------ Audit, jobs, security

export function AuditPage() {
  const [row, setRow] = useState<Row | null>(null);
  const [check, setCheck] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      const { adminGet } = await import('../kit');
      setCheck(await adminGet('/audit-logs/verify'));
    } catch (e) {
      setCheck({ error: (e as Error).message });
    }
    setBusy(false);
  };
  return (
    <>
      <PageHeader title="Audit Logs" hint="Records cannot be edited or deleted, and each one is linked to the one before it." actions={<Button variant="secondary" loading={busy} onClick={verify}>Verify integrity</Button>} />
      {check && <Notice className="mb-4" tone={check.intact ? 'success' : 'error'}>{check.error || (check.intact ? `All ${num(check.checked)} records are intact.` : `Record ${check.brokenAt} does not match. The history was altered.`)}</Notice>}
      <DataTable path="/audit-logs" onRow={setRow} filters={[{ key: 'category', name: 'Any action', options: [['user', 'Users'], ['workspace', 'Workspaces'], ['subscription', 'Subscriptions'], ['plan', 'Plans'], ['payment', 'Payments'], ['wallet', 'Wallets'], ['coupon', 'Coupons'], ['flag', 'Feature flags'], ['admin', 'Administrators'], ['support', 'Support access'], ['settings', 'Settings'], ['maintenance', 'Maintenance'], ['job', 'Jobs']] }]} columns={[{ key: 'action', name: 'Action' }, { key: 'adminLabel', name: 'Administrator' }, { key: 't', name: 'Target', render: (l) => label(l.targetType) }, { key: 'reason', name: 'Reason', render: (l) => <span className="line-clamp-2 whitespace-normal">{l.reason || '—'}</span> }, { key: 'createdAt', name: 'When', render: (l) => when(l.createdAt) }]} />
      {row && (
        <Drawer title={row.action} subtitle={<span>{when(row.createdAt)}</span>} onClose={() => setRow(null)}>
          <Facts items={[['Administrator', row.adminLabel], ['Address', row.ipAddress || '—'], ['Target', `${label(row.targetType)} ${row.targetId || ''}`], ['Workspace', row.workspaceId || '—'], ['Reason', row.reason || '—'], ['Record', `#${row.sequence}`]]} />
          {row.previous && <Panel title="Before"><pre className="overflow-x-auto text-xs">{JSON.stringify(row.previous, null, 2)}</pre></Panel>}
          {row.updated && <Panel title="After"><pre className="overflow-x-auto text-xs">{JSON.stringify(row.updated, null, 2)}</pre></Panel>}
        </Drawer>
      )}
    </>
  );
}

export function JobsPage() {
  const me = useAdminAccess();
  const [kind, setKind] = useState<'OUTBOX' | 'PAYMENT_WEBHOOK' | 'AUTOMATION' | 'REPORT'>('OUTBOX');
  const [retry, setRetry] = useState<Row | null>(null);
  const [key, setKey] = useState(0);
  return (
    <>
      <PageHeader title="Background Jobs" hint="Only work that is safe to repeat can be retried. Automations and reports may already have acted, so they cannot." />
      <div className="mb-4"><Tabs tabs={[['OUTBOX', 'Event queue'], ['PAYMENT_WEBHOOK', 'Payment webhooks'], ['AUTOMATION', 'Automations'], ['REPORT', 'Scheduled reports']]} value={kind} onChange={setKind} /></div>
      <DataTable key={kind} path="/jobs" searchable={false} params={{ type: kind }} reloadKey={key} empty="No failed jobs." columns={[{ key: 'name', name: 'Job' }, { key: 'status', name: 'Status', render: (j) => <Status value={j.status} /> }, { key: 'attempts', name: 'Attempts', right: true }, { key: 'error', name: 'Error', render: (j) => <span className="line-clamp-2 whitespace-normal">{j.error || '—'}</span> }, { key: 'createdAt', name: 'Created', render: (j) => when(j.createdAt) }, { key: 'x', name: 'Actions', render: (j) => (j.retryable && me.can('jobs.manage') ? <Button size="sm" variant="ghost" onClick={() => setRetry(j)}>Retry</Button> : '—') }]} />
      {retry && <ActionDialog title={`Retry ${retry.name}`} confirm="Retry" onClose={() => setRetry(null)} onConfirm={async (reason) => { await adminSend('POST', `/jobs/${retry.kind}/${retry.id}/retry`, { reason }); setKey(key + 1); }} />}
    </>
  );
}

export function SecurityPage() {
  const { data: d, error, loading, reload } = useAdmin<any>('/security');
  return (
    <>
      <PageHeader title="Security" hint="The last 7 days, and the state of platform protections." />
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {d && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Protections"><PlainTable rows={d.checks} empty="" columns={[{ key: 'name', name: 'Check' }, { key: 'ok', name: 'State', render: (c) => (c.ok ? <Status value="ON" /> : c.optional ? <span className="text-muted-foreground">Not set (optional)</span> : <Status value="OFF" />) }]} /></Panel>
            <Panel title="Administrators"><PlainTable rows={d.admins} empty="" columns={[{ key: 'name', name: 'Name' }, { key: 'role', name: 'Role' }, { key: 'mfa', name: 'Two-factor', render: (a) => <Status value={a.mfa ? 'ON' : 'OFF'} /> }, { key: 'l', name: 'Last access', render: (a) => when(a.lastAccessAt) }]} /></Panel>
            <Panel title="Sessions"><Facts items={[['Active sessions', num(d.activeSessions)], ['Accounts with two-factor', num(d.usersWithMfa)], ['Active support access', num(d.activeSupportGrants)]]} /></Panel>
            <Panel title="Security events"><PlainTable rows={d.events7d} empty="No events." columns={[{ key: 'type', name: 'Event', render: (e) => label(e.type) }, { key: 'result', name: 'Result', render: (e) => label(e.result) }, { key: 'count', name: 'Count', right: true }]} /></Panel>
          </div>
        )}
      </LoadState>
    </>
  );
}

// --------------------------------------------------------------- Settings

interface Def {
  key: string;
  name: string;
  type?: 'text' | 'number' | 'percent' | 'money' | 'bool' | 'area' | 'select' | 'datetime' | 'optionalNumber';
  options?: Array<[string, string]>;
  hint?: string;
}

function SettingsForm({ title, hint, sections, endpoint, permission }: { title: string; hint?: string; sections: Array<{ name: string; hint?: string; items: Def[] }>; endpoint: string; permission: string }) {
  const me = useAdminAccess();
  const { data, error, loading, reload, setData } = useAdmin<Record<string, any>>('/settings');
  const [form, setForm] = useState<Record<string, any>>({});
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState(false);
  const defs = sections.flatMap((s) => s.items);
  const show = (d: Def, v: any): any => (d.type === 'percent' ? String((v || 0) / 100) : d.type === 'money' ? String((v || 0) / 100) : d.type === 'datetime' ? (v ? new Date(new Date(v).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '') : d.type === 'bool' ? Boolean(v) : v === null || v === undefined ? '' : String(v));
  useEffect(() => {
    if (data) setForm(Object.fromEntries(defs.map((d) => [d.key, show(d, data[d.key])])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const parse = (d: Def, v: any): any => {
    if (d.type === 'bool') return Boolean(v);
    if (d.type === 'percent' || d.type === 'money') return Math.round(Number(v) * 100);
    if (d.type === 'number') return Number(v);
    if (d.type === 'optionalNumber') return v === '' ? null : Number(v);
    if (d.type === 'datetime') return v ? new Date(v).toISOString() : null;
    if (d.key === 'billing.provider') return v || null;
    return v;
  };
  const changed = data ? defs.filter((d) => form[d.key] !== undefined && form[d.key] !== show(d, data[d.key])) : [];
  const can = me.can(permission);
  return (
    <>
      <PageHeader title={title} hint={hint} actions={can && <Button disabled={!changed.length} onClick={() => { setSaving(true); setOk(false); }}>Save changes</Button>} />
      {ok && <Notice tone="success" className="mb-4">Saved.</Notice>}
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <div className="space-y-6">
          {sections.map((s) => (
            <Panel key={s.name} title={s.name} hint={s.hint}>
              <div className="grid gap-4 md:grid-cols-2">
                {s.items.map((d) =>
                  d.type === 'bool' ? (
                    <Check key={d.key} name={d.name} hint={d.hint} disabled={!can} checked={Boolean(form[d.key])} onChange={(v) => setForm({ ...form, [d.key]: v })} />
                  ) : d.type === 'select' ? (
                    <Choice key={d.key} name={d.name} hint={d.hint} disabled={!can} value={form[d.key] ?? ''} onChange={(v) => setForm({ ...form, [d.key]: v })} options={d.options || []} />
                  ) : (
                    <Field key={d.key} name={d.name} hint={d.hint} disabled={!can} rows={d.type === 'area' ? 3 : undefined} type={d.type === 'datetime' ? 'datetime-local' : ['number', 'optionalNumber'].includes(d.type || '') ? 'number' : 'text'} value={form[d.key] ?? ''} onChange={(v) => setForm({ ...form, [d.key]: v })} />
                  ),
                )}
              </div>
            </Panel>
          ))}
        </div>
      </LoadState>
      {saving && <ActionDialog title="Save changes" description={changed.map((d) => d.name).join(', ')} confirm="Save" onClose={() => setSaving(false)} onConfirm={async (reason) => { setData(await adminSend('PUT', endpoint, { reason, values: Object.fromEntries(changed.map((d) => [d.key, parse(d, form[d.key])])) })); saasApi.invalidateSiteCache(); window.dispatchEvent(new Event('atmp:site-settings-changed')); setOk(true); }} />}
    </>
  );
}

export function ConfigurationPage() {
  const me = useAdminAccess();
  const { data: plans } = useAdmin<any[]>(me.can('plans.read') ? '/plans' : null);
  return (
    <SettingsForm
      title="System Configuration"
      endpoint="/settings"
      permission="settings.manage"
      sections={[
        { name: 'New workspaces', items: [{ key: 'saas.defaultPlanCode', name: 'Default plan', type: 'select', options: (plans || []).filter((p) => p.status === 'PUBLISHED' && !p.isSystem).map((p) => [p.code, p.name]) }, { key: 'saas.maxWorkspacesPerOwner', name: 'Business workspaces per owner', type: 'optionalNumber', hint: 'Empty means no limit.' }, { key: 'saas.trialEnabled', name: 'Allow trials', type: 'bool' }, { key: 'saas.graceDays', name: 'Grace period (days)', type: 'number', hint: 'Full access after a trial or paid period ends. Then the workspace becomes read-only; nothing is deleted.' }] },
        { name: 'Payments', items: [{ key: 'billing.provider', name: 'Payment provider', type: 'select', options: [['', 'First one configured'], ['RAZORPAY', 'Razorpay'], ['STRIPE', 'Stripe']] }, { key: 'billing.invoicePrefix', name: 'Invoice prefix' }] },
        { name: 'Tax', hint: 'Confirm tax treatment with your accountant.', items: [{ key: 'billing.taxMode', name: 'Tax', type: 'select', options: [['NONE', 'No tax'], ['GST', 'GST (India)'], ['FLAT', 'Single rate']] }, { key: 'billing.taxRateBps', name: 'Rate %', type: 'percent' }, { key: 'billing.sellerName', name: 'Legal name' }, { key: 'billing.sellerTaxId', name: 'Tax ID (GSTIN)' }, { key: 'billing.sellerStateCode', name: 'State code', hint: 'Same state: CGST + SGST. Otherwise IGST.' }, { key: 'billing.sacCode', name: 'SAC code' }, { key: 'billing.sellerAddress', name: 'Address', type: 'area' }] },
        { name: 'Security and retention', items: [{ key: 'security.adminSessionHours', name: 'Administrator two-factor lasts (hours)', type: 'number' }, { key: 'retention.messageLogDays', name: 'Keep message logs (days)', type: 'number' }] },
      ]}
    />
  );
}

export function MaintenancePage() {
  return (
    <SettingsForm
      title="Maintenance"
      hint="Sign-in, payment confirmations, and administration keep working in every mode. Work already in progress finishes."
      endpoint="/maintenance"
      permission="maintenance.manage"
      sections={[
        { name: 'Maintenance mode', items: [{ key: 'maintenance.mode', name: 'Mode', type: 'select', options: [['OFF', 'Off'], ['READ_ONLY', 'Read-only for customers'], ['FULL', 'Closed for customers']] }, { key: 'maintenance.message', name: 'Message to customers', type: 'area' }] },
        { name: 'Scheduled notice', hint: 'Shown as a banner. It does not change the mode by itself.', items: [{ key: 'maintenance.scheduledStart', name: 'Starts', type: 'datetime' }, { key: 'maintenance.scheduledEnd', name: 'Ends', type: 'datetime' }] },
        { name: 'Sign-up controls', items: [{ key: 'saas.registrationEnabled', name: 'Allow new registrations', type: 'bool', hint: 'Invited people can always join.' }, { key: 'saas.phoneOnlyRegistration', name: 'New accounts use a mobile number only', type: 'bool' }, { key: 'saas.workspaceCreationEnabled', name: 'Allow new business workspaces', type: 'bool' }] },
      ]}
    />
  );
}

export function PlatformSettingsPage() {
  const { can } = useAdminAccess();
  return (
    <div className="space-y-6">
      {can('integrations.read') && (
        <Panel
          title="Integrations & API Management"
          hint="Configure Cloudflare R2 object storage, default file provider routing, and Google Maps Platform credentials."
          actions={
            <Link href="/super-admin/settings/integrations">
              <Button type="button" size="sm">Open Integrations &amp; API</Button>
            </Link>
          }
        >
          <p className="text-xs text-muted-foreground">
            Manage API keys, write-only encrypted secrets, storage defaults, and live connection tests centrally.
          </p>
        </Panel>
      )}
      <SettingsForm
        title="Platform Settings"
        hint="Platform branding. Each workspace keeps its own branding."
        endpoint="/settings"
        permission="settings.manage"
        sections={[
          { name: 'Branding', items: [{ key: 'branding.appName', name: 'Application name' }, { key: 'branding.tagline', name: 'Tagline' }, { key: 'branding.logoUrl', name: 'Logo address' }, { key: 'branding.faviconUrl', name: 'Favicon address' }, { key: 'branding.primaryColor', name: 'Brand colour', hint: 'For example #4f46e5. Empty uses the default.' }, { key: 'branding.loginHeadline', name: 'Sign-in page headline' }, { key: 'branding.aboutText', name: 'About page text', type: 'area' }] },
          {
            name: 'Loading screen',
            hint: 'Shown on every page of the app and this admin panel while a page loads.',
            items: [
              { key: 'ui.loader.enabled', name: 'Show a loading screen', type: 'bool' },
              { key: 'ui.loader.style', name: 'Style', type: 'select', options: LOADER_STYLES.map((o) => [o.value, o.label] as [string, string]) },
              { key: 'ui.loader.color', name: 'Colour', hint: 'For example #4f46e5. Empty uses the brand colour.' },
              { key: 'ui.loader.text', name: 'Message under the loader', hint: 'Optional, up to 60 characters.' },
              { key: 'ui.loader.delayMs', name: 'Wait before showing (ms)', type: 'number', hint: 'Fast pages finish before this and never flash a loader. 150 is a good default.' },
              { key: 'ui.loader.showLogo', name: 'Use the logo in the Logo style', type: 'bool' },
            ],
          },
          { name: 'Defaults', items: [{ key: 'branding.defaultLanguage', name: 'Language' }, { key: 'branding.defaultTimezone', name: 'Timezone' }, { key: 'branding.defaultCurrency', name: 'Currency' }] },
          { name: 'Contact and legal', items: [{ key: 'branding.supportEmail', name: 'Support email' }, { key: 'branding.contactPhone', name: 'Phone' }, { key: 'branding.contactAddress', name: 'Address', type: 'area' }, { key: 'legal.privacyUrl', name: 'Privacy policy link' }, { key: 'legal.termsUrl', name: 'Terms of service link' }] },
          { name: 'Affiliate program', items: [{ key: 'affiliate.enabled', name: 'Program is open', type: 'bool' }, { key: 'affiliate.defaultCommissionBps', name: 'Default commission %', type: 'percent' }, { key: 'affiliate.holdDays', name: 'Hold before approval (days)', type: 'number' }, { key: 'affiliate.minimumPayoutMinor', name: 'Minimum payout', type: 'money' }] },
        ]}
      />
      <Panel title="Loading screen preview" hint="What people see while a page loads. Save to apply everywhere.">
        <LoaderPreview />
      </Panel>
    </div>
  );
}
