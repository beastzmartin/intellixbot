'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Copy, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { EditorOptions, FieldDef, TemplateParam, WebhookEndpoint, WebhookField } from '@/lib/api/automations.api';
import { automationsApi } from '@/lib/api/automations.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { FieldLabel, Select, errorMessage, inputClass, textareaClass } from './shared';

type Vars = Array<FieldDef & { group: string }>;

/** A WhatsApp-style bubble: the template body with each {{n}} filled from the mapping (or a placeholder). */
export function WhatsAppBubble({ body, values }: { body: string; values: string[] }) {
  const parts = body.split(/(\{\{\s*\d+\s*\}\})/g);
  return (
    <div className="rounded-xl bg-[#e7f6e4] p-3 dark:bg-[#1f3b2a]">
      <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-lg rounded-tr-none bg-white px-3 py-2 text-[13px] leading-relaxed text-[#111b21] shadow-xs dark:bg-[#005c4b] dark:text-white">
        {parts.map((p, i) => {
          const m = p.match(/\{\{\s*(\d+)\s*\}\}/);
          if (!m) return <React.Fragment key={i}>{p}</React.Fragment>;
          const v = values[Number(m[1]) - 1];
          return <span key={i} className={cn('rounded px-0.5', v ? 'bg-black/5 dark:bg-white/10' : 'bg-warning/25')}>{v || `{{${m[1]}}}`}</span>;
        })}
      </div>
    </div>
  );
}

/** Sender, approved template and one value per template parameter, with a live preview. */
export function WhatsAppTemplateFields({ id, config, set, options, vars, sampleVars }: {
  id: string;
  config: Record<string, unknown>;
  set: (patch: Record<string, unknown>) => void;
  options: EditorOptions | null;
  vars: Vars;
  sampleVars?: Record<string, string>;
}) {
  const senders = options?.whatsappSenders || [];
  const sender = senders.find((s) => s.id === config.connectionId);
  const tplRef = (config.template || {}) as { name?: string; language?: string };
  const template = sender?.templates.find((t) => t.name === tplRef.name && t.language === tplRef.language);
  const params = (Array.isArray(config.params) ? config.params : []) as TemplateParam[];
  const label = (key: string) => vars.find((v) => v.key === key)?.label || key;
  const previewValues = params.map((p) => (p.source === 'var' ? sampleVars?.[p.value] || `‹${label(p.value)}›` : p.value) || p.fallback || '');

  if (!senders.length) {
    return <p className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">This workspace has no WhatsApp Business number connected. Connect one in Integrations → WhatsApp; automations never use the platform&apos;s number.</p>;
  }
  const setParam = (i: number, patch: Partial<TemplateParam>) => set({ params: params.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  return (
    <div className="space-y-3">
      <FieldLabel label="Sender number" htmlFor={`${id}-sender`} hint={sender && !sender.healthy ? 'This number is failing; fix it in Integrations before turning the rule on.' : undefined}>
        <Select id={`${id}-sender`} value={String(config.connectionId || '')} placeholder="Choose a number"
          onChange={(v) => set({ connectionId: v, template: undefined, params: [] })}
          options={senders.map((s) => ({ value: s.id, label: `${s.name}${s.number ? ` (${s.number})` : ''}${s.healthy ? '' : ' · failing'}` }))} />
      </FieldLabel>
      {sender && (
        <FieldLabel label="Approved template" htmlFor={`${id}-tpl`} hint={sender.templates.length ? 'Only approved templates are listed. Sync templates in Integrations to refresh.' : 'No approved templates are synced for this number yet.'}>
          <Select id={`${id}-tpl`} value={template ? `${template.name}|${template.language}` : ''} placeholder="Choose a template"
            onChange={(v) => {
              const [name, language] = v.split('|');
              const t = sender.templates.find((x) => x.name === name && x.language === language);
              set({ template: { name, language }, params: Array.from({ length: t?.paramCount || 0 }, (_, i) => params[i] || { source: 'fixed', value: '' }) });
            }}
            options={sender.templates.map((t) => ({ value: `${t.name}|${t.language}`, label: `${t.name} · ${t.language}${t.category ? ` · ${t.category.toLowerCase()}` : ''}` }))} />
        </FieldLabel>
      )}
      {template && (
        <>
          {params.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-foreground">Template values</p>
              {params.map((p, i) => (
                <div key={i} className="grid items-center gap-2 xl:grid-cols-[auto_150px_minmax(0,1fr)_minmax(0,0.8fr)]">
                  <span className="font-mono text-xs text-muted-foreground">{`{{${i + 1}}}`} →</span>
                  <Select ariaLabel={`Value ${i + 1} source`} value={p.source} onChange={(v) => setParam(i, { source: v as TemplateParam['source'], value: '' })} options={[{ value: 'var', label: 'From the rule' }, { value: 'fixed', label: 'Fixed text' }]} />
                  {p.source === 'var' ? (
                    <Select ariaLabel={`Value ${i + 1}`} value={p.value} onChange={(v) => setParam(i, { value: v })} placeholder="Choose a value" options={vars.filter((v) => v.type !== 'users').map((v) => ({ value: v.key, label: `${v.group}: ${v.label}` }))} />
                  ) : (
                    <input aria-label={`Value ${i + 1}`} value={p.value} onChange={(e) => setParam(i, { value: e.target.value })} className={inputClass} />
                  )}
                  <input aria-label={`Fallback for value ${i + 1}`} placeholder="If empty (optional)" value={p.fallback || ''} onChange={(e) => setParam(i, { fallback: e.target.value || undefined })} className={inputClass} />
                </div>
              ))}
            </div>
          )}
          <div>
            <p className="mb-1.5 text-xs font-medium text-foreground">Preview</p>
            <WhatsAppBubble body={template.body} values={previewValues} />
          </div>
        </>
      )}
    </div>
  );
}

/** Team recipient with an audience preview, so nobody sends to more people than they meant to. */
export function TeamPicker({ id, value, onChange, options }: { id: string; value: string; onChange: (v: string) => void; options: EditorOptions | null }) {
  const { activeWorkspaceId: ws } = useWorkspace();
  const [aud, setAud] = useState<{ count: number; limit: number; people: Array<{ name: string }> } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setAud(null);
    setErr(null);
    if (ws && value) automationsApi.audience(ws, value).then(setAud).catch((e) => setErr(errorMessage(e)));
  }, [ws, value]);
  return (
    <div className="space-y-1.5">
      <Select id={id} value={value} onChange={onChange} placeholder="Choose a team" options={(options?.teams || []).map((t) => ({ value: t.id, label: t.name }))} />
      {err && <p className="text-xs text-destructive">{err}</p>}
      {aud && (
        <p className={cn('text-xs', aud.count > aud.limit ? 'text-destructive' : 'text-muted-foreground')}>
          Reaches {aud.count} {aud.count === 1 ? 'person' : 'people'}{aud.count ? `: ${aud.people.slice(0, 6).map((p) => p.name).join(', ')}${aud.count > 6 ? ` and ${aud.count - 6} more` : ''}` : ''}.
          {aud.count > aud.limit && ` One action may reach at most ${aud.limit}.`}
        </p>
      )}
    </div>
  );
}

