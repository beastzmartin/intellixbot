'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { RulesTab } from '@/components/automations/RulesTab';
import { ExamplesTab } from '@/components/automations/ExamplesTab';
import { RunHistoryTab } from '@/components/automations/RunHistoryTab';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const TABS = [
  ['rules', 'My rules'],
  ['examples', 'Examples'],
  ['runs', 'Run history'],
] as const;
type Tab = (typeof TABS)[number][0];

export default function AutomationsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <Studio />
    </Suspense>
  );
}

function Studio() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { hasPermission } = useWorkspace();
  const tab = (TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'rules') as Tab;
  const canCreate = hasPermission('automation.create');
  const canHistory = hasPermission('automation.history');
  const go = (t: Tab, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ ...(t === 'rules' ? {} : { tab: t }), ...extra });
    router.replace(`${pathname}${q.toString() ? `?${q}` : ''}`, { scroll: false });
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Automations</h1>
          <p className="mt-1 text-sm text-muted-foreground">When something happens, check a few conditions, then act. Rules start switched off.</p>
        </div>
        {canCreate && (
          <Link href="/automations/new">
            <Button>
              <Plus className="h-4 w-4" aria-hidden />
              New rule
            </Button>
          </Link>
        )}
      </header>

      <nav className="flex gap-1 border-b border-border" aria-label="Automation sections">
        {TABS.filter(([k]) => k !== 'runs' || canHistory).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => go(k)}
            aria-current={tab === k ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-[13px] font-medium',
              tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === 'rules' && <RulesTab onHistory={(ruleId) => go('runs', { ruleId })} onExamples={() => go('examples')} />}
      {tab === 'examples' && <ExamplesTab />}
      {tab === 'runs' && canHistory && <RunHistoryTab initialRuleId={params.get('ruleId') || undefined} initialRunId={params.get('runId') || undefined} />}
    </div>
  );
}
