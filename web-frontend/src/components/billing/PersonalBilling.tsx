'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { Check, LoadState, Meter, PageHeader, Panel } from '@/components/admin/kit';
import { saasApi } from '@/lib/api/saas.api';
import { AiUsageBilling } from '@/components/settings/AiUsageBilling';
import { CreateWorkspaceWizardModal } from '@/components/workspaces/CreateWorkspaceWizardModal';

interface PersonalOverview {
  personal: boolean;
  canManage?: boolean;
  usage: Array<{ key: string; name: string; unit?: string; monthly: boolean; used: number; limit: number | null }>;
  modules: Array<{ key: string; name: string; group: string; included: boolean; reason: string | null }>;
  workspaceAllowance?: {
    free: number | null;
    extra: number;
    limit: number | null;
    owned: number;
  } | null;
  consents?: Array<{ channel: string; category: string; enabled: boolean }>;
}

/**
 * Personal subscription & usage overview for a personal workspace owner.
 * Kept strictly isolated from organizational billing administration (seats, company invoices, org wallets).
 */
export function PersonalBilling({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [data, setData] = useState<PersonalOverview | null>(null);
  const [consents, setConsents] = useState<Array<{ channel: string; category: string; enabled: boolean }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const overview = (await saasApi.personalBilling(workspaceId)) as unknown as PersonalOverview;
      setData(overview);
      setConsents(Array.isArray(overview.consents) ? overview.consents : []);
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
  const allowance = data?.workspaceAllowance;

  const isConsentOn = (category: string, channel: string, fallback: boolean) =>
    consents.find((c) => c.category === category && c.channel === channel)?.enabled ?? fallback;

  const toggleConsent = (category: string, channel: string) => (next: boolean) => {
    void saasApi
      .setPersonalConsent(workspaceId, category, channel, next)
      .then(setConsents, (err) => setError((err as Error).message));
  };

  return (
    <>
      <PageHeader
        title="Plan & Usage"
        hint="Personal workspace subscription & AI credits"
        actions={
          <Button size="sm" onClick={() => setCreating(true)}>
            Create a business workspace
          </Button>
        }
      />
      <LoadState error={error} loading={!data} has={Boolean(data)} onRetry={load}>
        {data && (
          <div className="space-y-6">
            <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-foreground">Free personal plan</p>
                <p className="text-xs text-muted-foreground">
                  Includes personal tasks, projects, ideas, templates, checklists, calendar, time tracking, and personal analytics.
                  Organizational team billing, seats, and company invoices live strictly inside business workspaces.
                </p>
              </div>
              <span className="w-fit shrink-0 rounded-md bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Active · Free forever
              </span>
            </section>

            <div className="grid gap-6 lg:grid-cols-2">
              <Panel title="Personal limits and usage" hint="Usage across your private personal workspace and owned business workspace quota.">
                <div className="space-y-4">
                  {data.usage.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No usage caps apply to your personal workspace.</p>
                  ) : (
                    data.usage.map((u) => (
                      <Meter key={u.key} name={`${u.name}${u.monthly ? ' this month' : ''}`} used={u.used} limit={u.limit} />
                    ))
                  )}
                  {allowance && (
                    <Meter
                      name="Owned team / business workspaces"
                      used={allowance.owned}
                      limit={allowance.limit}
                    />
                  )}
                </div>
              </Panel>
              <Panel title="Included personal features">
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
                    Organizational modules such as {notIncluded.slice(0, 3).map((m) => m.name).join(', ')} are available in team or business workspaces.
                  </p>
                )}
              </Panel>
            </div>

            <Panel title="AI credits" hint="What your personal workspace can use this period.">
              <AiUsageBilling workspaceId={workspaceId} />
            </Panel>

            <Panel title="Personal message preferences" hint="Manage service notices and promotional communication preferences for your account.">
              <div className="space-y-2.5">
                <Check
                  name="Product news and service notices by email"
                  checked={isConsentOn('ANNOUNCEMENT', 'EMAIL', true)}
                  onChange={toggleConsent('ANNOUNCEMENT', 'EMAIL')}
                />
                <Check
                  name="Offers by email"
                  checked={isConsentOn('PROMOTION', 'EMAIL', false)}
                  onChange={toggleConsent('PROMOTION', 'EMAIL')}
                />
                <Check
                  name="Offers on WhatsApp"
                  checked={isConsentOn('PROMOTION', 'WHATSAPP', false)}
                  onChange={toggleConsent('PROMOTION', 'WHATSAPP')}
                />
              </div>
            </Panel>

            <Notice tone="info">
              Need team collaboration, shared seats, HRMS, or company invoicing? Create a business workspace. Your personal workspace remains private and unchanged.
            </Notice>
          </div>
        )}
      </LoadState>
      <CreateWorkspaceWizardModal isOpen={creating} onClose={() => setCreating(false)} onCreated={() => router.push('/billing')} />
    </>
  );
}
