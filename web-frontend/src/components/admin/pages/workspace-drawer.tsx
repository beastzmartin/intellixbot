'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { WorkspaceCommerce } from './billing-console';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { day, fromMinor, label, limitText, money, num, toMinor, when } from '@/lib/admin/format';
import { useAdminAccess } from '../AdminShell';
import { ModularAccount } from './billing';
import { ActionDialog, Check, Choice, Drawer, Facts, Field, LoadState, Meter, Panel, PlainTable, Status, Tabs, adminSend, useAdmin } from '../kit';

type Dialog = null | 'assign' | 'trial' | 'overrides' | 'offline' | 'wallet' | 'access' | { title: string; path: string; confirm: string; danger?: boolean; text: string };

export function WorkspaceDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useAdminAccess();
  const { data: w, error, loading, reload } = useAdmin<any>(`/workspaces/${id}`);
  const [tab, setTab] = useState<'overview' | 'commerce' | 'modules' | 'attendance' | 'usage' | 'features' | 'billing' | 'activity'>('overview');
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  const s = w?.subscription;
  const simple = dialog && typeof dialog === 'object' ? dialog : null;
  const done = async () => {
    await reload();
  };
  return (
    <Drawer title={w?.name || 'Workspace'} subtitle={w && <><Status value={w.status} />{s && <><span>{s.planName}</span><Status value={s.status} /></>}</>} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(w)} onRetry={reload}>
        {w?.private && <Notice tone="info">Personal workspaces are private. Nothing inside them can be opened from here.</Notice>}
        {w && !w.private && (
          <>
            <Tabs tabs={[['overview', 'Overview'], ...(me.can('subscriptions.read') ? ([['commerce', 'Plan, modules & wallet']] as Array<['commerce', string]>) : []), ['modules', 'Modules & seats'], ['attendance', 'Attendance'], ['usage', 'Usage'], ['features', 'Features'], ['billing', 'Billing'], ['activity', 'Activity']]} value={tab} onChange={setTab} />
            {tab === 'overview' && (
              <>
                <Facts
                  items={[
                    ['Workspace ID', <code key="i" className="text-xs">{w.id}</code>],
                    ['Type', label(w.type)],
                    ['Owner', w.owner.displayName],
                    ['Owner contact', w.owner.email || w.owner.phoneNumber || 'Not verified yet'],
                    ['Registered', when(w.registeredAt)],
                    ['Suspension reason', w.suspensionReason || '—'],
                    ['Billing cycle', label(s?.billingCycle)],
                    ['Extra seats', num(s?.seats)],
                    ['Current period ends', day(s?.currentPeriodEnd)],
                    ['Trial ends', day(s?.trialEndsAt)],
                    ['Grace period ends', day(s?.graceEndsAt)],
                    ['Scheduled change', s?.pendingChange ? `From ${day(s.pendingChange.effectiveAt)}` : s?.cancelAtPeriodEnd ? 'Cancels at period end' : 'None'],
                  ]}
                />
                {me.can('subscriptions.manage') && (
                  <Panel title="Subscription">
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => setDialog('assign')}>Assign plan</Button>
                      <Button variant="secondary" onClick={() => setDialog('trial')}>Extend trial</Button>
                      <Button variant="secondary" onClick={() => setDialog('overrides')}>Features and limits</Button>
                      {me.can('payments.manage') && <Button variant="secondary" onClick={() => setDialog('offline')}>Record offline payment</Button>}
                      {s?.status === 'SUSPENDED' || s?.cancelAtPeriodEnd ? (
                        <Button variant="secondary" onClick={() => setDialog({ title: 'Reactivate subscription', path: 'subscription/reactivate', confirm: 'Reactivate', text: 'Restores the subscription to its previous state.' })}>Reactivate subscription</Button>
                      ) : (
                        <>
                          <Button variant="secondary" onClick={() => setDialog({ title: 'Cancel subscription', path: 'subscription/cancel', confirm: 'Cancel subscription', danger: true, text: 'A paid period runs to its end, then the workspace becomes read-only. Nothing is deleted.' })}>Cancel subscription</Button>
                          <Button variant="secondary" onClick={() => setDialog({ title: 'Suspend subscription', path: 'subscription/suspend', confirm: 'Suspend', danger: true, text: 'Blocks the workspace until the subscription is reactivated. Nothing is deleted.' })}>Suspend subscription</Button>
                        </>
                      )}
                    </div>
                  </Panel>
                )}
                <div className="flex flex-wrap gap-2">
                  {me.can('wallets.adjust') && <Button variant="secondary" onClick={() => setDialog('wallet')}>Adjust credits</Button>}
                  {me.can('support.access') && <Button variant="secondary" onClick={() => setDialog('access')}>Request support access</Button>}
                  {me.can('workspaces.manage') && w.status === 'ACTIVE' && <Button variant="destructive" onClick={() => setDialog({ title: 'Suspend workspace', path: 'suspend', confirm: 'Suspend', danger: true, text: 'Everyone loses access to this workspace until it is reactivated. Data, billing history, and other workspaces are unaffected.' })}>Suspend workspace</Button>}
                  {me.can('workspaces.manage') && w.status !== 'ACTIVE' && <Button onClick={() => setDialog({ title: 'Reactivate workspace', path: 'reactivate', confirm: 'Reactivate', text: 'Restores access for its members.' })}>Reactivate workspace</Button>}
                  {me.can('workspaces.manage') && w.status !== 'ARCHIVED' && <Button variant="secondary" onClick={() => setDialog({ title: 'Archive workspace', path: 'archive', confirm: 'Archive', danger: true, text: 'Makes the workspace read-only. It can be restored at any time.' })}>Archive</Button>}
                </div>
              </>
            )}
            {tab === 'modules' && <ModularAccount workspaceId={id} />}
            {tab === 'attendance' && (
              w.attendanceGovernance ? (
                <div className="space-y-4">
                  <Facts
                    items={[
                      ['Attendance status', w.attendanceGovernance.available ? 'Active' : label(w.attendanceGovernance.unavailableCode)],
                      ['Access mode', w.attendanceGovernance.readOnly ? 'Read-only (preserved)' : 'Full'],
                      ['Web / Mobile', `${w.attendanceGovernance.channels?.webEnabled ? 'Web On' : 'Web Off'} · ${w.attendanceGovernance.channels?.mobileEnabled ? 'Mobile On' : 'Mobile Off'}`],
                      ['HRMS employees', num(w.attendanceGovernance.usage?.activeEmployees)],
                      ['Policies / Shifts / Locations', `${num(w.attendanceGovernance.usage?.policiesCount)} / ${num(w.attendanceGovernance.usage?.shiftsCount)} / ${num(w.attendanceGovernance.usage?.locationsCount)}`],
                      ['Trusted devices', num(w.attendanceGovernance.usage?.trustedDevicesCount)],
                    ]}
                  />
                  {w.attendanceGovernance.unavailableReason && (
                    <Notice tone="info">{w.attendanceGovernance.unavailableReason}</Notice>
                  )}
                  <div className="space-y-3">
                    {(w.attendanceGovernance.limits || [])
                      .filter((l: any) => l.used !== null)
                      .map((l: any) => (
                        <Meter key={l.key} name={l.label} used={l.used} limit={l.limit} />
                      ))}
                  </div>
                  <div className="pt-1">
                    <Link href="/super-admin/attendance" className="text-xs font-medium text-primary hover:underline">
                      Open Attendance Governance console to edit overrides &amp; run safe maintenance →
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="py-6 text-center text-sm text-muted-foreground">Attendance governance summary unavailable.</p>
              )
            )}
            {tab === 'usage' && <div className="space-y-4">{Object.entries(w.usage as Record<string, { used: number; limit: number | null }>).map(([k, u]) => <Meter key={k} name={label(k.replace(/_max$/, ''))} used={u.used} limit={u.limit} />)}</div>}
            {tab === 'features' && (
              <PlainTable
                empty="No features."
                rows={[...w.entitlements.modules.map((k: string) => ({ id: k, state: 'Included' })), ...Object.entries(w.entitlements.denied).map(([k, v]) => ({ id: k, state: label(String(v)) }))]}
                columns={[{ key: 'id', name: 'Feature', render: (r) => label(r.id) }, { key: 'state', name: 'Access' }]}
              />
            )}
            {tab === 'commerce' && <WorkspaceCommerce id={w.id} />}
            {tab === 'billing' && (
              <>
                <Panel title="Wallets"><PlainTable rows={w.wallets} empty="No wallet activity." columns={[{ key: 'kind', name: 'Kind', render: (x) => label(x.kind) }, { key: 'b', name: 'Balance', right: true, render: (x) => money(x.balanceMinor, x.currency) }]} /></Panel>
                <Panel title="Payments"><PlainTable rows={w.payments} empty="No payments." columns={[{ key: 'purpose', name: 'For', render: (p) => label(p.purpose) }, { key: 'provider', name: 'Method', render: (p) => label(p.provider) }, { key: 'a', name: 'Amount', right: true, render: (p) => money(p.amountMinor, p.currency) }, { key: 'status', name: 'Status', render: (p) => <Status value={p.status} /> }, { key: 'd', name: 'Date', render: (p) => day(p.createdAt) }]} /></Panel>
                <Panel title="Invoices"><PlainTable rows={w.invoices} empty="No invoices." columns={[{ key: 'invoiceNumber', name: 'Invoice' }, { key: 'a', name: 'Amount', right: true, render: (p) => money(p.amountCents, p.currency) }, { key: 'status', name: 'Status', render: (p) => <Status value={p.status} /> }, { key: 'd', name: 'Issued', render: (p) => day(p.issuedAt) }]} /></Panel>
              </>
            )}
            {tab === 'activity' && (
              <>
                <Panel title="Subscription history"><PlainTable rows={w.events} empty="No changes." columns={[{ key: 'type', name: 'Change', render: (e) => label(e.type) }, { key: 'toPlan', name: 'Plan' }, { key: 's', name: 'By', render: (e) => label(e.source) }, { key: 'reason', name: 'Reason', render: (e) => e.reason || '—' }, { key: 'd', name: 'When', render: (e) => when(e.createdAt) }]} /></Panel>
                <Panel title="Administrator actions"><PlainTable rows={w.audit} empty="No administrator actions." columns={[{ key: 'action', name: 'Action' }, { key: 'adminLabel', name: 'Administrator' }, { key: 'reason', name: 'Reason', render: (e) => e.reason || '—' }, { key: 'd', name: 'When', render: (e) => when(e.createdAt) }]} /></Panel>
              </>
            )}
            {simple && <ActionDialog title={simple.title} description={simple.text} confirm={simple.confirm} danger={simple.danger} onClose={close} onConfirm={async (reason) => { await adminSend('POST', `/workspaces/${id}/${simple.path}`, { reason }); await done(); }} />}
            {dialog === 'assign' && <AssignPlan id={id} onClose={close} onDone={done} />}
            {dialog === 'trial' && <ExtendTrial id={id} onClose={close} onDone={done} />}
            {dialog === 'overrides' && <Overrides w={w} onClose={close} onDone={done} />}
            {dialog === 'offline' && <OfflinePayment id={id} onClose={close} onDone={done} />}
            {dialog === 'wallet' && <WalletAdjust id={id} onClose={close} onDone={done} />}
            {dialog === 'access' && <AccessRequest workspaceId={id} onClose={close} />}
          </>
        )}
      </LoadState>
    </Drawer>
  );
}

