'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogFooter } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import {
  commandCenterApi,
  money,
  num,
  SENDER_LABEL,
  type Access,
  type DeliveryDetail,
  type DeliveryFilters,
  type DeliveryPage,
} from '@/lib/api/command-center.api';
import { Empty, ErrorState, LoadingBlock, Toast, errorMessage } from './primitives';

const FILTER_KEYS: Array<keyof DeliveryFilters> = ['channel', 'status', 'actualSender', 'billingMode', 'errorCode', 'eventPrefix', 'correlationId', 'search', 'from', 'to', 'page'];
const STATUSES = ['PENDING', 'SCHEDULED', 'PROCESSING', 'RETRYING', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SUPPRESSED', 'UNKNOWN_OUTCOME', 'CANCELLED', 'EXPIRED'];

function statusVariant(s: string): 'success' | 'warning' | 'destructive' | 'secondary' | 'default' {
  if (['DELIVERED', 'READ'].includes(s)) return 'success';
  if (['ACCEPTED', 'SENT'].includes(s)) return 'default';
  if (['FAILED', 'EXPIRED'].includes(s)) return 'destructive';
  if (['UNKNOWN_OUTCOME', 'RETRYING'].includes(s)) return 'warning';
  return 'secondary';
}
const pretty = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

/**
 * Server-side paginated delivery log (25 per page). Filters live in the URL so a link reproduces the view. Message
 * bodies never reach the browser; recipients are masked by the server.
 */
export function DeliveriesView({ ws, access }: { ws: string; access: Access }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters: DeliveryFilters = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) || undefined]).filter(([, v]) => v)) as DeliveryFilters;
  const page = Number(filters.page) || 1;
  const key = FILTER_KEYS.map((k) => params.get(k) || '').join('|');

  const [data, setData] = useState<DeliveryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState(filters.search || '');
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const seq = useRef(0);

  const setFilter = useCallback(
    (patch: Partial<Record<keyof DeliveryFilters, string | undefined>>) => {
      const q = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v) q.set(k, v);
        else q.delete(k);
      }
      if (!('page' in patch)) q.delete('page');
      q.set('view', 'deliveries');
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [params, router, pathname],
  );

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const d = await commandCenterApi.deliveries(ws, { ...filters, page, pageSize: 25 });
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(errorMessage(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, key]);

  useEffect(() => {
    void load();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const select = 'h-8 rounded-md border border-input-border bg-input px-2 text-xs text-foreground';

  return (
    <div className="space-y-3">
      <Toast notice={notice} onClose={() => setNotice(null)} />
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setFilter({ search: search.trim() || undefined });
        }}
      >
        <label className="relative">
          <span className="sr-only">Search recipient, event, subject or message id</span>
          <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-muted-foreground" aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Recipient, event, subject, message id" className="h-8 w-64 rounded-md border border-input-border bg-input pl-8 pr-2 text-xs text-foreground" />
        </label>
        <select aria-label="Channel" className={select} value={filters.channel || ''} onChange={(e) => setFilter({ channel: e.target.value || undefined })}>
          <option value="">All channels</option>
          {['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'].map((c) => (
            <option key={c} value={c}>{pretty(c)}</option>
          ))}
        </select>
        <select aria-label="Status" className={select} value={filters.status || ''} onChange={(e) => setFilter({ status: e.target.value || undefined })}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{pretty(s)}</option>
          ))}
        </select>
        <select aria-label="Sender" className={select} value={filters.actualSender || ''} onChange={(e) => setFilter({ actualSender: e.target.value || undefined })}>
          <option value="">Any sender</option>
          <option value="INTELLIX_OFFICIAL">Intellix.Bot official</option>
          <option value="WORKSPACE_OWN">Your accounts</option>
        </select>
        <select aria-label="Billing" className={select} value={filters.billingMode || ''} onChange={(e) => setFilter({ billingMode: e.target.value || undefined })}>
          <option value="">Any billing</option>
          <option value="PLATFORM_PROVIDED">Charged to wallet</option>
          <option value="INCLUDED">Plan allowance</option>
          <option value="WORKSPACE_OWNED">Own account (no charge)</option>
          <option value="FREE">Free</option>
        </select>
        <select aria-label="Event category" className={select} value={filters.eventPrefix || ''} onChange={(e) => setFilter({ eventPrefix: e.target.value || undefined })}>
          <option value="">All events</option>
          {[
            ['task.', 'Tasks'],
            ['project.', 'Projects'],
            ['approval.', 'Approvals'],
            ['attendance.', 'Attendance'],
            ['leave.', 'Leave'],
            ['hr.', 'HRMS'],
            ['report.', 'Reports'],
            ['workspace.', 'Workspace'],
            ['billing.', 'Billing'],
            ['usage.', 'Usage alerts'],
          ].map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
        <input aria-label="From date" type="date" className={select} value={filters.from?.slice(0, 10) || ''} onChange={(e) => setFilter({ from: e.target.value ? new Date(`${e.target.value}T00:00:00`).toISOString() : undefined })} />
        <input aria-label="To date" type="date" className={select} value={filters.to?.slice(0, 10) || ''} onChange={(e) => setFilter({ to: e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : undefined })} />
        {(Object.keys(filters).length > 0 || search) && (
          <Button type="button" size="sm" variant="ghost" onClick={() => { setSearch(''); router.replace(`${pathname}?view=deliveries`, { scroll: false }); }}>
            Clear
          </Button>
        )}
      </form>
      {filters.errorCode && (
        <p className="text-xs text-muted-foreground">
          Failure code: <span className="font-mono text-foreground">{filters.errorCode}</span>{' '}
          <button type="button" className="text-primary hover:underline" onClick={() => setFilter({ errorCode: undefined })}>remove</button>
        </p>
      )}

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingBlock rows={6} />
      ) : data.items.length === 0 ? (
        <Empty title="No deliveries match" detail="Change the filters or the dates." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                {['Time', 'Event', 'Recipient', 'Channel', 'Sender', 'Status', 'Attempts', 'Cost', 'Failure'].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.items.map((d) => {
                const own = d.actualSender ? d.actualSender === 'WORKSPACE_OWN' : d.isWorkspaceOwnedChannel;
                const external = d.channel === 'EMAIL' || d.channel === 'WHATSAPP';
                return (
                  <tr key={d.id} className="cursor-pointer hover:bg-muted/40 focus-within:bg-muted/40" onClick={() => setOpenId(d.id)}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">{new Date(d.createdAt).toLocaleString()}</td>
                    <td className="px-3 py-2">
                      <button type="button" className="text-left font-mono text-foreground hover:underline" onClick={(e) => { e.stopPropagation(); setOpenId(d.id); }}>
                        {d.eventKey}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{recipientText(d.channel, d.recipientMasked)}</td>
                    <td className="px-3 py-2 text-foreground">{pretty(d.channel)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{external ? (own ? 'Your account' : d.sentAt ? 'Official' : '—') : 'Platform'}</td>
                    <td className="px-3 py-2"><Badge variant={statusVariant(d.status)}>{pretty(d.status)}</Badge></td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">{num(d.retryCount + (d.sentAt || d.errorCode ? 1 : 0))}</td>
                    <td className="px-3 py-2 tabular-nums text-foreground">{access.billing ? (d.billingAmountMinor ? money(d.billingAmountMinor, d.billingCurrency) : d.billingMode === 'INCLUDED' ? 'Included' : '—') : '—'}</td>
                    <td className="max-w-[16rem] truncate px-3 py-2 text-muted-foreground" title={d.errorMessage || undefined}>{d.errorCode || ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {data && data.total > 0 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {num((page - 1) * data.pageSize + 1)}–{num(Math.min(page * data.pageSize, data.total))} of {num(data.total)}
          </span>
          <div className="flex gap-1">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setFilter({ page: String(page - 1) })} aria-label="Previous page">
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
            </Button>
            <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setFilter({ page: String(page + 1) })} aria-label="Next page">
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      )}

      {openId && (
        <DeliveryDrawer
          ws={ws}
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={async (t) => {
            setNotice({ tone: 'success', text: t });
            await load();
          }}
          onError={(t) => setNotice({ tone: 'error', text: t })}
        />
      )}
    </div>
  );
}

function DeliveryDrawer({ ws, id, onClose, onChanged, onError }: { ws: string; id: string; onClose: () => void; onChanged: (t: string) => Promise<void>; onError: (t: string) => void }) {
  const [d, setD] = useState<DeliveryDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'SENT' | 'NOT_SENT' | null>(null);

  const load = useCallback(async () => {
    try {
      setD(await commandCenterApi.delivery(ws, id));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [ws, id]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (what: string, fn: () => Promise<unknown>, text: string) => {
    if (busy) return;
    setBusy(what);
    try {
      await fn();
      await load();
      await onChanged(text);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between gap-4 py-1.5">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right text-foreground">{v ?? '—'}</dd>
    </div>
  );

  return (
    <Dialog isOpen variant="side" onClose={onClose} title="Delivery" ariaLabel="Delivery details">
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !d ? (
        <LoadingBlock rows={6} />
      ) : (
        <div className="space-y-5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant(d.status)}>{pretty(d.status)}</Badge>
            <span className="text-muted-foreground">{d.providerAccepted ? (d.deliveryConfirmed ? 'Delivery confirmed by receipt' : 'Accepted by the provider, no delivery receipt yet') : 'Not handed to a provider'}</span>
          </div>
          <dl className="divide-y divide-border">
            {row('Delivery ID', <span className="font-mono">{d.id}</span>)}
            {row('Event', <span className="font-mono">{d.eventKey}</span>)}
            {row('Channel', pretty(d.channel))}
            {row('Recipient', d.recipient)}
            {row('Subject', d.subject)}
            {row('Priority', pretty(d.priority))}
            {row('Correlation ID', d.correlationId ? <span className="font-mono">{d.correlationId}</span> : null)}
            {row('Created', new Date(d.createdAt).toLocaleString())}
            {d.sentAt && row('Accepted', new Date(d.sentAt).toLocaleString())}
            {d.deliveredAt && row('Delivered', new Date(d.deliveredAt).toLocaleString())}
          </dl>

          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Route</h3>
            <dl className="divide-y divide-border">
              {row('Requested sender', d.route.requestedSenderMode ? SENDER_LABEL[d.route.requestedSenderMode] : 'Not recorded (older delivery)')}
              {row('Actual sender', d.route.actualSender ? (d.route.actualSender === 'WORKSPACE_OWN' ? 'Your account' : d.route.actualSender === 'PLATFORM' ? 'Platform' : 'Intellix.Bot official') : null)}
              {row('Provider', d.route.providerKey ? <span className="font-mono">{d.route.providerKey}</span> : null)}
              {d.route.fallbackReason && row('Fallback reason', pretty(d.route.fallbackReason))}
              {d.route.failoverFrom && row('Failover of', `${pretty(d.route.failoverFrom.channel)} (${pretty(d.route.failoverFrom.status)})`)}
              {d.route.failoverTo.length > 0 && row('Failed over to', d.route.failoverTo.map((f) => `${pretty(f.channel)} (${pretty(f.status)})`).join(', '))}
              {row('Template', d.template.id ? `${d.template.id}${d.template.version ? ` v${d.template.version}` : ''}` : null)}
            </dl>
          </section>

          {d.billing && (
            <section>
              <h3 className="mb-1 text-[13px] font-semibold text-foreground">Billing</h3>
              <dl className="divide-y divide-border">
                {row('Mode', d.billing.mode ? pretty(d.billing.mode) : null)}
                {row('Charged', d.billing.amountMinor ? money(d.billing.amountMinor, d.billing.currency) : 'Nothing')}
                {d.billing.authorization && row('Authorization', `${pretty(d.billing.authorization.status)} · held ${money(d.billing.authorization.heldMinor, d.billing.currency)}${d.billing.authorization.committedMinor ? ` · settled ${money(d.billing.authorization.committedMinor, d.billing.currency)}` : ''}`)}
              </dl>
            </section>
          )}

          {d.error && (
            <section>
              <h3 className="mb-1 text-[13px] font-semibold text-foreground">Error</h3>
              <p className="rounded-md bg-destructive/5 px-3 py-2 text-destructive">
                <span className="font-mono">{d.error.code}</span>
                {d.error.message ? ` — ${d.error.message}` : ''}
              </p>
            </section>
          )}

          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Attempts</h3>
            {d.attempts.length === 0 ? (
              <p className="text-muted-foreground">No provider attempts.</p>
            ) : (
              <ol className="space-y-1.5">
                {d.attempts.map((a) => (
                  <li key={a.number} className="rounded-md border border-border px-3 py-2">
                    <div className="flex justify-between gap-3">
                      <span className="font-medium text-foreground">#{a.number} {pretty(a.status)}</span>
                      <span className="tabular-nums text-muted-foreground">{new Date(a.at).toLocaleString()}{a.durationMs !== null ? ` · ${a.durationMs} ms` : ''}</span>
                    </div>
                    {(a.providerKey || a.responseCode) && <p className="font-mono text-muted-foreground">{[a.providerKey, a.responseCode].filter(Boolean).join(' · ')}</p>}
                    {a.errorMessage && <p className="text-destructive">{a.errorMessage}</p>}
                  </li>
                ))}
              </ol>
            )}
          </section>

          {(d.actions.retry || d.actions.resolveUnknown) && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
              {d.actions.retry && (
                <Button size="sm" loading={busy === 'retry'} onClick={() => void act('retry', () => commandCenterApi.retry(ws, d.id), 'Delivery queued again.')}>
                  Retry
                </Button>
              )}
              {d.actions.resolveUnknown && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setConfirm('NOT_SENT')}>Mark not sent</Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirm('SENT')}>Mark sent</Button>
                </>
              )}
            </div>
          )}
          {d.status === 'UNKNOWN_OUTCOME' && !d.actions.resolveUnknown && (
            <p className="text-muted-foreground">The provider did not answer in time, so this message may have been sent. Someone with retry rights can decide.</p>
          )}
        </div>
      )}

      <Dialog
        isOpen={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'SENT' ? 'Mark as sent?' : 'Mark as not sent?'}
        description={
          confirm === 'SENT'
            ? 'Any amount held for this message is charged. Choose this when the recipient got it or the provider shows it was sent.'
            : 'Any amount held is released and the delivery is marked failed. It is not resent automatically.'
        }
      >
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button
            className={cn(confirm === 'NOT_SENT' && '')}
            loading={busy === 'resolve'}
            onClick={() => confirm && void act('resolve', () => commandCenterApi.resolve(ws, id, confirm), confirm === 'SENT' ? 'Marked as sent.' : 'Marked as not sent.')}
          >
            Confirm
          </Button>
        </DialogFooter>
      </Dialog>
    </Dialog>
  );
}

/** Masked address, or a plain note when the delivery had none (the server stores a placeholder). */
function recipientText(channel: string, masked: string | null | undefined): string {
  if (masked === 'device-tokens' && channel === 'PUSH') return 'Registered devices';
  if (!masked || masked === 'device-tokens' || masked === 'no-address') return 'No address';
  if (masked === 'in-app-inbox') return 'In-app inbox';
  return masked;
}
