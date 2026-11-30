'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { LoadState, PageHeader, Panel, PlainTable, Stat, Status } from '@/components/admin/kit';
import { day, money, num } from '@/lib/admin/format';
import { saasApi } from '@/lib/api/saas.api';

export default function AffiliatePage() {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => {
    saasApi.affiliate().then((x) => { setD(x); setError(null); }, (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    try {
      await fn();
      load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const a = d?.account;
  const total = (s: string) => {
    const t = (d?.totals || []).filter((x: any) => x.status === s);
    return t.length ? t.map((x: any) => money(x._sum.amountMinor, x.currency)).join(' + ') : '0';
  };
  const count = (s: string) => d?.referrals?.find((r: any) => r.status === s)?._count || 0;
  const link = a && typeof window !== 'undefined' ? `${window.location.origin}/register?ref=${a.code}` : '';
  return (
    <>
      <PageHeader title="Affiliate program" hint="Earn a commission when people you refer become paying customers." />
      {error && d && <Notice className="mb-4">{error}</Notice>}
      <LoadState error={error} loading={!d} has={Boolean(d)} onRetry={load}>
        {d && !a && (d.enabled ? <Panel><p className="text-sm text-muted-foreground">Your application is reviewed before your link becomes active.</p><Button className="mt-4" loading={busy} onClick={() => run(saasApi.joinAffiliate)}>Apply to join</Button></Panel> : <Notice tone="info">The affiliate program is not open right now.</Notice>)}
        {a && (
          <div className="space-y-6">
            {a.status !== 'APPROVED' && <Notice tone="info">Your account is {a.status.toLowerCase()}. Referrals count only while it is approved.</Notice>}
            <Panel title="Your referral link"><div className="flex flex-wrap items-center gap-3"><code className="min-w-0 break-all rounded-lg bg-muted px-3 py-2 text-sm">{link}</code><Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => undefined)}>{copied ? 'Copied' : 'Copy link'}</Button></div></Panel>
            <Panel title="Results" actions={a.status === 'APPROVED' && <Button size="sm" loading={busy} onClick={() => run(saasApi.payout)}>Request payout</Button>} hint={d.minimumPayoutMinor ? `Minimum payout ${money(d.minimumPayoutMinor)}` : undefined}>
              <dl className="grid grid-cols-2 gap-6 md:grid-cols-5"><Stat name="Registered" value={num(count('REGISTERED') + count('CONVERTED'))} /><Stat name="Became customers" value={num(count('CONVERTED'))} /><Stat name="Pending" value={total('PENDING')} /><Stat name="Approved" value={total('APPROVED')} /><Stat name="Paid" value={total('PAID')} /></dl>
            </Panel>
            <Panel title="Payouts"><PlainTable rows={d.payouts} empty="No payouts yet." columns={[{ key: 'd', name: 'Requested', render: (p) => day(p.createdAt) }, { key: 'a', name: 'Amount', right: true, render: (p) => money(p.amountMinor, p.currency) }, { key: 's', name: 'Status', render: (p) => <Status value={p.status} /> }, { key: 'reference', name: 'Reference', render: (p) => p.reference || '—' }]} /></Panel>
          </div>
        )}
      </LoadState>
    </>
  );
}
