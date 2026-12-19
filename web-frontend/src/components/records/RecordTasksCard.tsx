'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ClipboardList } from 'lucide-react';
import { StatusPill, premiumCard } from '@/components/premium/kit';
import { resourcesApi } from '@/lib/api/resources.api';
import { taskResourcesApi, type RecordTaskEntry } from '@/lib/api/task-resources.api';

/**
 * Master Prompt 03, section 7.5 — tasks linked to this record. The server lists only tasks the
 * reader may also open; hidden tasks are not counted. Shown only when Records on Tasks is on.
 */
export function RecordTasksCard({ workspaceId, recordId }: { workspaceId: string; recordId: string }) {
  const [enabled, setEnabled] = useState(false);
  const [data, setData] = useState<{ openTasks: RecordTaskEntry[]; completedTasks: RecordTaskEntry[]; truncated: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    resourcesApi
      .getModulesOverview(workspaceId)
      .then((o: any) => {
        const m = o.modules.find((x: any) => x.key === 'records');
        const on = Boolean(m && m.workspaceStatus === 'ACTIVE' && m.enabledFeatures.includes('records_task_links'));
        if (!alive) return;
        setEnabled(on);
        if (on) taskResourcesApi.recordTasks(workspaceId, recordId).then((d) => alive && setData(d)).catch((e) => alive && setError(e?.detail || e?.message || 'Linked tasks could not be loaded.'));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [workspaceId, recordId]);

  if (!enabled) return null;
  const row = (t: RecordTaskEntry) => (
    <li key={t.linkId} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2 text-xs">
      <Link href={`/tasks/${t.taskId}`} className="min-w-0 truncate font-medium text-foreground hover:underline">
        <span className="text-muted-foreground">{t.taskKey}</span> {t.title}
      </Link>
      <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
        {t.isPrimary && <StatusPill tone="primary">Primary</StatusPill>}
        {t.relationshipRole && <span>{t.relationshipRole}</span>}
        <span>{t.status}</span>
      </span>
    </li>
  );
  return (
    <section className={`${premiumCard} mt-4 space-y-3 p-5`} aria-label="Linked tasks">
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <ClipboardList className="h-4 w-4 text-primary-ink" aria-hidden />
        <h2>Work on this record</h2>
      </div>
      {error && <p role="alert" className="text-xs text-destructive-ink">{error}</p>}
      {!data && !error && <p className="text-xs text-muted-foreground">Loading…</p>}
      {data && data.openTasks.length + data.completedTasks.length === 0 && <p className="text-xs text-muted-foreground">No tasks you can open are linked to this record.</p>}
      {data && data.openTasks.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">Open ({data.openTasks.length})</h3>
          <ul className="space-y-1.5">{data.openTasks.map(row)}</ul>
        </div>
      )}
      {data && data.completedTasks.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">Completed visits ({data.completedTasks.length})</h3>
          <ul className="space-y-1.5">{data.completedTasks.map(row)}</ul>
        </div>
      )}
      {data?.truncated && <p className="text-xs text-muted-foreground">Showing the most recent links.</p>}
    </section>
  );
}
