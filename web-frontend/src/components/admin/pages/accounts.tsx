'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { bytes, day, label, limitText, money, moneyMap, num, when } from '@/lib/admin/format';
import { useAdminAccess, useOpenParam } from '../AdminShell';
import { ActionDialog, Check, Choice, Column, DataTable, Drawer, Facts, Field, LoadState, PageHeader, Panel, PlainTable, Row, Status, Tabs, adminSend, useAdmin } from '../kit';
import { AssignPlan, WalletAdjust, WorkspaceDrawer } from './workspace-drawer';
import { impersonationApi } from '@/lib/api/impersonation.api';

const delivery = (d: Array<{ channel: string; status: string }>): string =>
  d.length ? d.map((x) => `${label(x.channel)}: ${label(x.status)}`).join(', ') : 'No verified contact to send to.';

// ------------------------------------------------------------------ Users

const userColumns: Column[] = [
  { key: 'displayName', name: 'Name', sort: true, render: (u) => u.name || 'Unnamed' },
  { key: 'contact', name: 'Contact', render: (u) => <><div className="truncate">{u.email || '—'}</div><div className="text-xs text-muted-foreground">{u.phoneNumber || 'No WhatsApp number'}</div></> },
  { key: 'verified', name: 'Verified', render: (u) => [u.emailVerified && 'Email', u.phoneVerified && 'WhatsApp'].filter(Boolean).join(', ') || 'No' },
  { key: 'loginMethods', name: 'Login methods', render: (u) => u.loginMethods.map(label).join(', ') || '—' },
  { key: 'mfa', name: 'Two-factor', render: (u) => (u.mfaEnabled ? 'On' : 'Off') },
  { key: 'status', name: 'Status', render: (u) => <Status value={u.status} /> },
  { key: 'workspaceCount', name: 'Workspaces', right: true },
  { key: 'accountType', name: 'Type', render: (u) => label(u.accountType) },
  { key: 'createdAt', name: 'Registered', sort: true, render: (u) => day(u.registeredAt) },
  { key: 'lastActiveAt', name: 'Last active', sort: true, render: (u) => day(u.lastActiveAt) },
];

export function UsersPage({ suspended = false }: { suspended?: boolean }) {
  const me = useAdminAccess();
  const [open, setOpen] = useOpenParam();
  const [creating, setCreating] = useState(false);
  const [bulk, setBulk] = useState<{ rows: Row[]; clear: () => void } | null>(null);
  const [key, setKey] = useState(0);
  return (
    <>
      <PageHeader
        title={suspended ? 'Suspended Accounts' : 'All Users'}
        hint={suspended ? 'Accounts blocked on the whole platform. Suspension inside one workspace is managed by that workspace.' : 'Global accounts. One person can belong to several workspaces.'}
        actions={!suspended && me.can('users.manage') && <Button onClick={() => setCreating(true)}>Create account</Button>}
      />
      <DataTable
        key={suspended ? 's' : 'a'}
        path="/users"
        columns={userColumns}
        reloadKey={key}
        params={suspended ? { status: 'SUSPENDED' } : {}}
        filters={suspended ? [] : [
          { key: 'status', name: 'Any status', options: [['ACTIVE', 'Active'], ['PENDING_ACTIVATION', 'Pending activation'], ['SUSPENDED', 'Suspended'], ['DISABLED', 'Disabled']] },
          { key: 'type', name: 'Any type', options: [['INTERNAL', 'Internal'], ['EXTERNAL_CLIENT', 'External client'], ['HYBRID', 'Both']] },
          { key: 'category', name: 'Any security', options: [['UNVERIFIED', 'No verified contact'], ['MFA', 'Two-factor on']] },
        ]}
        onRow={(r) => setOpen(r.id)}
        empty={suspended ? 'No account is suspended.' : 'No users yet.'}
        bulk={suspended && me.can('users.manage') ? (rows, clear) => <Button size="sm" onClick={() => setBulk({ rows, clear })}>Reactivate</Button> : undefined}
      />
      {bulk && (
        <ActionDialog
          title={`Reactivate ${bulk.rows.length} account${bulk.rows.length > 1 ? 's' : ''}`}
          confirm="Reactivate"
          onClose={() => setBulk(null)}
          onConfirm={async (reason) => {
            for (const r of bulk.rows) await adminSend('POST', `/users/${r.id}/reactivate`, { reason });
            bulk.clear();
          }}
        />
      )}
      {open && <UserDrawer id={open} onClose={() => { setOpen(null); setKey(key + 1); }} />}
      {creating && <CreateUser onClose={() => { setCreating(false); setKey(key + 1); }} />}
    </>
  );
}