interface P {
  id: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}
const usePlans = () => (useAdmin<any[]>('/plans').data || []).filter((p) => !p.isSystem && p.status !== 'ARCHIVED');
const cycles: Array<[string, string]> = [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['YEARLY', 'Yearly']];

export function AssignPlan({ id, workspaces, onClose, onDone }: { id?: string; workspaces?: Array<{ id: string; name: string }>; onClose: () => void; onDone: () => Promise<void> }) {
  const plans = usePlans();
  const [wsId, setWsId] = useState(id || workspaces?.[0]?.id || '');
  const [f, setF] = useState({ planId: '', cycle: 'MONTHLY', seats: '0', status: 'ACTIVE', endsAt: '' });
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const targetId = workspaces ? wsId : id || '';
  return (
    <ActionDialog
      title="Assign plan"
      description="Assign any plan directly to this workspace (Active bypasses checkout when granted by Super Admin, or choose Complimentary / Trial)."
      confirm="Assign plan"
      disabled={!targetId || !f.planId || (f.status === 'TRIAL' && !f.endsAt)}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('POST', `/workspaces/${targetId}/subscription/assign`, {
          planId: f.planId,
          cycle: f.cycle,
          seats: Number(f.seats) || 0,
          status: f.status,
          ...(f.status === 'ACTIVE' ? { bypassPayment: true } : {}),
          reason,
          ...(f.endsAt ? { endsAt: new Date(`${f.endsAt}T23:59:59`).toISOString() } : {}),
        });
        await onDone();
      }}
    >
      {workspaces && (
        <Choice
          name="Workspace"
          value={wsId}
          onChange={setWsId}
          options={[['', 'Choose a workspace'], ...workspaces.map((w) => [w.id, w.name] as [string, string])]}
        />
      )}
      <Choice name="Plan" value={f.planId} onChange={set('planId')} options={[['', 'Choose a plan'], ...plans.map((p) => [p.id, `${p.name} (${label(p.status)})`] as [string, string])]} />
      <Choice name="Access" value={f.status} onChange={set('status')} options={[['ACTIVE', 'Active (direct grant — any plan)'], ['COMPLIMENTARY', 'Complimentary'], ['TRIAL', 'Trial'], ['PENDING_PAYMENT', 'Waiting for payment (read-only)']]} />
      <div className="grid grid-cols-2 gap-3">
        <Choice name="Billing cycle" value={f.cycle} onChange={set('cycle')} options={cycles} />
        <Field name="Extra seats" type="number" value={f.seats} onChange={set('seats')} />
      </div>
      {(f.status === 'ACTIVE' || f.status === 'COMPLIMENTARY' || f.status === 'TRIAL') && (
        <Field name={f.status === 'TRIAL' ? 'Trial ends' : 'Ends (optional)'} type="date" value={f.endsAt} onChange={set('endsAt')} />
      )}
    </ActionDialog>
  );
}

