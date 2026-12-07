'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Example, automationsApi } from '@/lib/api/automations.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { errorMessage, inputClass } from './shared';

/** Starter rules. Using one makes a switched-off draft the person can change before anything runs. */
export function ExamplesTab() {
  const { activeWorkspaceId: ws, hasPermission } = useWorkspace();
  const router = useRouter();
  const [examples, setExamples] = useState<Example[] | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canCreate = hasPermission('automation.create');

  useEffect(() => {
    if (!ws) return;
    automationsApi.examples(ws).then(setExamples).catch((e) => { setError(errorMessage(e)); setExamples([]); });
  }, [ws]);

  const categories = useMemo(() => Array.from(new Set((examples || []).map((e) => e.category))), [examples]);
  const shown = (examples || []).filter((e) => (!category || e.category === category) && `${e.name} ${e.description}`.toLowerCase().includes(q.toLowerCase()));

  const use = async (e: Example) => {
    if (!ws) return;
    setBusy(e.id);
    setError(null);
    try {
      const rule = await automationsApi.create(ws, { exampleId: e.id });
      router.push(`/automations/${rule.id}`);
    } catch (err) {
      setError(errorMessage(err, 'Could not create the draft.'));
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search examples" aria-label="Search examples" className={cn(inputClass, 'pl-9')} />
        </div>
        <div className="flex gap-1" role="group" aria-label="Category">
          {['', ...categories].map((c) => (
            <button key={c || 'all'} type="button" onClick={() => setCategory(c)} aria-pressed={category === c}
              className={cn('h-8 rounded-lg px-3 text-xs', category === c ? 'bg-surface-active text-foreground' : 'text-muted-foreground hover:bg-surface-hover')}>
              {c || 'All'}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {examples === null ? (
        <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36 rounded-xl" />)}</div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {shown.map((e) => (
            <article key={e.id} className="flex flex-col rounded-xl border border-border bg-surface p-4">
              <p className="text-xs text-muted-foreground">{e.category}</p>
              <h3 className="mt-1 text-[13px] font-medium text-foreground">{e.name}</h3>
              <p className="mt-1 text-[13px] text-muted-foreground">{e.description}</p>
              <p className="mt-3 rounded-lg bg-canvas px-3 py-2 text-[13px] text-foreground">{e.summary}</p>
              {e.needs.length > 0 && <p className="mt-2 text-xs text-muted-foreground">You still need to: {e.needs.join(' ')}</p>}
              <div className="mt-auto pt-3">
                {canCreate && (
                  <Button size="sm" variant="outline" loading={busy === e.id} onClick={() => use(e)}>
                    Use example
                  </Button>
                )}
              </div>
            </article>
          ))}
          {!shown.length && <p className="text-sm text-muted-foreground">No examples match.</p>}
        </div>
      )}
    </div>
  );
}
