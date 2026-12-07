'use client';

import React, { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { automationStudioApi } from '@/lib/api/automation-studio.api';
import { groupMatrix, stateText, stateTone, type ModuleMatrix } from '@/lib/automations/module-matrix';

const KIND: Record<string, string> = { TRIGGER: 'When', CONDITION: 'If', ACTION: 'Then' };

const badgeVariant = (state: ModuleMatrix['rows'][number]['state']) => {
  const tone = stateTone(state);
  return tone === 'neutral' ? ('outline' as const) : tone;
};

/**
 * What Automation Studio can connect to in this workspace, per module. Every state and reason comes from the server
 * (`/automations/module-matrix`); items that are not built say exactly what they are waiting for.
 */
export function ModuleCoverage({ workspaceId }: { workspaceId: string }) {
  const [matrix, setMatrix] = useState<ModuleMatrix | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setMatrix(null);
    setFailed(false);
    automationStudioApi
      .moduleMatrix(workspaceId, ctrl.signal)
      .then(setMatrix)
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [workspaceId]);

  return (
    <section aria-label="What automations can connect to" className="rounded-xl border border-border bg-surface">
      <details>
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-foreground">
          What automations can connect to
          {matrix && (
            <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">
              {matrix.rows.filter((r) => r.state === 'AVAILABLE').length} of {matrix.rows.length} ready here
            </span>
          )}
        </summary>
        <div className="border-t border-border px-4 py-3">
          {failed && <p className="text-sm text-muted-foreground">Coverage could not be loaded. Try again later.</p>}
          {!matrix && !failed && <Skeleton className="h-32 rounded-lg" />}
          {matrix && (
            <div className="space-y-4">
              {groupMatrix(matrix.rows).map((g) => (
                <div key={g.module}>
                  <h3 className="text-[13px] font-medium text-foreground">
                    {g.label} <span className="font-normal text-muted-foreground tabular-nums">· {g.ready}/{g.total}</span>
                  </h3>
                  <ul className="mt-1 divide-y divide-border">
                    {g.rows.map((r) => (
                      <li key={`${r.module}-${r.item}`} className="flex flex-wrap items-start justify-between gap-2 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] text-foreground">
                            <span className="text-muted-foreground">{KIND[r.kind]} · </span>
                            {r.item}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{stateText(r)}</p>
                        </div>
                        <Badge variant={badgeVariant(r.state)}>
                          {r.state === 'AVAILABLE' ? 'Ready' : r.state === 'DEFERRED' ? 'Not yet' : 'Unavailable'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