function ExtendTrial({ id, onClose, onDone }: P) {
  const [days, setDays] = useState('7');
  return (
    <ActionDialog title="Extend trial" confirm="Extend" disabled={!(Number(days) > 0)} onClose={onClose} onConfirm={async (reason) => { await adminSend('POST', `/workspaces/${id}/subscription/extend-trial`, { days: Number(days), reason }); await onDone(); }}>
      <Field name="Days to add" type="number" value={days} onChange={setDays} />
    </ActionDialog>
  );
}

function Overrides({ w, onClose, onDone }: { w: any; onClose: () => void; onDone: () => Promise<void> }) {
  const { data: catalog } = useAdmin<any[]>('/entitlements');
  const o = w.subscription?.overrides || {};
  const [state, setState] = useState<Record<string, string>>(() => ({ ...Object.fromEntries((o.grant || []).map((k: string) => [k, 'grant'])), ...Object.fromEntries((o.revoke || []).map((k: string) => [k, 'revoke'])) }));
  const [limits, setLimits] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(o.limits || {}).map(([k, v]) => [k, v === null ? 'unlimited' : String(v)])));
  const bad = Object.values(limits).some((v) => v.trim() && v.trim().toLowerCase() !== 'unlimited' && !/^\d+$/.test(v.trim()));
  return (
    <ActionDialog
      title="Features and limits"
      description="Exceptions for this workspace only. They sit on top of its plan."
      confirm="Save"
      disabled={bad || !catalog}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PUT', `/workspaces/${w.id}/subscription/overrides`, {
          reason,
          grant: Object.keys(state).filter((k) => state[k] === 'grant'),
          revoke: Object.keys(state).filter((k) => state[k] === 'revoke'),
          limits: Object.fromEntries(Object.entries(limits).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim().toLowerCase() === 'unlimited' ? null : Number(v)])),
        });
        await onDone();
      }}
    >
      <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
        {(catalog || []).filter((c) => c.kind !== 'LIMIT' && c.available).map((c) => (
          <Choice key={c.key} name={c.name} value={state[c.key] || ''} onChange={(v) => setState({ ...state, [c.key]: v })} options={[['', 'As in the plan'], ['grant', 'Always on'], ['revoke', 'Always off']]} />
        ))}
        {(catalog || []).filter((c) => c.kind === 'LIMIT' && c.available).map((c) => (
          <Field key={c.key} name={`${c.name} limit`} value={limits[c.key] || ''} onChange={(v) => setLimits({ ...limits, [c.key]: v })} placeholder={`As in the plan (${limitText(w.entitlements?.limits?.[c.key])})`} hint="A number, or “unlimited”." />
        ))}
      </div>
    </ActionDialog>
  );
}