function CreateUser({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ fullName: '', phone: '' });
  const [done, setDone] = useState<any>(null);
  if (done) {
    return (
      <ActionDialog title="Account created" reason={false} confirm="Done" onClose={onClose} onConfirm={async () => undefined}>
        <Notice tone="success">The account is ready. They sign in at {done.registerUrl} with the mobile number.</Notice>
      </ActionDialog>
    );
  }
  return (
    <CreateUserForm f={f} setF={setF} onClose={onClose} onDone={setDone} />
  );
}

function CreateUserForm({ f, setF, onClose, onDone }: { f: { fullName: string; phone: string }; setF: (f: any) => void; onClose: () => void; onDone: (d: any) => void }) {
  const result = React.useRef<any>(null);
  return (
    <ActionDialog
      title="Create account"
      description="Works at once. The person signs in with this number and a one-time code. No invitation is sent."
      confirm="Create account"
      disabled={f.fullName.trim().length < 2 || !f.phone.trim()}
      onClose={() => (result.current ? onDone(result.current) : onClose())}
      onConfirm={async (reason) => {
        result.current = await adminSend('POST', '/users', { fullName: f.fullName, phone: f.phone.trim(), reason });
      }}
    >
      <Field name="Full name" required value={f.fullName} onChange={(v) => setF({ ...f, fullName: v })} />
      <Field name="Mobile number" required value={f.phone} onChange={(v) => setF({ ...f, phone: v })} hint="Include the country code, for example +91." />
    </ActionDialog>
  );
}

function UserDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useAdminAccess();
  const { data: u, error, loading, reload } = useAdmin<any>(`/users/${id}`);
  const [tab, setTab] = useState<'account' | 'workspaces' | 'security'>('account');
  const [act, setAct] = useState<null | { title: string; path: string; confirm: string; danger?: boolean; text: string }>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loginAs, setLoginAs] = useState(false);
  const [minutes, setMinutes] = useState('30');
  const [walletWs, setWalletWs] = useState<string | undefined>(undefined);
  const [assignWs, setAssignWs] = useState<string | undefined>(undefined);
  const [showWallet, setShowWallet] = useState(false);
  const [showAssign, setShowAssign] = useState(false);
  const [openWs, setOpenWs] = useState<string | null>(null);
  const [creatingWs, setCreatingWs] = useState(false);
  const [newWsName, setNewWsName] = useState('');

  const businessWs = (u?.memberships || [])
    .filter((m: any) => m.type !== 'PERSONAL' && m.workspaceStatus !== 'DELETED')
    .sort((a: any, b: any) => Number(Boolean(b.isOwner)) - Number(Boolean(a.isOwner)));
  const workspaceOptions = businessWs.map((m: any) => ({ id: m.workspaceId, name: `${m.workspace}${m.isOwner ? ' (Owner)' : ''}` }));

  return (
    <Drawer title={u?.name || 'Account'} subtitle={u && <><Status value={u.status} />{u.isPlatformAdmin && <span>Platform administrator</span>}</>} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(u)} onRetry={reload}>
        {u && (
          <>
            {note && <Notice tone="success">{note}</Notice>}
            <Tabs tabs={[['account', 'Account'], ['workspaces', `Workspaces (${u.memberships.length})`], ...(me.can('users.security') ? [['security', 'Security events'] as ['security', string]] : [])]} value={tab} onChange={setTab} />
            {tab === 'account' && (
              <>
                <Facts
                  items={[
                    ['User ID', <code key="i" className="text-xs">{u.id}</code>],
                    ['Account type', label(u.accountType)],
                    ['Email', `${u.email || '—'}${u.email ? (u.emailVerified ? ' (verified)' : ' (not verified)') : ''}`],
                    ['WhatsApp', `${u.phoneNumber || '—'}${u.phoneNumber ? (u.phoneVerified ? ' (verified)' : ' (not verified)') : ''}`],
                    ['Login methods', u.loginMethods.map(label).join(', ') || 'None yet'],
                    ['Two-factor authentication', u.mfaEnabled ? 'On' : 'Off'],
                    ['Registered', when(u.registeredAt)],
                    ['Last active', when(u.lastActiveAt)],
                    ['Active sessions', num(u.activeSessions)],
                    ['Suspension reason', u.suspensionReason || '—'],
                  ]}
                />
                <div className="flex flex-wrap gap-2">
                  {me.can('wallets.adjust') && (
                    <Button variant="secondary" onClick={() => { if (!businessWs.length) { setCreatingWs(true); return; } setWalletWs(businessWs[0]?.workspaceId); setShowWallet(true); }}>
                      Give wallet balance
                    </Button>
                  )}
                  {me.can('subscriptions.manage') && (
                    <Button variant="secondary" onClick={() => { if (!businessWs.length) { setCreatingWs(true); return; } setAssignWs(businessWs[0]?.workspaceId); setShowAssign(true); }}>
                      Assign plan
                    </Button>
                  )}
                  {me.can('workspaces.manage') && !businessWs.length && (
                    <Button variant="secondary" onClick={() => setCreatingWs(true)}>Create workspace</Button>
                  )}
                  {me.can('users.impersonate') && u.status === 'ACTIVE' && !u.isPlatformAdmin && <Button onClick={() => setLoginAs(true)}>Log in as user</Button>}
                  {me.can('users.manage') && u.status === 'PENDING_ACTIVATION' && <Button variant="secondary" onClick={() => setAct({ title: 'Resend verification', path: 'resend-verification', confirm: 'Send', text: 'Sends the setup link to the contact again.' })}>Resend verification</Button>}
                  {me.can('users.security') && u.status === 'ACTIVE' && <Button variant="secondary" onClick={() => setAct({ title: 'Ask for a password reset', path: 'request-recovery', confirm: 'Send request', text: 'The owner verifies their own contact and chooses a new password. You never see or set it.' })}>Password recovery</Button>}
                  {me.can('users.security') && u.activeSessions > 0 && <Button variant="secondary" onClick={() => setAct({ title: 'Sign out everywhere', path: 'revoke-sessions', confirm: 'Sign out', text: 'Ends every active session of this account.' })}>Revoke sessions</Button>}
                  {me.can('users.manage') && u.status === 'ACTIVE' && <Button variant="destructive" onClick={() => setAct({ title: 'Suspend account', path: 'suspend', confirm: 'Suspend', danger: true, text: 'Blocks sign-in on the whole platform, in every workspace. Nothing is deleted.' })}>Suspend</Button>}
                  {me.can('users.manage') && u.status === 'SUSPENDED' && <Button onClick={() => setAct({ title: 'Reactivate account', path: 'reactivate', confirm: 'Reactivate', text: 'Restores sign-in. Workspace memberships are unchanged.' })}>Reactivate</Button>}
                </div>
              </>
            )}
            {tab === 'workspaces' && (
              <PlainTable
                rows={u.memberships}
                empty="Not a member of any workspace."
                columns={[
                  { key: 'workspace', name: 'Workspace' },
                  { key: 'role', name: 'Role', render: (m) => (m.isOwner ? 'Owner' : m.role) },
                  { key: 'plan', name: 'Plan', render: (m) => m.subscription ? <>{m.subscription.planName} <Status value={m.subscription.status} /></> : '—' },
                  { key: 'wallet', name: 'Wallet', right: true, render: (m) => m.type === 'PERSONAL' ? '—' : money(m.walletBalanceMinor || 0, m.walletCurrency || 'INR') },
                  { key: 'status', name: 'Membership', render: (m) => <Status value={m.status} /> },
                  {
                    key: 'actions',
                    name: 'Actions',
                    render: (m) => m.type !== 'PERSONAL' && (
                      <div className="flex flex-wrap gap-1">
                        {me.can('wallets.adjust') && <Button size="sm" variant="ghost" onClick={() => { setWalletWs(m.workspaceId); setShowWallet(true); }}>Wallet</Button>}
                        {me.can('subscriptions.manage') && <Button size="sm" variant="ghost" onClick={() => { setAssignWs(m.workspaceId); setShowAssign(true); }}>Plan</Button>}
                        <Button size="sm" variant="ghost" onClick={() => setOpenWs(m.workspaceId)}>Manage</Button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
            {tab === 'security' && (
              <DataTable path={`/users/${id}/security-events`} searchable={false} empty="No security events." columns={[{ key: 'type', name: 'Event', render: (e) => label(e.type) }, { key: 'result', name: 'Result', render: (e) => label(e.result) }, { key: 'ipAddress', name: 'Address' }, { key: 'createdAt', name: 'When', render: (e) => when(e.createdAt) }]} />
            )}
          </>
        )}
      </LoadState>
      {showWallet && u && (
        <WalletAdjust
          id={walletWs}
          workspaces={workspaceOptions.length > 1 ? workspaceOptions : undefined}
          onClose={() => setShowWallet(false)}
          onDone={async () => {
            setShowWallet(false);
            setNote('Wallet balance updated.');
            await reload();
          }}
        />
      )}
      {showAssign && u && (
        <AssignPlan
          id={assignWs}
          workspaces={workspaceOptions.length > 1 ? workspaceOptions : undefined}
          onClose={() => setShowAssign(false)}
          onDone={async () => {
            setShowAssign(false);
            setNote('Plan assigned to workspace.');
            await reload();
          }}
        />
      )}
      {creatingWs && u && (
        <ActionDialog
          title="Create business workspace"
          description="Plans and wallets belong to a business workspace. Create one for this user first."
          confirm="Create workspace"
          disabled={newWsName.trim().length < 2}
          onClose={() => setCreatingWs(false)}
          onConfirm={async (reason) => {
            await adminSend('POST', '/workspaces', { name: newWsName.trim(), ownerUserId: u.id, reason });
            setNewWsName('');
            setNote('Business workspace created. You can now credit its wallet or assign a plan.');
            await reload();
          }}
        >
          <Field name="Workspace name" required value={newWsName} onChange={setNewWsName} placeholder={`${u.name || 'User'}'s Workspace`} />
        </ActionDialog>
      )}
      {openWs && <WorkspaceDrawer id={openWs} onClose={() => { setOpenWs(null); void reload(); }} />}
      {loginAs && u && (
        <ActionDialog
          title={`Log in as ${u.name || 'this user'}`}
          description="Opens this account in your browser for a limited time. The user is emailed, every change is counted and audited, and passwords, sign-in methods, payments and the admin console stay locked. Your admin session comes back when you exit."
          confirm="Log in as user"
          onClose={() => setLoginAs(false)}
          onConfirm={async (reason) => {
            const r = await adminSend<{ code: string }>('POST', `/users/${id}/impersonate`, { reason, minutes: Number(minutes) });
            await impersonationApi.start(r.code);
          }}
        >
          <Choice name="Duration" value={minutes} onChange={setMinutes} options={[['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour'], ['120', '2 hours']]} />
        </ActionDialog>
      )}
      {act && (
        <ActionDialog
          title={act.title}
          description={act.text}
          confirm={act.confirm}
          danger={act.danger}
          onClose={() => setAct(null)}
          onConfirm={async (reason) => {
            const r = await adminSend('POST', `/users/${id}/${act.path}`, { reason });
            setNote(r.delivery ? `Delivery: ${delivery(r.delivery)}` : 'Done.');
            await reload();
          }}
        />
      )}
    </Drawer>
  );
}

// ------------------------------------------------------------- Workspaces

export function WorkspacesPage({ personal = false }: { personal?: boolean }) {
  const me = useAdminAccess();
  const [open, setOpen] = useOpenParam();
  const [creating, setCreating] = useState(false);
  const [key, setKey] = useState(0);
  const owner: Column = { key: 'owner', name: 'Owner', render: (w) => <><div className="truncate">{w.owner.name || '—'}</div><div className="truncate text-xs text-muted-foreground">{w.owner.email || w.owner.phoneNumber}</div></> };
  return (
    <>
      <PageHeader
        title={personal ? 'Personal Workspaces' : 'Workspaces'}
        hint={personal ? 'Private to their owners. Only account-level facts are shown here; names and content are not.' : undefined}
        actions={!personal && me.can('workspaces.manage') && <Button onClick={() => setCreating(true)}>Create workspace</Button>}
      />
      <DataTable
        key={personal ? 'p' : 'b'}
        path="/workspaces"
        params={personal ? { type: 'PERSONAL' } : {}}
        reloadKey={key}
        onRow={personal ? undefined : (r) => setOpen(r.id)}
        filters={personal ? [] : [
          { key: 'status', name: 'Any status', options: [['ACTIVE', 'Active'], ['SUSPENDED', 'Suspended'], ['ARCHIVED', 'Archived']] },
          { key: 'category', name: 'Any subscription', options: ['TRIAL', 'ACTIVE', 'PENDING_PAYMENT', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED', 'SUSPENDED', 'COMPLIMENTARY'].map((s) => [s, label(s)] as [string, string]) },
        ]}
        columns={personal ? [
          owner,
          { key: 'createdAt', name: 'Created', sort: true, render: (w) => day(w.registeredAt) },
          { key: 'storageBytes', name: 'Storage', right: true, render: (w) => bytes(w.storageBytes) },
          { key: 'status', name: 'Status', render: (w) => <Status value={w.status} /> },
        ] : [
          { key: 'name', name: 'Workspace', sort: true },
          owner,
          { key: 'plan', name: 'Plan', render: (w) => w.planName || '—' },
          { key: 'subscriptionStatus', name: 'Subscription', render: (w) => <Status value={w.subscriptionStatus} /> },
          { key: 'members', name: 'Seats', right: true, render: (w) => `${num(w.members)} / ${limitText(w.seatLimit)}` },
          { key: 'modules', name: 'Features', right: true, render: (w) => num(w.modules.length) },
          { key: 'storageBytes', name: 'Storage', right: true, render: (w) => bytes(w.storageBytes) },
          { key: 'whatsappMessages', name: 'WhatsApp, month', right: true, render: (w) => num(w.whatsappMessages) },
          { key: 'status', name: 'Status', render: (w) => <Status value={w.status} /> },
          { key: 'createdAt', name: 'Registered', sort: true, render: (w) => day(w.registeredAt) },
          { key: 'lastActivityAt', name: 'Last activity', render: (w) => day(w.lastActivityAt) },
        ]}
      />
      {open && !personal && <WorkspaceDrawer id={open} onClose={() => { setOpen(null); setKey(key + 1); }} />}
      {creating && <CreateWorkspace onClose={() => { setCreating(false); setKey(key + 1); }} />}
    </>
  );
}

function CreateWorkspace({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [mode, setMode] = useState('existing');
  const [ownerId, setOwnerId] = useState('');
  const [o, setO] = useState({ fullName: '', email: '', phone: '' });
  const [q, setQ] = useState('');
  const { data: users } = useAdmin<any>(mode === 'existing' && q.trim().length > 1 ? `/users?limit=10&search=${encodeURIComponent(q.trim())}` : null);
  return (
    <ActionDialog
      title="Create workspace for a customer"
      description="Starts on the default plan. Nothing is charged."
      confirm="Create workspace"
      disabled={name.trim().length < 2 || (mode === 'existing' ? !ownerId : o.fullName.trim().length < 2 || !o.phone.trim())}
      onClose={onClose}
      onConfirm={(reason) =>
        adminSend('POST', '/workspaces', {
          name,
          reason,
          ...(mode === 'existing' ? { ownerUserId: ownerId } : { owner: { fullName: o.fullName, ...(o.email.trim() ? { email: o.email.trim() } : {}), ...(o.phone.trim() ? { phone: o.phone.trim() } : {}), reason } }),
        })
      }
    >
      <Field name="Workspace name" required value={name} onChange={setName} />
      <Choice name="Owner" value={mode} onChange={setMode} options={[['existing', 'An existing account'], ['new', 'A new person']]} />
      {mode === 'existing' ? (
        <>
          <Field name="Find the owner" value={q} onChange={setQ} placeholder="Name, email, or number" />
          {users && <Choice name="Account" value={ownerId} onChange={setOwnerId} options={[['', 'Choose an account'], ...users.items.filter((u: any) => u.status === 'ACTIVE').map((u: any) => [u.id, `${u.name || 'Unnamed'} (${u.email || u.phoneNumber})`] as [string, string])]} />}
        </>
      ) : (
        <>
          <Field name="Full name" required value={o.fullName} onChange={(v) => setO({ ...o, fullName: v })} />
          <Field name="Mobile number" required value={o.phone} onChange={(v) => setO({ ...o, phone: v })} hint="Include the country code." />
        </>
      )}
    </ActionDialog>
  );
}

export function InvitationsPage() {
  return (
    <>
      <PageHeader title="Invitations" hint="Workspace invitations and accounts waiting for their owner." />
      <DataTable
        path="/invitations"
        filters={[
          { key: 'status', name: 'Any status', options: ['PENDING', 'SENT', 'DELIVERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'REVOKED', 'FAILED'].map((s) => [s, label(s)] as [string, string]) },
          { key: 'type', name: 'Any kind', options: [['INVITATION', 'Invitation'], ['ACTIVATION', 'Account activation']] },
        ]}
        columns={[
          { key: 'fullName', name: 'Person', render: (i) => <><div>{i.fullName || '—'}</div><div className="text-xs text-muted-foreground">{i.recipientEmail || i.recipientPhoneNumber || 'Link'}</div></> },
          { key: 'workspace', name: 'Workspace', render: (i) => i.workspace?.name || 'Platform' },
          { key: 'kind', name: 'Kind', render: (i) => label(i.kind) },
          { key: 'status', name: 'Status', render: (i) => <Status value={i.status} /> },
          { key: 'deliveryStatus', name: 'Delivery', render: (i) => <><Status value={i.deliveryStatus} />{i.deliveryError && <div className="max-w-56 truncate text-xs text-muted-foreground" title={i.deliveryError}>{i.deliveryError}</div>}</> },
          { key: 'createdAt', name: 'Sent', render: (i) => day(i.createdAt) },
          { key: 'expiresAt', name: 'Expires', render: (i) => day(i.expiresAt) },
        ]}
      />
    </>
  );
}

// -------------------------------------------------------------- Customers

export function CustomersPage() {
  const [open, setOpen] = useOpenParam();
  const [key, setKey] = useState(0);
  return (
    <>
      <PageHeader title="Customer Directory" hint="Billing relationships. Each workspace has its own subscription, even when one person owns several." />
      <DataTable
        path="/customers"
        reloadKey={key}
        onRow={(r) => setOpen(r.id)}
        filters={[{ key: 'category', name: 'All customers', options: ['NEW', 'TRIAL', 'FREE', 'PAID', 'ENTERPRISE', 'EXPIRING', 'CANCELLED', 'SUSPENDED'].map((s) => [s, label(s)] as [string, string]) }]}
        columns={[
          { key: 'name', name: 'Customer', sort: true, render: (c) => c.companyName || c.name },
          { key: 'owner', name: 'Contact', render: (c) => <><div>{c.owner.displayName}</div><div className="text-xs text-muted-foreground">{c.billingEmail || c.owner.email || c.owner.phoneNumber}</div></> },
          { key: 'workspaces', name: 'Workspaces', render: (c) => c.workspaces.map((w: any) => <div key={w.id}>{w.name} <span className="text-xs text-muted-foreground">{w.planName}</span> <Status value={w.status} /></div>) },
          { key: 'totalPaid', name: 'Total paid', right: true, render: (c) => c.totalPaid.map((p: any) => money(p.amountMinor, p.currency)).join(' + ') || '—' },
          { key: 'firstPaymentAt', name: 'First payment', sort: true, render: (c) => day(c.firstPaymentAt) },
          { key: 'createdAt', name: 'Customer since', sort: true, render: (c) => day(c.createdAt) },
        ]}
      />
      {open && <CustomerDrawer id={open} onClose={() => { setOpen(null); setKey(key + 1); }} />}
    </>
  );
}

function CustomerDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useAdminAccess();
  const { data: c, error, loading, reload, setData } = useAdmin<any>(`/customers/${id}`);
  const [tab, setTab] = useState<'profile' | 'billing' | 'history' | 'notes'>('profile');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const totals: Record<string, number> = {};
  const waiting: Record<string, number> = {};
  for (const p of c?.payments || []) {
    if (['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(p.status)) totals[p.currency] = (totals[p.currency] || 0) + p.amountMinor - p.refundedMinor;
    if (['CREATED', 'PENDING'].includes(p.status)) waiting[p.currency] = (waiting[p.currency] || 0) + p.amountMinor;
  }
  return (
    <Drawer title={c?.companyName || c?.name || 'Customer'} subtitle={c && <><span>{c.primaryUser.displayName}</span><Status value={c.primaryUser.status} />{c.isEnterprise && <span>Enterprise</span>}</>} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(c)} onRetry={reload}>
        {c && (
          <>
            <Tabs tabs={[['profile', 'Profile'], ['billing', 'Billing'], ['history', 'History'], ['notes', `Notes (${c.notes.length})`]]} value={tab} onChange={setTab} />
            {tab === 'profile' && (
              <>
                <Facts
                  items={[
                    ['Owner', c.primaryUser.displayName],
                    ['Billing email', c.billingEmail || '—'],
                    ['Account email', c.primaryUser.email || '—'],
                    ['WhatsApp', c.primaryUser.phoneNumber || '—'],
                    ['Tax ID', c.taxId || '—'],
                    ['Address', c.address ? Object.values(c.address).filter(Boolean).join(', ') : '—'],
                    ['Total paid', moneyMap(totals)],
                    ['Waiting for payment', moneyMap(waiting)],
                  ]}
                />
                {me.can('customers.manage') && <Button variant="secondary" onClick={() => setEditing(true)}>Edit billing profile</Button>}
                <Panel title="Workspaces and subscriptions"><PlainTable rows={c.subscriptions} empty="No workspaces." columns={[{ key: 'workspace', name: 'Workspace' }, { key: 'planName', name: 'Plan' }, { key: 'status', name: 'Status', render: (s) => <Status value={s.status} /> }, { key: 'end', name: 'Renews or ends', render: (s) => day(s.trialEndsAt || s.currentPeriodEnd) }]} /></Panel>
                <Panel title="Support tickets"><PlainTable rows={c.tickets} empty="No tickets." columns={[{ key: 'subject', name: 'Ticket', render: (t) => `#${t.number} ${t.subject}` }, { key: 'status', name: 'Status', render: (t) => <Status value={t.status} /> }]} /></Panel>
              </>
            )}
            {tab === 'billing' && (
              <>
                <Panel title="Payments"><PlainTable rows={c.payments} empty="No payments." columns={[{ key: 'purpose', name: 'For', render: (p) => label(p.purpose) }, { key: 'amountMinor', name: 'Amount', right: true, render: (p) => money(p.amountMinor, p.currency) }, { key: 'status', name: 'Status', render: (p) => <Status value={p.status} /> }, { key: 'createdAt', name: 'Date', render: (p) => day(p.createdAt) }]} /></Panel>
                <Panel title="Invoices"><PlainTable rows={c.invoices} empty="No invoices." columns={[{ key: 'invoiceNumber', name: 'Invoice' }, { key: 'amountCents', name: 'Amount', right: true, render: (p) => money(p.amountCents, p.currency) }, { key: 'status', name: 'Status', render: (p) => <Status value={p.status} /> }, { key: 'issuedAt', name: 'Issued', render: (p) => day(p.issuedAt) }]} /></Panel>
              </>
            )}
            {tab === 'history' && <PlainTable rows={c.history} empty="No lifecycle events." columns={[{ key: 'type', name: 'Event', render: (e) => label(e.type) }, { key: 'toPlan', name: 'Plan' }, { key: 'toStatus', name: 'Status', render: (e) => <Status value={e.toStatus} /> }, { key: 'reason', name: 'Reason', render: (e) => e.reason || '—' }, { key: 'createdAt', name: 'When', render: (e) => when(e.createdAt) }]} />}
            {tab === 'notes' && (
              <div className="space-y-4">
                {me.can('customers.manage') && (
                  <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); try { setData(await adminSend('POST', `/customers/${id}/notes`, { body: note })); setNote(''); setErr(null); } catch (x) { setErr((x as Error).message); } }}>
                    <Field name="Add an internal note" rows={3} value={note} onChange={setNote} hint="Visible to administrators only." />
                    {err && <Notice>{err}</Notice>}
                    <Button type="submit" disabled={!note.trim()}>Save note</Button>
                  </form>
                )}
                {c.notes.map((n: any) => (
                  <article key={n.id} className="border-t border-border pt-3 text-sm">
                    <p className="whitespace-pre-wrap">{n.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{n.author} · {when(n.createdAt)}</p>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </LoadState>
      {editing && c && <EditCustomer c={c} onClose={() => setEditing(false)} onSaved={setData} />}
    </Drawer>
  );
}

function EditCustomer({ c, onClose, onSaved }: { c: any; onClose: () => void; onSaved: (c: any) => void }) {
  const [f, setF] = useState({ name: c.name || '', companyName: c.companyName || '', billingEmail: c.billingEmail || '', billingPhone: c.billingPhone || '', taxId: c.taxId || '', isEnterprise: Boolean(c.isEnterprise) });
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  return (
    <ActionDialog title="Edit billing profile" reason={false} confirm="Save" onClose={onClose} onConfirm={async () => onSaved(await adminSend('PATCH', `/customers/${c.id}`, { ...f, billingEmail: f.billingEmail.trim() || undefined }))}>
      <Field name="Name" value={f.name} onChange={set('name')} />
      <Field name="Company" value={f.companyName} onChange={set('companyName')} />
      <Field name="Billing email" type="email" value={f.billingEmail} onChange={set('billingEmail')} />
      <Field name="Billing phone" value={f.billingPhone} onChange={set('billingPhone')} />
      <Field name="Tax ID (GSTIN)" value={f.taxId} onChange={set('taxId')} />
      <Check name="Enterprise customer" checked={f.isEnterprise} onChange={(v) => setF({ ...f, isEnterprise: v })} />
    </ActionDialog>
  );
}
