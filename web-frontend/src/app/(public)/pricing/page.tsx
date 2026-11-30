'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageIntro } from '@/components/public/PublicShell';
import { CYCLES, priceLine } from '@/components/saas/price';
import { limitText, money } from '@/lib/admin/format';
import { Cycle, PublicPlans, saasApi } from '@/lib/api/saas.api';

export default function PricingPage() {
  const [d, setD] = useState<PublicPlans | null>(null);
  const [error, setError] = useState(false);
  const [cycle, setCycle] = useState<Cycle>('MONTHLY');
  useEffect(() => {
    saasApi.plans().then(setD, () => setError(true));
  }, []);
  const cycles = CYCLES.filter(([c]) => d?.plans.some((p) => !p.isCustom && (p.prices[c] || 0) > 0));
  const limits = (d?.features || []).filter((f) => f.kind === 'LIMIT' && f.key !== 'seats');
  return (
    <>
      <PageIntro title="Pricing" text="You can change or cancel at any time. Your data is kept if you do." />
      <div className="mx-auto max-w-6xl px-5 pb-20">
        {error && <Notice>Pricing could not be loaded. Please try again shortly.</Notice>}
        {!d && !error && <Skeleton className="h-64" />}
        {d && d.plans.length === 0 && <Notice tone="info">Plans will be published soon. Contact us for details.</Notice>}
        {d && d.plans.length > 0 && (
          <>
            {cycles.length > 1 && (
              <div className="mb-6 inline-flex rounded-xl border border-border p-1" role="group" aria-label="Billing period">
                {cycles.map(([c, n]) => <button key={c} type="button" aria-pressed={cycle === c} onClick={() => setCycle(c)} className={`rounded-lg px-3 py-1.5 text-sm ${cycle === c ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>{n}</button>)}
              </div>
            )}
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {d.plans.map((p) => {
                const v = p.prices[cycle];
                return (
                  <section key={p.id} className="flex flex-col rounded-2xl border border-border bg-surface p-6">
                    <h2 className="text-lg font-semibold">{p.name}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
                    <p className="mt-5 text-3xl font-semibold tracking-tight">{p.isCustom ? 'Contact us' : v === null ? priceLine(p.prices, p) : v === 0 ? 'Free' : money(v, p.currency)}</p>
                    {!p.isCustom && Boolean(v) && <p className="text-sm text-muted-foreground">{p.pricingModel === 'PER_SEAT' ? 'per member, ' : ''}{cycle.toLowerCase()}, before tax</p>}
                    <ul className="mt-5 flex-1 space-y-1.5 text-sm"><li>{limitText(p.includedSeats)} members included</li>{p.seatPrices[cycle] !== null && <li>{money(p.seatPrices[cycle], p.currency)} per additional member</li>}{p.trialDays > 0 && <li>{p.trialDays}-day trial</li>}</ul>
                    <Link href={p.isCustom ? '/contact' : '/register'} className="mt-6"><Button className="w-full" variant={p.isCustom ? 'secondary' : 'primary'}>{p.isCustom ? 'Contact us' : 'Get started'}</Button></Link>
                  </section>
                );
              })}
            </div>
            <h2 className="mb-3 mt-14 text-xl font-bold tracking-tight">Compare plans</h2>
            <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
              <table className="w-full min-w-max text-sm">
                <thead><tr className="border-b border-border"><th className="px-4 py-3 text-left font-medium text-muted-foreground">Feature</th>{d.plans.map((p) => <th key={p.id} className="px-4 py-3 font-semibold">{p.name}</th>)}</tr></thead>
                <tbody>
                  <tr className="border-b border-border"><th scope="row" className="px-4 py-2.5 text-left font-normal">Members included</th>{d.plans.map((p) => <td key={p.id} className="px-4 py-2.5 text-center">{limitText(p.includedSeats)}</td>)}</tr>
                  {limits.map((f) => <tr key={f.key} className="border-b border-border"><th scope="row" className="px-4 py-2.5 text-left font-normal">{f.name}{f.unit === 'MB' ? ' (MB)' : ''}</th>{d.plans.map((p) => <td key={p.id} className="px-4 py-2.5 text-center tabular-nums">{limitText(p.limits[f.key])}</td>)}</tr>)}
                  {d.features.filter((f) => f.kind !== 'LIMIT').map((f) => <tr key={f.key} className="border-b border-border last:border-0"><th scope="row" className="px-4 py-2.5 text-left font-normal">{f.name}</th>{d.plans.map((p) => <td key={p.id} className="px-4 py-2.5 text-center">{p.modules.includes(f.key) ? <span aria-label="Included">✓</span> : <span aria-label="Not included" className="text-muted-foreground">–</span>}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </>
  );
}