export function PushToggle({ value, onChange }: { value: unknown; onChange: (v: string[]) => void }) {
  const on = Array.isArray(value) && value.includes('PUSH');
  return (
    <label className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" checked={on} onChange={() => onChange(on ? ['IN_APP'] : ['IN_APP', 'PUSH'])} />
      Also send a push notification
    </label>
  );
}

/** Extra headers as name/value rows. Secrets belong in a credential. */
export function HeadersInput({ value, onChange }: { value: unknown; onChange: (v: Record<string, string>) => void }) {
  const rows = Object.entries((value && typeof value === 'object' ? value : {}) as Record<string, string>);
  const write = (next: Array<[string, string]>) => onChange(Object.fromEntries(next));
  return (
    <div className="space-y-1.5">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex gap-1.5">
          <input aria-label={`Header ${i + 1} name`} value={k} placeholder="X-Header" onChange={(e) => write(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} className={cn(inputClass, 'w-40 font-mono text-xs')} />
          <input aria-label={`Header ${i + 1} value`} value={v} onChange={(e) => write(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} className={inputClass} />
          <Button type="button" variant="ghost" size="icon" aria-label={`Remove header ${i + 1}`} onClick={() => write(rows.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>
      ))}
      <Button type="button" variant="ghost" size="sm" onClick={() => write([...rows, [`X-Header-${rows.length + 1}`, '']])}><Plus className="h-3.5 w-3.5" aria-hidden /> Add header</Button>
    </div>
  );
}

/** Choose a stored credential, or add one. Values are sent once and never shown again. */
export function CredentialSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { activeWorkspaceId: ws, hasPermission } = useWorkspace();
  const [list, setList] = useState<Array<{ id: string; name: string; kind: string; hint: string }>>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', kind: 'BEARER', headerName: '', value: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => ws && automationsApi.credentials(ws).then(setList).catch(() => undefined);
  useEffect(() => { void load(); }, [ws]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!ws) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await automationsApi.createCredential(ws, { name: form.name, kind: form.kind, value: form.value, ...(form.kind === 'HEADER' ? { headerName: form.headerName } : {}) });
      await load();
      onChange(c.id);
      setOpen(false);
      setForm({ name: '', kind: 'BEARER', headerName: '', value: '' });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex gap-1.5">
      <Select id={id} value={value} onChange={onChange} placeholder="None" options={list.map((c) => ({ value: c.id, label: `${c.name} · ${c.kind.toLowerCase()} ${c.hint}` }))} />
      {hasPermission('automation.messaging') && (
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}><KeyRound className="h-3.5 w-3.5" aria-hidden /> New</Button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title="New credential" description="Stored encrypted. You will not see the value again.">
        <form className="space-y-3 px-5 py-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <FieldLabel label="Name" htmlFor="cred-name"><input id="cred-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} /></FieldLabel>
          <FieldLabel label="Type" htmlFor="cred-kind">
            <Select id="cred-kind" value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} options={[{ value: 'BEARER', label: 'Bearer token' }, { value: 'HEADER', label: 'Custom header' }, { value: 'BASIC', label: 'Basic (user:password)' }]} />
          </FieldLabel>
          {form.kind === 'HEADER' && <FieldLabel label="Header name" htmlFor="cred-header"><input id="cred-header" value={form.headerName} onChange={(e) => setForm({ ...form, headerName: e.target.value })} placeholder="X-Api-Key" className={cn(inputClass, 'font-mono text-xs')} /></FieldLabel>}
          <FieldLabel label="Value" htmlFor="cred-value"><input id="cred-value" type="password" autoComplete="off" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} className={inputClass} /></FieldLabel>
          {err && <p className="text-xs text-destructive">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={!form.name || form.value.length < 4}>Save</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

/** JSON body with values inserted as JSON (no quotes needed around {{value}}). */
export function JsonBodyInput({ id, value, onChange, vars }: { id: string; value: string; onChange: (v: string) => void; vars: Vars }) {
  const valid = useMemo(() => {
    if (!value.trim()) return true;
    try { JSON.parse(value.replace(/\{\{\s*[a-zA-Z0-9_.-]+\s*\}\}/g, '"x"')); return true; } catch { return false; }
  }, [value]);
  return (
    <div className="space-y-1">
      <textarea id={id} rows={5} spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} className={cn(textareaClass, 'font-mono text-xs', !valid && 'border-destructive')} placeholder={'{\n  "title": {{task.title}},\n  "priority": {{task.priority}}\n}'} />
      <div className="flex flex-wrap gap-1">
        {vars.slice(0, 8).map((v) => (
          <button key={v.key} type="button" onClick={() => onChange(`${value}{{${v.key}}}`)} className="rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-surface-hover">{v.label}</button>
        ))}
      </div>
      {!valid && <p className="text-xs text-destructive">Not valid JSON yet.</p>}
    </div>
  );
}

