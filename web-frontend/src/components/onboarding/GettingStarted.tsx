'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronRight, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { GettingStartedChecklist, onboardingApi } from '@/lib/api/onboarding.api';

/** Dashboard checklist. What is done comes from the workspace itself; dismissing it is remembered by the server. */
export function GettingStarted({ workspaceId }: { workspaceId: string }) {
  const [list, setList] = useState<GettingStartedChecklist | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    onboardingApi.checklist(workspaceId).then(setList, () => undefined);
  }, [workspaceId]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 400);
    };
    load();
    window.addEventListener('task:created', later);
    window.addEventListener('task:updated', later);
    window.addEventListener('focus', later);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('task:created', later);
      window.removeEventListener('task:updated', later);
      window.removeEventListener('focus', later);
    };
  }, [load]);

  if (!list?.visible) return null;
  const complete = list.completed === list.total;

  const dismiss = async () => {
    setFailed(false);
    try {
      await onboardingApi.dismissChecklist(workspaceId);
      setList(null);
    } catch {
      setFailed(true);
    }
  };

  return (
    <Card className="animate-step-in">
      <section aria-labelledby="getting-started" className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="getting-started" className="text-sm font-medium">
              {complete ? 'You’re up and running' : 'Getting started'}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {complete ? 'Everything on this list is done.' : `${list.completed} of ${list.total} done`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void dismiss()}
            aria-label="Dismiss getting started"
            className="-mr-1.5 -mt-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-surface-active" aria-hidden>
          <div
            className="h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-unslop"
            style={{ transform: `scaleX(${list.completed / list.total})` }}
          />
        </div>
        {failed && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            Could not dismiss this. Try again.
          </p>
        )}
        <ul className="mt-3 grid gap-x-6 sm:grid-cols-2">
          {list.items.map((item) => (
            <li key={item.key}>
              {item.done ? (
                <div className="flex min-h-[44px] items-center gap-3 py-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground">
                    <Check className="h-3 w-3" strokeWidth={3} aria-label="Done" />
                  </span>
                  <span className="text-sm text-muted-foreground line-through decoration-border-strong">{item.label}</span>
                </div>
              ) : (
                <Link
                  href={item.href}
                  className="group -mx-2 flex min-h-[44px] items-center gap-3 rounded-lg px-2 py-2 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="h-5 w-5 shrink-0 rounded-full border border-border-strong" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm">{item.label}</span>
                    <span className="block text-xs text-muted-foreground">{item.description}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                </Link>
              )}
            </li>
          ))}
        </ul>
      </section>
    </Card>
  );
}