function OfflinePayment({ id, onClose, onDone }: P) {
  const plans = usePlans();
  const [f, setF] = useState({ purpose: 'SUBSCRIPTION', planId: '', cycle: 'MONTHLY', seats: '0', amount: '', reference: '' });
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const amount = toMinor(f.amount);
  const invalid = f.reference.trim().length < 4 || (f.purpose === 'SUBSCRIPTION' ? !f.planId : f.purpose === 'SEATS' ? !(Number(f.seats) > 0) : !(amount && amount >= 100));
  return (
    <ActionDialog
      title="Record offline payment"
      description="For money you have already received, such as a bank transfer. The amount is the calculated price, and an invoice is issued."
      confirm="Record payment"
      disabled={invalid}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('POST', `/workspaces/${id}/offline-payments`, { purpose: f.purpose, reference: f.reference, reason, ...(f.purpose === 'SUBSCRIPTION' ? { planId: f.planId, cycle: f.cycle, seats: Number(f.seats) || 0 } : f.purpose === 'SEATS' ? { seats: Number(f.seats) } : { amountMinor: amount }) });
        await onDone();
      }}
    >
      <Choice name="Payment for" value={f.purpose} onChange={set('purpose')} options={[['SUBSCRIPTION', 'Subscription'], ['SEATS', 'Additional seats'], ['WALLET', 'Wallet recharge']]} />
      {f.purpose === 'SUBSCRIPTION' && <Choice name="Plan" value={f.planId} onChange={set('planId')} options={[['', 'Choose a plan'], ...plans.map((p) => [p.id, `${p.name} · ${fromMinor(p.monthlyMinor) || '—'} / month`] as [string, string])]} />}
      {f.purpose === 'SUBSCRIPTION' && <Choice name="Billing cycle" value={f.cycle} onChange={set('cycle')} options={cycles} />}
      {f.purpose !== 'WALLET' && <Field name={f.purpose === 'SEATS' ? 'Seats to add' : 'Extra seats'} type="number" value={f.seats} onChange={set('seats')} />}
      {f.purpose === 'WALLET' && <Field name="Amount received" value={f.amount} onChange={set('amount')} />}
      <Field name="Transfer reference" required value={f.reference} onChange={set('reference')} hint="Each reference can be recorded once." />
    </ActionDialog>
  );
}

