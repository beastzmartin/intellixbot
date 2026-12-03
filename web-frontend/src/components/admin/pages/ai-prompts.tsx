'use client';

/** AI Management: Prompt Templates — versions, drafts, playground with model comparison, activation and rollback. */
import React, { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { ActionDialog, Field, LoadState, PageHeader, Panel, adminSend, useAdmin } from '@/components/admin/kit';
import { queryString, when } from '@/lib/admin/format';
import { AI, Dot, ms, usd } from '@/components/admin/ai/shared';
import { cn } from '@/lib/utils';

const placeholders = (s: string): string[] => {
  const out: string[] = [];
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) if (!out.includes(m[1])) out.push(m[1]);
  return out;
};

export function AiPromptsPage() {
  const { can } = useAdminAccess();
  const { data, error, loading, reload } = useAdmin<any[]>('/ai/prompts');
  const [key, setKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const list = (data || []).filter((t) => !search || t.key.includes(search.toLowerCase()) || t.description.toLowerCase().includes(search.toLowerCase()));
  const current = (data || []).find((t) => t.key === key) || list[0];
  return (
    <>
      <PageHeader title="Prompt templates" hint="Every AI feature runs from a versioned template. Draft a change, test it on real models, then publish and activate it; roll back to any earlier version at once" />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
          <nav aria-label="Templates" className="space-y-3">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search templates" className="h-9 w-full rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary" />
            <ul className="space-y-0.5">
              {list.map((t) => (
                <li key={t.key}>
                  <button
                    type="button"
                    onClick={() => setKey(t.key)}
                    aria-current={current?.key === t.key}
                    className={cn('flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors', current?.key === t.key ? 'bg-surface-hover font-medium' : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground')}
                  >
                    <span className="truncate font-mono text-xs">{t.key}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">v{t.activeVersion}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          {current && <TemplateEditor key={current.key} t={current} canManage={can('ai.manage')} onChanged={reload} />}
        </div>
      </LoadState>
    </>
  );
}

function TemplateEditor({ t, canManage, onChanged }: { t: any; canManage: boolean; onChanged: () => void }) {
  const active = t.versions.find((v: any) => v.version === t.activeVersion) || { version: t.builtin.version, system: t.builtin.system, user: t.builtin.user };
  const [system, setSystem] = useState<string>(active.system);
  const [user, setUser] = useState<string>(active.user);
  const [notes, setNotes] = useState('');
  const [publish, setPublish] = useState(false);
  const [activate, setActivate] = useState<number | null>(null);
  const dirty = system !== active.system || user !== active.user;
  const used = useMemo(() => placeholders(`${system}\n${user}`), [system, user]);
  const problems = [
    ...t.required.filter((r: string) => !used.includes(r)).map((r: string) => `{{${r}}} is required`),
    ...used.filter((u) => !t.required.includes(u) && !t.optional.includes(u)).map((u) => `{{${u}}} is not a variable of this template`),
  ];
  const versions = [
    ...t.versions.map((v: any) => ({ ...v, source: 'Published' })),
    { version: t.builtin.version, status: t.activeSource === 'BUILTIN' ? 'ACTIVE' : 'BUILT-IN', system: t.builtin.system, user: t.builtin.user, notes: 'Shipped with the app', createdAt: null, source: 'Built in' },
  ];
  return (
    <div className="min-w-0 space-y-6">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-mono text-sm font-semibold">{t.key}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              Required <span className="font-mono">{t.required.map((r: string) => `{{${r}}}`).join(' ') || 'none'}</span>
              {t.optional.length > 0 && (
                <>
                  {' '}
                  · optional <span className="font-mono">{t.optional.map((r: string) => `{{${r}}}`).join(' ')}</span>
                </>
              )}
            </p>
          </div>
          <Badge variant="default">Active v{t.activeVersion}</Badge>
        </div>
      </Panel>
      <Panel title={dirty ? 'Draft (not saved)' : `Version ${active.version}`} hint="User text is fenced in <input> tags by the engine; keep {{variables}} inside the fences you see">
        <div className="space-y-4">
          <Field name="System prompt" rows={6} value={system} onChange={setSystem} disabled={!canManage} />
          <Field name="User prompt" rows={8} value={user} onChange={setUser} disabled={!canManage} />
          {problems.length > 0 && <Notice>{problems.join('. ')}</Notice>}
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={!dirty || problems.length > 0} onClick={() => setPublish(true)}>
                Publish as new version
              </Button>
              <Button
                variant="secondary"
                disabled={!dirty}
                onClick={() => {
                  setSystem(active.system);
                  setUser(active.user);
                }}
              >
                Discard draft
              </Button>
            </div>
          )}
        </div>
      </Panel>
      <Playground t={t} system={system} user={user} dirty={dirty} disabled={!canManage || problems.length > 0} />
      <Panel title="Versions">
        <ul className="divide-y divide-border">
          {versions.map((v: any) => (
            <li key={`${v.source}-${v.version}`} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div className="min-w-0">
                <p>
                  <span className="font-mono">v{v.version}</span> <span className="text-muted-foreground">· {v.source}</span>{' '}
                  {v.status === 'ACTIVE' ? <Badge variant="success">Active</Badge> : <span className="text-xs text-muted-foreground">{v.status === 'DRAFT' ? 'Not activated' : v.status === 'RETIRED' ? 'Retired' : ''}</span>}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {v.notes || '—'}
                  {v.createdAt && ` · ${when(v.createdAt)}`}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSystem(v.system);
                    setUser(v.user);
                  }}
                >
                  Load
                </Button>
                {canManage && v.status !== 'ACTIVE' && (
                  <Button size="sm" variant="secondary" onClick={() => setActivate(v.version)}>
                    {v.version < t.activeVersion ? 'Roll back to this' : 'Activate'}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Panel>
      {publish && (
        <ActionDialog
          title={`Publish a new version of ${t.key}`}
          description="It is saved as a draft version. Activate it when the playground results look right."
          confirm="Publish"
          onClose={() => setPublish(false)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/ai/prompts/${t.key}/versions`, { system, user, notes: notes || undefined, reason });
            setNotes('');
            onChanged();
          }}
        >
          <Field name="What changed" value={notes} onChange={setNotes} />
        </ActionDialog>
      )}
      {activate !== null && (
        <ActionDialog
          title={`Activate version ${activate}`}
          description="Every new request for this template uses it from now on. Requests record the version they used."
          confirm="Activate"
          onClose={() => setActivate(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/ai/prompts/${t.key}/versions/${activate}/activate`, { reason });
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function Playground({ t, system, user, dirty, disabled }: { t: any; system: string; user: string; dirty: boolean; disabled: boolean }) {
  const models = useAdmin<any[]>(`${AI}/models${queryString({ kind: 'TEXT' })}`);
  const vars = useMemo(() => [...t.required, ...t.optional] as string[], [t]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [schema, setSchema] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any | null>(null);
  useEffect(() => {
    if (!picked.length && models.data?.length) {
      const used = models.data.filter((m) => m.usedAs.includes('Default'));
      setPicked((used.length ? used : models.data).slice(0, 1).map((m) => m.id));
    }
  }, [models.data, picked.length]);
  const run = async () => {
    setBusy(true);
    setError(null);
    let parsed: object | undefined;
    if (schema.trim()) {
      try {
        parsed = JSON.parse(schema);
      } catch {
        setError('The schema is not valid JSON.');
        setBusy(false);
        return;
      }
    }
    try {
      setResult(
        await adminSend('POST', `${AI}/playground`, {
          templateKey: t.key,
          ...(dirty ? { draft: { system, user } } : {}),
          variables: Object.fromEntries(vars.map((v) => [v, values[v] || ''])),
          models: picked,
          ...(parsed ? { schema: parsed } : {}),
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const enabled = (models.data || []).filter((m) => m.enabled);
  return (
    <Panel title="Playground" hint={`Runs ${dirty ? 'the draft above' : `version ${t.activeVersion}`} on up to three models with the platform key. Calls are real and recorded`}>
      <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          {vars.map((v) => (
            <Field key={v} name={`{{${v}}}`} rows={v.toLowerCase().includes('instruction') || v === 'text' ? 3 : undefined} value={values[v] || ''} onChange={(x) => setValues({ ...values, [v]: x })} required={t.required.includes(v)} />
          ))}
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Models to compare</legend>
          <div className="flex flex-wrap gap-2">
            {[0, 1, 2].map((i) => (
              <select
                key={i}
                aria-label={`Model ${i + 1}`}
                value={picked[i] || ''}
                onChange={(e) => {
                  const next = [...picked];
                  next[i] = e.target.value;
                  setPicked(next.filter(Boolean));
                }}
                className="h-9 max-w-72 rounded-xl border border-border bg-input px-2.5 font-mono text-xs outline-none focus:border-primary"
              >
                <option value="">{i === 0 ? 'Choose a model' : 'None'}</option>
                {enabled.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            ))}
          </div>
        </fieldset>
        <Field name="Validate against JSON Schema" rows={3} value={schema} onChange={setSchema} placeholder='{"type":"object","properties":{"title":{"type":"string"}},"required":["title"]}' hint="Optional. Each answer is checked and marked valid or invalid" />
        {error && <Notice>{error}</Notice>}
        <Button onClick={run} loading={busy} disabled={disabled || !picked.length}>
          Run
        </Button>
      </div>
      {result && (
        <div className={cn('mt-6 grid gap-4', result.steps.length > 1 && 'md:grid-cols-2', result.steps.length > 2 && 'xl:grid-cols-3')}>
          {result.steps.map((s: any) => (
            <article key={s.model} className="min-w-0 rounded-xl border border-border p-4">
              <header className="flex items-start justify-between gap-2">
                <p className="truncate font-mono text-xs">{s.model}</p>
                <Dot tone={s.ok ? 'ok' : 'bad'} />
              </header>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                {ms(s.latencyMs)} · {usd(s.costUsd)}
                {s.promptTokens !== undefined && ` · ${s.promptTokens}/${s.completionTokens} tok`}
              </p>
              <p className={cn('mt-2 text-xs', s.ok ? 'text-muted-foreground' : 'text-destructive')}>{s.detail}</p>
              {s.output && <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-hover p-3 text-xs">{s.output}</pre>}
            </article>
          ))}
        </div>
      )}
    </Panel>
  );
}