const FIELD_TYPES = [{ value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'boolean', label: 'Yes / no' }, { value: 'date', label: 'Date' }];

/** Incoming webhook: the fields it accepts, and its signed URL (after the rule is saved). */
export function WebhookTriggerPanel({ ruleId, fields, onFields }: { ruleId: string | null; fields: WebhookField[]; onFields: (f: WebhookField[]) => void }) {
  const { activeWorkspaceId: ws, hasPermission } = useWorkspace();
  const [hook, setHook] = useState<WebhookEndpoint | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (ws && ruleId) automationsApi.webhook(ws, ruleId).then(setHook).catch(() => undefined);
  }, [ws, ruleId]);
  const issue = async () => {
    if (!ws || !ruleId) return;
    setBusy(true);
    setErr(null);
    try {
      const h = await automationsApi.issueWebhook(ws, ruleId);
      setHook(h);
      setSecret(h.secret || null);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const absolute = (u: string) => (u.startsWith('http') ? u : `${process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/api\/v1\/?$/, '') || ''}${u}`);
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-xs font-medium text-foreground">Fields it sends</p>
        <p className="text-xs text-muted-foreground">Calls with missing required fields or wrong types are refused. Each field can be used in conditions and messages.</p>
        {fields.map((f, i) => (
          <div key={i} className="grid items-center gap-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px_auto_auto]">
            <input aria-label={`Field ${i + 1} name`} value={f.name} placeholder="orderId" onChange={(e) => onFields(fields.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={cn(inputClass, 'font-mono text-xs')} />
            <input aria-label={`Field ${i + 1} label`} value={f.label} placeholder="Order ID" onChange={(e) => onFields(fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className={inputClass} />
            <Select ariaLabel={`Field ${i + 1} type`} value={f.type} onChange={(v) => onFields(fields.map((x, j) => (j === i ? { ...x, type: v as WebhookField['type'] } : x)))} options={FIELD_TYPES} />
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={f.required} onChange={() => onFields(fields.map((x, j) => (j === i ? { ...x, required: !x.required } : x)))} /> Required</label>
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove field ${i + 1}`} onClick={() => onFields(fields.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></Button>
          </div>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={() => onFields([...fields, { name: '', label: '', type: 'text', required: false }])}><Plus className="h-3.5 w-3.5" aria-hidden /> Add field</Button>
      </div>
      <div className="space-y-2 border-t border-border-subtle pt-3">
        <p className="text-xs font-medium text-foreground">Endpoint</p>
        {!ruleId ? (
          <p className="text-xs text-muted-foreground">Save the rule to get its URL and signing secret.</p>
        ) : hook ? (
          <>
            <div className="flex items-center gap-1.5">
              <code className="min-w-0 flex-1 truncate rounded-md bg-canvas px-2 py-1.5 font-mono text-[11px]">{absolute(hook.url)}</code>
              <Button type="button" variant="ghost" size="icon" aria-label="Copy URL" onClick={() => navigator.clipboard?.writeText(absolute(hook.url))}><Copy className="h-3.5 w-3.5" /></Button>
            </div>
            {secret ? (
              <div className="rounded-lg border border-warning/50 p-2.5 text-xs">
                <p className="font-medium">Signing secret. Copy it now; it is not shown again.</p>
                <div className="mt-1 flex items-center gap-1.5">
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{secret}</code>
                  <Button type="button" variant="ghost" size="icon" aria-label="Copy secret" onClick={() => navigator.clipboard?.writeText(secret)}><Copy className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Secret {hook.secretHint}{hook.lastReceivedAt ? ` · last call ${new Date(hook.lastReceivedAt).toLocaleString()}` : ' · no calls yet'}{hook.rejectedCount ? ` · ${hook.rejectedCount} refused` : ''}</p>
            )}
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">How to sign a call</summary>
              <p className="mt-1">Send JSON with headers <code className="font-mono">X-Intellix-Timestamp</code> (Unix seconds), <code className="font-mono">X-Intellix-Signature</code> = <code className="font-mono">sha256=</code>hex HMAC-SHA256 of <code className="font-mono">timestamp + &quot;.&quot; + body</code> with the secret, and an optional <code className="font-mono">X-Intellix-Delivery</code> id. Calls older than 5 minutes, larger than 64 KB or above 60 a minute are refused; the same delivery id runs once.</p>
            </details>
            {hasPermission('automation.edit') && <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => void issue()}><RefreshCw className="h-3.5 w-3.5" aria-hidden /> New secret</Button>}
          </>
        ) : (
          hasPermission('automation.edit') && <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => void issue()}>Create URL and secret</Button>
        )}
        {err && <p className="text-xs text-destructive">{err}</p>}
      </div>
    </div>
  );
}