export function WalletAdjust({ id, workspaces, children, onClose, onDone }: { id?: string; workspaces?: Array<{ id: string; name: string }>; children?: React.ReactNode; onClose: () => void; onDone: () => Promise<void> }) {
  const [wsId, setWsId] = useState(id || workspaces?.[0]?.id || '');
  const [f, setF] = useState({ kind: 'PROMO', direction: 'CREDIT', amount: '' });
  const [key] = useState(() => crypto.randomUUID());
  const amount = toMinor(f.amount);
  const targetId = workspaces ? wsId || workspaces[0]?.id || '' : id || '';
  return (
    <ActionDialog title="Adjust credits" description="Written to the wallet ledger, which cannot be edited afterwards." confirm="Apply" disabled={!targetId || !amount || Number.isNaN(amount)} onClose={onClose} onConfirm={async (reason) => { await adminSend('POST', `/workspaces/${targetId}/wallet/adjust`, { kind: f.kind, direction: f.direction, amountMinor: amount, idempotencyKey: key, reason }); await onDone(); }}>
      {children}
      {workspaces && (
        <Choice
          name="Workspace"
          value={targetId}
          onChange={setWsId}
          options={[['', 'Choose a workspace'], ...workspaces.map((w) => [w.id, w.name] as [string, string])]}
        />
      )}
      <Choice name="Balance" value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[['PROMO', 'Promotional credits'], ['PREPAID', 'Prepaid credits'], ['CASH', 'Money']]} />
      <Choice name="Change" value={f.direction} onChange={(v) => setF({ ...f, direction: v })} options={[['CREDIT', 'Add'], ['DEBIT', 'Remove']]} />
      <Field name="Amount" required value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
    </ActionDialog>
  );
}

const SCOPES: Array<[string, string]> = [['SETTINGS', 'Workspace settings'], ['MEMBERS', 'Member names and roles'], ['DELIVERY', 'Message delivery results'], ['TASK_METADATA', 'Task counts']];

export function AccessRequest({ workspaceId, ticketId, onClose }: { workspaceId: string; ticketId?: string; onClose: () => void }) {
  const [scope, setScope] = useState<string[]>([]);
  const [hours, setHours] = useState('4');
  return (
    <ActionDialog title="Request support access" description="The customer must approve. Access is read-only, limited to what you choose, ends automatically, and every use is recorded." confirm="Send request" disabled={!scope.length || !(Number(hours) > 0)} onClose={onClose} onConfirm={(reason) => adminSend('POST', '/support-access', { workspaceId, ticketId, scope, hours: Number(hours), reason })}>
      <div className="space-y-2">{SCOPES.map(([k, n]) => <Check key={k} name={n} checked={scope.includes(k)} onChange={(v) => setScope(v ? [...scope, k] : scope.filter((x) => x !== k))} />)}</div>
      <Field name="Hours" type="number" value={hours} onChange={setHours} hint="1 to 72." />
    </ActionDialog>
  );
}
