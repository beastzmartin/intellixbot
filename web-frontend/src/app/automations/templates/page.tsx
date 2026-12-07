'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { automationStudioApi } from '@/lib/api/automation-studio.api';
import { ApiError } from '@/lib/api/errors';
import { placeholderValues, reasonText, type TemplateList, type TemplateSummary } from '@/lib/automations/governance';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const INPUT =
  'h-8 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

/** Template gallery: platform and workspace templates, cloned into a private draft of this workspace. */
export default function AutomationTemplatesPage() {
  const router = useRouter();
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const canManage = hasPermission('automation.manage');
  const [data, setData] = useState<TemplateList | null>(null);
  const [category, setCategory] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<TemplateSummary | null>(null);
  const [name, setName] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setError(null);
    try {
      setData(await automationStudioApi.templates(activeWorkspaceId, category ? { category } : {}));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Templates could not be loaded.');
    }
  }, [activeWorkspaceId, category]);
  useEffect(() => void load(), [load]);

  const open = (t: TemplateSummary) => {
    setPicked(t);
    setName(t.name);
    setValues({});
    setCloneError(null);
  };
  const clone = async () => {
    if (!activeWorkspaceId || !picked) return;
    setBusy(true);
    setCloneError(null);
    try {
      const raw = Object.fromEntries(
        Object.entries(values).map(([k, v]) => [k, picked.placeholders.find((p) => p.key === k)?.type.endsWith('[]') ? v.split(',').map((x) => x.trim()).filter(Boolean) : v.trim()]),
      );
      const r = await automationStudioApi.cloneTemplate(activeWorkspaceId, picked.id, { name, values: placeholderValues(picked.placeholders, raw) });
      router.push(`/automations/${r.ruleId}`);
    } catch (e) {
      setCloneError(e instanceof ApiError ? e.message : 'The template could not be used.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-border pb-4">
        <Link href="/automations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Automations
        </Link>
        <h1 className="mt-1 text-lg text-foreground">Templates</h1>
        <p className="text-xs text-muted-foreground">Start from a ready workflow. You get a private draft to review before anything runs.</p>
      </div>
      {data && data.categories.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
          {['', ...data.categories].map((c) => (
            <Button key={c || 'all'} size="sm" variant={category === c ? 'primary' : 'outline'} onClick={() => setCategory(c)}>
              {c ? label(c) : 'All'}
            </Button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!data && !error && <Skeleton className="h-40 rounded-xl" />}
      {data && data.templates.length === 0 && <p className="text-sm text-muted-foreground">No templates yet.</p>}
      {data && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.templates.map((t) => (
            <li key={t.id} className="flex flex-col rounded-xl border border-border p-4">
              <div className="flex items-center gap-2">
                <p className="text-sm text-foreground">{t.name}</p>
                {t.scope === 'WORKSPACE' && <Badge variant="outline">This workspace</Badge>}
              </div>
              <p className="mt-1 flex-1 text-xs text-muted-foreground">{t.description}</p>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {label(t.category)} · {t.steps} steps{t.placeholders.length ? ` · ${t.placeholders.length} to fill in` : ''}
              </p>
              {!t.available && <p className="mt-1 text-[11px] text-warning">{t.reasons.map(reasonText).join('; ')}</p>}
              {canManage && (
                <Button className="mt-3 self-start" size="sm" variant="outline" disabled={!t.available} onClick={() => open(t)}>
                  Use template
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={Boolean(picked)} onClose={() => setPicked(null)} title="Use template">
        {picked && (
          <div className="space-y-3">
            <label className="block text-xs text-muted-foreground">
              Name
              <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {picked.placeholders.map((p) => (
              <label key={p.key} className="block text-xs text-muted-foreground">
                {p.label}
                {p.required ? ' (required)' : ''}
                <input
                  className={INPUT}
                  value={values[p.key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [p.key]: e.target.value }))}
                  placeholder={p.type.endsWith('[]') ? 'Ids, comma separated' : 'Id'}
                />
              </label>
            ))}
            {picked.placeholders.length > 0 && <p className="text-[11px] text-muted-foreground">You can also leave these empty and choose them in the builder.</p>}
            {cloneError && <p role="alert" className="text-sm text-destructive">{cloneError}</p>}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setPicked(null)}>Cancel</Button>
              <Button size="sm" onClick={clone} loading={busy} disabled={busy || !name.trim()}>Create draft</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
