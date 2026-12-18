'use client';

/**
 * AI Management: AI Pricing & Billing — how workspaces pay for AI (markup, fee per request, feature rates, money
 * settings), plan allowances and trials, add-on packs, workspace requests for credits or higher limits, credit
 * accounts with refunds, and usage invoices for postpaid workspaces. No payment gateway: payments are confirmed
 * by hand before approval.
 */
import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { ActionDialog, Choice, Field, LoadState, PageHeader, Panel, PlainTable, Status, Tabs, adminSend, useAdmin } from '@/components/admin/kit';
import { label, queryString, when } from '@/lib/admin/format';
import { recentMonths, ratesToText, textToRates, limitUnit, periodWord } from '@/lib/admin/ai-control';
import { AI, KeyValue, usd } from '@/components/admin/ai/shared';
import { Addons, Credits, Orders, Plans } from '@/components/admin/pages/ai-limits';
import { MoneySettings } from '@/components/admin/pages/ai-usage';

type Tab = 'pricing' | 'plans' | 'addons' | 'requests' | 'credits' | 'invoices';

export function AiBillingPage() {
  const { can } = useAdminAccess();
  const canManage = can('ai.manage');
  const pendingRequests = useAdmin<any[]>(`${AI}/billing-requests?status=PENDING`);
  const pendingOrders = useAdmin<any[]>(`${AI}/addon-orders?status=PENDING`);
  const waiting = (pendingRequests.data?.length || 0) + (pendingOrders.data?.length || 0);
  const [tab, setTab] = useState<Tab>('pricing');
  const reloadCounts = () => {
    pendingRequests.reload();
    pendingOrders.reload();
  };
  return (
    <>
      <PageHeader
        title="AI pricing & billing"
        hint="Provider cost and customer charges are kept apart. A charge is provider cost plus markup, plus a fee per successful request, times the feature rate, and is written to the ledger once per request"
      />
      <Tabs
        tabs={[
          ['pricing', 'Pricing'],
          ['plans', 'Plans & trials'],
          ['addons', 'Add-on packs'],
          ['requests', waiting ? `Requests (${waiting})` : 'Requests'],
          ['credits', 'Credit accounts'],
          ['invoices', 'Usage invoices'],
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="mt-6">
        {tab === 'pricing' && <Pricing canManage={canManage} />}
        {tab === 'plans' && <Plans canManage={canManage} />}
        {tab === 'addons' && <Addons canManage={canManage} />}
        {tab === 'requests' && (
          <div className="space-y-8">
            <BillingRequests canManage={canManage} onChange={reloadCounts} />
            <section>
              <h2 className="mb-3 text-sm font-semibold">Add-on pack requests</h2>
              <Orders canManage={canManage} onChange={reloadCounts} />
            </section>
          </div>
        )}
        {tab === 'credits' && <Credits canManage={canManage} />}
        {tab === 'invoices' && <UsageInvoices canManage={canManage} />}
      </div>
    </>
  );
}

// ---- pricing ------------------------------------------------------------------------------------------------

function Pricing({ canManage }: { canManage: boolean }) {
  const settings = useAdmin<any>(`${AI}/settings`);
  const routes = useAdmin<any>(`${AI}/routes`);
  const [open, setOpen] = useState(false);
  const [markup, setMarkup] = useState('');
  const [fee, setFee] = useState('');
  const [rates, setRates] = useState('');
  const parsed = textToRates(rates);
  const c = settings.data?.config;
  const catalog: any[] = routes.data?.features || [];
  const sample = 0.001; // one tenth of a cent of provider cost, to show what the rules do
  const charge = (bps: number) => (c ? (sample * (1 + c.defaultMarkupBps / 10_000) + c.fixedFeeUsd) * (bps / 10_000) : 0);
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <Panel
        title="Customer pricing"
        hint="Applies to workspaces on prepaid credits or usage billing. Workspaces on an included or free plan are not charged"
        actions={
          canManage && c ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setMarkup(String(c.defaultMarkupBps / 100));
                setFee(String(c.fixedFeeUsd));
                setRates(ratesToText(c.featureRates));
                setOpen(true);
              }}
            >
              Edit pricing
            </Button>
          ) : undefined
        }
      >
        <LoadState error={settings.error} loading={settings.loading} has={Boolean(c)} onRetry={settings.reload}>
          {c && (
            <>
              <KeyValue
                items={[
                  ['Markup on provider cost', `${(c.defaultMarkupBps / 100).toLocaleString()}%`],
                  ['Fee per successful request', usd(c.fixedFeeUsd)],
                  ['Feature rates', Object.keys(c.featureRates).length ? `${Object.keys(c.featureRates).length} set` : 'All features 1×'],
                ]}
              />
              <h3 className="mb-2 mt-6 text-xs text-muted-foreground">What a request costing {usd(sample)} at an AI provider is charged</h3>
              <PlainTable
                columns={[
                  { key: 'label', name: 'Feature' },
                  { key: 'rate', name: 'Rate', right: true, render: (r) => `${(r.bps / 10_000).toLocaleString()}×` },
                  { key: 'charge', name: 'Charged', right: true, render: (r) => usd(charge(r.bps)) },
                  { key: 'margin', name: 'Margin', right: true, render: (r) => usd(charge(r.bps) - sample) },
                ]}
                rows={catalog.map((g) => {
                  const own = c.featureRates[g.key];
                  const all = c.featureRates['*'];
                  return { id: g.key, label: g.label, bps: own ?? all ?? 10_000 };
                })}
                empty="No AI features"
              />
              <p className="mt-3 text-xs text-muted-foreground">Rates for single features, such as voice, override their group. Workspaces can have their own pricing under Credit accounts.</p>
            </>
          )}
        </LoadState>
      </Panel>
      <MoneySettings canManage={canManage} />
      {open && (
        <ActionDialog
          title="Customer pricing"
          description="New charges use the new pricing; charges already in the ledger never change."
          confirm="Save pricing"
          disabled={parsed.errors.length > 0 || markup === '' || fee === ''}
          onClose={() => setOpen(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/settings`, { defaultMarkupBps: Math.round(Number(markup) * 100), fixedFeeUsd: Number(fee), featureRates: parsed.rates, reason });
            await settings.reload();
          }}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field name="Markup, %" type="number" value={markup} onChange={setMarkup} required />
            <Field name="Fee per successful request, USD" type="number" value={fee} onChange={setFee} required />
          </div>
          <Field
            name="Feature rates"
            rows={4}
            value={rates}
            onChange={setRates}
            placeholder={'ideas.ai_voice = 1.5\nreports = 2'}
            hint={parsed.errors[0] || `One per line: feature or group = multiplier. Groups: ${catalog.map((g) => g.key).join(', ')}`}
          />
        </ActionDialog>
      )}
    </div>
  );
}

// ---- workspace requests ---------------------------------------------------------------------------------------

function BillingRequests({ canManage, onChange }: { canManage: boolean; onChange: () => void }) {
  const [status, setStatus] = useState('PENDING');
  const { data, error, loading, reload } = useAdmin<any[]>(`${AI}/billing-requests${queryString({ status: status || undefined })}`);
  const [deciding, setDeciding] = useState<{ r: any; decision: 'APPROVED' | 'REJECTED' } | null>(null);
  const [credits, setCredits] = useState('');
  const [value, setValue] = useState('');
  const [invoice, setInvoice] = useState('');
  const [currency, setCurrency] = useState('INR');
  const what = (r: any) => (r.kind === 'CREDITS' ? `${usd(r.creditsUsd)} of credit` : `${r.limit?.name || 'Limit'}: ${limitUnit(r.limit?.metric || '', r.limit?.current)} → ${r.requestedLimitValue !== null ? limitUnit(r.limit?.metric || '', r.requestedLimitValue) : 'higher'} per ${periodWord(r.limit?.period || 'DAY')}`);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Credit and limit requests</h2>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary">
          <option value="PENDING">Waiting</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="">All</option>
        </select>
      </div>
      <Panel>
        <PlainTable
          columns={[
            { key: 'createdAt', name: 'Asked', render: (r) => when(r.createdAt) },
            { key: 'workspaceName', name: 'Workspace' },
            { key: 'what', name: 'Request', render: (r) => what(r) },
            { key: 'message', name: 'Reason given', render: (r) => <span className="text-xs text-muted-foreground">{r.message}{r.paymentReference ? ` · ref ${r.paymentReference}` : ''}</span> },
            {
              key: 'status',
              name: 'Status',
              render: (r) =>
                r.status === 'PENDING' && canManage ? (
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        setCredits(r.creditsUsd ? String(r.creditsUsd) : '');
                        setValue(r.requestedLimitValue !== null ? String(r.requestedLimitValue) : '');
                        setInvoice('');
                        setDeciding({ r, decision: 'APPROVED' });
                      }}
                    >
                      Approve
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setDeciding({ r, decision: 'REJECTED' })}>
                      Reject
                    </Button>
                  </span>
                ) : (
                  <span title={r.decisionNote || undefined}>
                    <Status value={r.status} />
                  </span>
                ),
            },
          ]}
          rows={data || []}
          empty={status === 'PENDING' ? 'No requests waiting' : 'None'}
        />
      </Panel>
      {deciding && (
        <ActionDialog
          title={deciding.decision === 'APPROVED' ? `Approve for ${deciding.r.workspaceName}` : 'Reject request'}
          description={
            deciding.decision === 'REJECTED'
              ? 'The workspace sees the request as rejected with your reason.'
              : deciding.r.kind === 'CREDITS'
                ? 'The credit is added once. Add an invoice amount if a payment was received, and a paid invoice is issued.'
                : 'Sets this workspace’s own limit at the value below; the wider limit stops applying to it.'
          }
          confirm={deciding.decision === 'APPROVED' ? 'Approve' : 'Reject'}
          danger={deciding.decision === 'REJECTED'}
          disabled={deciding.decision === 'APPROVED' && (deciding.r.kind === 'CREDITS' ? !(Number(credits) > 0) : value === '')}
          onClose={() => setDeciding(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `${AI}/billing-requests/${deciding.r.id}/decision`, {
              decision: deciding.decision,
              reason,
              ...(deciding.decision === 'APPROVED' && deciding.r.kind === 'CREDITS'
                ? { creditsUsd: Number(credits), ...(Number(invoice) > 0 ? { invoiceAmount: Number(invoice), invoiceCurrency: currency } : {}) }
                : {}),
              ...(deciding.decision === 'APPROVED' && deciding.r.kind === 'LIMIT_INCREASE' ? { limitValue: Number(value) } : {}),
            });
            await reload();
            onChange();
          }}
        >
          {deciding.decision === 'APPROVED' && deciding.r.kind === 'CREDITS' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field name="Credit to add, USD" type="number" value={credits} onChange={setCredits} required />
              <Field name="Payment received" type="number" value={invoice} onChange={setInvoice} hint="Optional" />
              <Choice name="Currency" value={currency} onChange={setCurrency} options={[['INR', 'INR'], ['USD', 'USD']]} />
            </div>
          )}
          {deciding.decision === 'APPROVED' && deciding.r.kind === 'LIMIT_INCREASE' && (
            <Field name={`New limit (${label(deciding.r.limit?.metric || '')})`} type="number" value={value} onChange={setValue} required hint={`Now ${limitUnit(deciding.r.limit?.metric || '', deciding.r.limit?.current)}`} />
          )}
        </ActionDialog>
      )}
    </LoadState>
  );
}

// ---- usage invoices -------------------------------------------------------------------------------------------

function UsageInvoices({ canManage }: { canManage: boolean }) {
  const accounts = useAdmin<any>(`${AI}/workspaces?mode=USAGE&limit=100`);
  const [ws, setWs] = useState('');
  const [month, setMonth] = useState(recentMonths(2)[1]);
  const [currency, setCurrency] = useState('INR');
  const [issued, setIssued] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const usage = (accounts.data?.items || []) as any[];
  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-muted-foreground">
        Workspaces on usage billing are charged per request and pay once a month. An invoice adds up the month’s charges, corrections and refunds from the ledger; INR uses the exchange rate in force when each request ran. One invoice per workspace, month and currency.
      </p>
      <Panel
        title="Workspaces on usage billing"
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setOpen(true)} disabled={!usage.length}>
              Issue invoice
            </Button>
          ) : undefined
        }
      >
        <LoadState error={accounts.error} loading={accounts.loading} has={Boolean(accounts.data)} onRetry={accounts.reload}>
          <PlainTable
            columns={[
              { key: 'name', name: 'Workspace' },
              { key: 'plan', name: 'Plan', render: (r) => r.plan || '—' },
              { key: 'monthRequests', name: 'Requests this month', right: true, render: (r) => r.monthRequests.toLocaleString() },
              { key: 'monthChargedUsd', name: 'Charged this month', right: true, render: (r) => usd(r.monthChargedUsd) },
            ]}
            rows={usage.map((r) => ({ ...r, id: r.workspaceId }))}
            empty="No workspace is on usage billing. Set it under Credit accounts or Workspace management."
          />
        </LoadState>
      </Panel>
      {issued.length > 0 && (
        <Panel title="Issued in this session">
          <PlainTable
            columns={[
              { key: 'invoiceNumber', name: 'Invoice', render: (r) => <span className="font-mono text-xs">{r.invoiceNumber}</span> },
              { key: 'ws', name: 'Workspace' },
              { key: 'month', name: 'Month' },
              { key: 'amount', name: 'Amount', right: true, render: (r) => `${r.currency} ${r.amount.toFixed(2)}` },
            ]}
            rows={issued}
            empty=""
          />
        </Panel>
      )}
      {open && (
        <ActionDialog
          title="Issue usage invoice"
          description="The invoice is issued as open with a 15-day due date, and the workspace owner is notified."
          confirm="Issue invoice"
          disabled={!ws}
          onClose={() => setOpen(false)}
          onConfirm={async (reason) => {
            const r = await adminSend('POST', `${AI}/billing/usage-invoice`, { workspaceId: ws, month, currency, reason });
            setIssued((x) => [{ ...r, ws: usage.find((u) => u.workspaceId === ws)?.name, month }, ...x]);
            await accounts.reload();
          }}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Choice name="Workspace" value={ws} onChange={setWs} options={[['', 'Choose'], ...usage.map((u) => [u.workspaceId, u.name] as [string, string])]} />
            <Choice name="Month" value={month} onChange={setMonth} options={recentMonths(12).map((m) => [m, m] as [string, string])} />
            <Choice name="Currency" value={currency} onChange={setCurrency} options={[['INR', 'INR'], ['USD', 'USD']]} />
          </div>
        </ActionDialog>
      )}
    </div>
  );
}
