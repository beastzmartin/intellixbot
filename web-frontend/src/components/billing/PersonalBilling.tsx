'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { LoadState, Meter, PageHeader, Panel } from '@/components/admin/kit';
import { saasApi } from '@/lib/api/saas.api';
import { AiUsageBilling } from '@/components/settings/AiUsageBilling';
import { CreateWorkspaceWizardModal } from '@/components/workspaces/CreateWorkspaceWizardModal';

interface PersonalOverview {
  personal: boolean;
  usage: Array<{ key: string; name: string; unit?: string; monthly: boolean; used: number; limit: number | null }>;
  modules: Array<{ key: string; name: string; group: string; included: boolean; reason: string | null }>;
}

/**
 * Billing for a personal workspace. Personal workspaces are always free: no
 * subscription, checkout, seats or renewals. Limits and included features
 * come from the platform's Personal plan (Super Admin → Subscription Plans).
 */
export function PersonalBilling({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [data, setData] = useState<PersonalOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setData((await saasApi.billing(workspaceId)) as unknown as PersonalOverview);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [workspaceId]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const included = data?.modules.filter((m) => m.included) || [];
  const notIncluded = data?.modules.filter((m) => !m.included && m.reason === 'NOT_IN_PLAN') || [];

  return (
    <>
      <PageHeader
        title="Billing"
        hint="Personal workspace"
        actions={
          <Button size="sm" onClick={() => setCreating(true)}>
            Create a business workspace
          </Button>
        }
      />
      <LoadState error={error} loading={!data} has={Boolean(data)} onRetry={load}>
        {data && (
          <div className="space-y-6">
            <section className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-foreground">Free personal plan</p>
                <p className="text-xs text-muted-foreground">No subscription, no payment method and no renewals. It stays free.</p>
              </div>
              <span className="w-fit rounded-md bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">Free forever</span>
            </section>

            <div className="grid gap-6 lg:grid-cols-2">
              <Panel title="Limits and usage" hint="Set by the platform for personal workspaces.">
                {data.usage.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No limits apply.</p>
                ) : (
                  <div className="space-y-4">
                    {data.usage.map((u) => (
                      <Meter key={u.key} name={`${u.name}${u.monthly ? ' this month' : ''}`} used={u.used} limit={u.limit} />
                    ))}
                  </div>
                )}
              </Panel>
              <Panel title="Included features">
                {included.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No features are switched on for personal workspaces.</p>
                ) : (
                  <ul className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
                    {included.map((m) => (
                      <li key={m.key} className="text-foreground">
                        ✓ {m.name}
                      </li>
                    ))}
                  </ul>
                )}
                {notIncluded.length > 0 && (
                  <p className="mt-4 text-xs text-muted-foreground">
                    Team features such as {notIncluded.slice(0, 3).map((m) => m.name).join(', ')} come with a business workspace.
                  </p>
                )}
              </Panel>
            </div>

            <Panel title="AI credits" hint="What this workspace can still use this period.">
              <AiUsageBilling workspaceId={workspaceId} />
            </Panel>

            <Notice tone="info">
              Need a team, more seats or paid modules? Create a business workspace. Your personal workspace stays as it is and is never converted.
            </Notice>
          </div>
        )}
      </LoadState>
      <CreateWorkspaceWizardModal isOpen={creating} onClose={() => setCreating(false)} onCreated={() => router.push('/billing')} />
    </>
  );
}
