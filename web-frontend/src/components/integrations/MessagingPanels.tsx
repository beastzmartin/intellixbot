'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Copy, RefreshCw, Send } from 'lucide-react';
import { Tabs } from '@/components/admin/kit';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { fieldErrors, integrationsApi, type Connection, type MessageLog, type WaMappingRow, type WaTemplate } from '@/lib/api/integrations.api';
import { HubField, HubSelect, InlineNotice, Section, SecretHint, Toggle, errorText, when } from './kit';

type Notice = { tone: 'success' | 'error'; text: string } | null;

function useAction(after: () => Promise<void> | void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const run = async (what: string, fn: () => Promise<string | void>) => {
    setBusy(what);
    setNotice(null);
    setFields({});
    try {
      const msg = await fn();
      if (msg) setNotice({ tone: 'success', text: msg });
      await after();
    } catch (e) {
      setFields(fieldErrors(e));
      setNotice({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  return { busy, notice, fields, run, setNotice };
}

function ConnectionControls({ ws, conn, act, onRemoved }: { ws: string; conn: Connection; act: ReturnType<typeof useAction>; onRemoved: () => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        loading={act.busy === 'test'}
        onClick={() =>
          act.run('test', async () => {
            const r = await integrationsApi.test(ws, conn.id);
            if (!r.ok) throw new Error(r.message);
            return r.message;
          })
        }
      >
        Test connection
      </Button>
      <Button variant="ghost" loading={act.busy === 'pause'} onClick={() => act.run('pause', async () => {
        await integrationsApi.setEnabled(ws, conn.id, !conn.isEnabled);
        return conn.isEnabled ? 'Paused. Messages use the platform sender meanwhile, if allowed.' : 'Resumed.';
      })}>
        {conn.isEnabled ? 'Pause' : 'Resume'}
      </Button>
      <Button
        variant="ghost"
        className="text-destructive hover:text-destructive"
        loading={act.busy === 'remove'}
        onClick={() => {
          if (!window.confirm(`Disconnect ${conn.name}? The stored credentials are erased.`)) return;
          void act.run('remove', async () => {
            await integrationsApi.disconnect(ws, conn.id);
            onRemoved();
          });
        }}
      >
        Disconnect
      </Button>
    </div>
  );
}

export function MessageHistory({ ws, channel }: { ws: string; channel: 'EMAIL' | 'WHATSAPP' }) {
  const [rows, setRows] = useState<MessageLog[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await integrationsApi.messages(ws, { channel });
      setRows(r.items);
      setCounts(r.last30Days);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [ws, channel]);
  useEffect(() => {
    void load();
  }, [load]);
  if (error) return <InlineNotice tone="error">{error}</InlineNotice>;
  if (!rows) return <p className="text-xs text-muted-foreground">Loading messages…</p>;
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Last 30 days: <span className="font-mono tabular-nums text-foreground">{total}</span> sent through this channel, <span className="font-mono tabular-nums text-foreground">{counts.FAILED || 0}</span> failed
        {channel === 'WHATSAPP' && (
          <>
            , <span className="font-mono tabular-nums text-foreground">{(counts.DELIVERED || 0) + (counts.READ || 0)}</span> delivered
          </>
        )}
      </p>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-border px-3 py-6 text-center text-xs text-muted-foreground">No messages yet. They appear here once the workspace sends one.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {rows.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-3 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="truncate text-foreground">{m.subject || m.templateName || '—'}</div>
                <div className="text-muted-foreground">
                  <span className="font-mono">{m.recipientMasked}</span> · {m.source.toLowerCase().replace('_', ' ')}
                  {m.route === 'PLATFORM_FALLBACK' && ' · sent by the platform'}
                </div>
                {m.errorMessage && <div className="truncate text-destructive">{m.errorMessage}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge variant={m.status === 'FAILED' ? 'destructive' : m.status === 'READ' || m.status === 'DELIVERED' ? 'success' : 'secondary'}>{m.status.charAt(0) + m.status.slice(1).toLowerCase()}</Badge>
                {m.retryable && (
                  <Button size="sm" variant="ghost" loading={retrying === m.id} onClick={async () => {
                    setRetrying(m.id);
                    try {
                      await integrationsApi.retryMessage(ws, m.id);
                      await load();
                    } catch (e) {
                      setError(errorText(e));
                    } finally {
                      setRetrying(null);
                    }
                  }}>
                    Retry
                  </Button>
                )}
                <span className="w-16 text-right text-muted-foreground">{when(m.createdAt)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- SMTP ----------------------------------------------------------------------------------------------------------

export function SmtpPanel({ ws, conn, onChanged, onRemoved }: { ws: string; conn: Connection | null; onChanged: (c?: Connection) => void; onRemoved: () => void }) {
  const cfg = conn?.config || {};
  const [f, setF] = useState({
    host: cfg.host || '',
    port: String(cfg.port || 587),
    encryption: cfg.encryption || 'STARTTLS',
    username: cfg.username || '',
    password: '',
    senderName: cfg.senderName || '',
    senderEmail: cfg.senderEmail || '',
    replyTo: cfg.replyTo || '',
    fallbackToPlatform: cfg.fallbackToPlatform !== false,
  });
  const [to, setTo] = useState('');
  const [tab, setTab] = useState<'setup' | 'messages'>('setup');
  const act = useAction(() => onChanged());
  const set = (k: string) => (v: any) => setF((x) => ({ ...x, [k]: v }));

  const save = () =>
    act.run('save', async () => {
      const body: Record<string, unknown> = {
        host: f.host.trim(),
        port: Number(f.port),
        encryption: f.encryption,
        username: f.username.trim(),
        senderName: f.senderName.trim(),
        senderEmail: f.senderEmail.trim(),
        replyTo: f.replyTo.trim() || null,
        fallbackToPlatform: f.fallbackToPlatform,
      };
      if (f.password) body.password = f.password;
      const saved = await integrationsApi.saveSmtp(ws, body, conn?.id);
      setF((x) => ({ ...x, password: '' }));
      const test = await integrationsApi.test(ws, saved.id);
      onChanged(test.connection || saved);
      if (!test.ok) throw new Error(`Saved, but the connection test failed: ${test.message}`);
      return test.message;
    });

  return (
    <div className="space-y-5">
      {conn && <Tabs tabs={[['setup', 'Setup'], ['messages', 'Delivery log']]} value={tab} onChange={setTab} />}
      {tab === 'messages' && conn ? (
        <MessageHistory ws={ws} channel="EMAIL" />
      ) : (
        <>
          {act.notice && <InlineNotice tone={act.notice.tone}>{act.notice.text}</InlineNotice>}
          <Section title="Server">
            <div className="grid gap-3 sm:grid-cols-[1fr_96px]">
              <HubField label="SMTP host" value={f.host} onChange={set('host')} placeholder="smtp.example.com" error={act.fields.host} required mono />
              <HubField label="Port" type="number" value={f.port} onChange={set('port')} error={act.fields.port} required />
            </div>
            <HubSelect
              label="Encryption"
              value={f.encryption}
              onChange={(v) => setF((x) => ({ ...x, encryption: v, port: v === 'SSL_TLS' && x.port === '587' ? '465' : v === 'STARTTLS' && x.port === '465' ? '587' : x.port }))}
              options={[['STARTTLS', 'STARTTLS (usually port 587)'], ['SSL_TLS', 'SSL/TLS (usually port 465)']]}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <HubField label="Username" value={f.username} onChange={set('username')} autoComplete="off" />
              <HubField
                label={conn?.credentialHints.password ? 'Replace password' : 'Password'}
                type="password"
                value={f.password}
                onChange={set('password')}
                autoComplete="new-password"
                hint={conn?.credentialHints.password ? <SecretHint hint={conn.credentialHints.password} /> : 'Use an app password if your provider offers one'}
              />
            </div>
          </Section>
          <Section title="Sender">
            <div className="grid gap-3 sm:grid-cols-2">
              <HubField label="Sender name" value={f.senderName} onChange={set('senderName')} placeholder="Your company" error={act.fields.senderName} />
              <HubField label="Sender email" value={f.senderEmail} onChange={set('senderEmail')} placeholder="team@yourcompany.com" error={act.fields.senderEmail} required />
            </div>
            <HubField label="Reply-to" value={f.replyTo} onChange={set('replyTo')} placeholder="Optional" error={act.fields.replyTo} />
            <Toggle
              label="Use the platform mail server if this one fails"
              hint={cfg.fallbackToPlatform === undefined ? 'Can be overridden by the platform policy' : 'Timeouts are never resent, to avoid duplicates'}
              checked={f.fallbackToPlatform}
              onChange={set('fallbackToPlatform')}
            />
          </Section>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            {conn ? <ConnectionControls ws={ws} conn={conn} act={act} onRemoved={onRemoved} /> : <span />}
            <Button onClick={save} loading={act.busy === 'save'}>
              {conn ? 'Save and test' : 'Connect and test'}
            </Button>
          </div>
          {conn && (
            <Section title="Send a test email" hint="Sent through this server with your sender details">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act.run('mail', async () => {
                    const r = await integrationsApi.testEmail(ws, conn.id, to.trim());
                    if (!r.ok) throw new Error(r.message);
                    return `${r.message} Check the inbox of ${to.trim()}.`;
                  });
                }}
              >
                <div className="flex-1">
                  <HubField label="Recipient" value={to} onChange={setTo} type="email" placeholder="you@example.com" />
                </div>
                <Button type="submit" variant="outline" className="mt-6" loading={act.busy === 'mail'} disabled={!to.includes('@')}>
                  <Send className="h-4 w-4" strokeWidth={1.5} />
                  Send
                </Button>
              </form>
            </Section>
          )}
        </>
      )}
    </div>
  );
}

// ---- WhatsApp ------------------------------------------------------------------------------------------------------

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 text-xs text-muted-foreground">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground">{value}</code>
        <Button size="icon" variant="ghost" aria-label={`Copy ${label}`} onClick={async () => {
          await navigator.clipboard.writeText(value).catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}>
          <Copy className="h-4 w-4" strokeWidth={1.5} />
        </Button>
      </div>
      {copied && <div className="mt-1 text-xs text-muted-foreground">Copied</div>}
    </div>
  );
}

export function WhatsAppPanel({
  ws,
  conn,
  onChanged,
  onRemoved,
  initialTab = 'setup',
}: {
  ws: string;
  conn: Connection | null;
  onChanged: (c?: Connection) => void;
  onRemoved: () => void;
  initialTab?: 'setup' | 'templates' | 'messages';
}) {
  const cfg = conn?.config || {};
  const [tab, setTab] = useState<'setup' | 'templates' | 'messages'>(conn ? initialTab : 'setup');
  const [f, setF] = useState({ wabaId: cfg.wabaId || '', phoneNumberId: cfg.phoneNumberId || '', apiVersion: cfg.apiVersion || 'v21.0', defaultLanguage: cfg.defaultLanguage || 'en', accessToken: '', appSecret: '', fallbackToPlatform: cfg.fallbackToPlatform !== false });
  const [webhook, setWebhook] = useState<{ callbackUrl: string; verifyToken: string | null } | null>(null);
  const [templates, setTemplates] = useState<WaTemplate[] | null>(null);
  const [mapping, setMapping] = useState<WaMappingRow[]>([]);
  const [mapFilter, setMapFilter] = useState('');
  const [testTo, setTestTo] = useState('');
  const [testTpl, setTestTpl] = useState('');
  const act = useAction(() => onChanged());
  const set = (k: string) => (v: any) => setF((x) => ({ ...x, [k]: v }));

  const loadTemplates = useCallback(async () => {
    if (!conn) return;
    const [t, m] = await Promise.all([integrationsApi.templates(ws, conn.id), integrationsApi.mapping(ws, conn.id)]);
    setTemplates(t);
    setMapping(m);
  }, [ws, conn]);

  useEffect(() => {
    if (conn && tab === 'templates') void loadTemplates().catch((e) => act.setNotice({ tone: 'error', text: errorText(e) }));
    if (conn && tab === 'setup') void integrationsApi.webhookSetup(ws, conn.id).then(setWebhook).catch(() => setWebhook(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn?.id, tab]);

  const approved = (templates || []).filter((t) => t.status === 'APPROVED' && (t.category || '').toUpperCase() !== 'AUTHENTICATION');

  return (
    <div className="space-y-5">
      {conn && <Tabs tabs={[['setup', 'Setup'], ['templates', 'Templates'], ['messages', 'Message history']]} value={tab} onChange={setTab} />}
      {act.notice && <InlineNotice tone={act.notice.tone}>{act.notice.text}</InlineNotice>}

      {tab === 'messages' && conn && <MessageHistory ws={ws} channel="WHATSAPP" />}

      {tab === 'templates' && conn && (
        <>
          <Section
            title="Templates from Meta"
            hint={`Only approved templates can be sent. Last synced ${when(cfg.lastTemplateSyncAt)}.`}
            actions={
              <Button size="sm" variant="outline" loading={act.busy === 'sync'} onClick={() => act.run('sync', async () => {
                const r = await integrationsApi.syncTemplates(ws, conn.id);
                await loadTemplates();
                return `Synced ${r.total} templates, ${r.approved} approved.`;
              })}>
                <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
                Sync templates
              </Button>
            }
          >
            {!templates ? (
              <p className="text-xs text-muted-foreground">Loading…</p>
            ) : templates.length === 0 ? (
              <p className="rounded-xl border border-border px-3 py-6 text-center text-xs text-muted-foreground">No templates yet. Sync to load the templates of your WhatsApp Business account.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {templates.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono text-foreground">{t.name}</span>
                      <span className="ml-2 text-muted-foreground">
                        {t.language} · {(t.category || 'other').toLowerCase()} · {t.bodyParamCount} variable{t.bodyParamCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <Badge variant={t.status === 'APPROVED' ? 'success' : t.status === 'REJECTED' ? 'destructive' : 'secondary'}>{t.status.charAt(0) + t.status.slice(1).toLowerCase()}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section
            title="Notifications sent from your number"
            hint="Every notification that can go out on WhatsApp is listed. A mapping is checked when you save: the template must be approved in Meta, in the chosen language, and need no more values than the notification provides."
          >
            <input
              type="search"
              value={mapFilter}
              onChange={(e) => setMapFilter(e.target.value)}
              placeholder="Filter notifications"
              aria-label="Filter notifications"
              className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-[13px] text-foreground sm:w-72"
            />
            <div className="divide-y divide-border rounded-xl border border-border">
              {Object.entries(
                mapping
                  .filter((m) => !mapFilter.trim() || `${m.label} ${m.key}`.toLowerCase().includes(mapFilter.trim().toLowerCase()))
                  .reduce<Record<string, WaMappingRow[]>>((acc, m) => {
                    const k = m.category || 'Other';
                    (acc[k] ||= []).push(m);
                    return acc;
                  }, {}),
              ).map(([category, rows]) => (
                <div key={category} className="px-3 py-2">
                  <p className="pb-1 text-[11px] font-medium text-muted-foreground">{category.charAt(0) + category.slice(1).toLowerCase().replace(/_/g, ' ')}</p>
                  {rows.map((m) => {
                    const err = act.fields[`mappings.${m.key}`];
                    const flag =
                      m.validation === 'PARAMETER_MISMATCH'
                        ? `Template needs ${m.templateParamCount} values; this notification sends ${m.providedParamCount}`
                        : m.validation === 'TEMPLATE_NOT_APPROVED'
                        ? `Template is ${String(m.templateStatus || '').toLowerCase()} in Meta`
                        : m.validation === 'TEMPLATE_MISSING'
                        ? 'Template no longer synced'
                        : null;
                    return (
                      <div key={m.key} className="grid items-center gap-2 py-1.5 sm:grid-cols-[1fr_260px]">
                        <div className="min-w-0">
                          <span className="text-[13px] text-foreground">{m.label}</span>
                          <span className="ml-2 font-mono text-[11px] text-muted-foreground">{m.key}</span>
                          {(err || flag) && <p className="text-[11px] text-destructive">{err || flag}</p>}
                        </div>
                        <select
                          aria-label={`Template for ${m.label}`}
                          aria-invalid={Boolean(err || flag) || undefined}
                          value={m.mapping ? `${m.mapping.name}|${m.mapping.language}` : ''}
                          onChange={(e) => {
                            const [name, language] = e.target.value ? e.target.value.split('|') : [null, null];
                            setMapping((all) => all.map((x) => (x.key === m.key ? { ...x, mapping: name ? { name, language: language as string } : null, validation: name ? x.validation : 'UNMAPPED' } : x)));
                          }}
                          className="h-9 rounded-lg border border-input-border bg-input px-2 text-[13px] text-foreground"
                        >
                          <option value="">Not mapped</option>
                          {approved.map((t) => (
                            <option key={t.id} value={`${t.name}|${t.language}`}>
                              {t.name} ({t.language}, {t.bodyParamCount} value{t.bodyParamCount === 1 ? '' : 's'})
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <Button loading={act.busy === 'map'} onClick={() => act.run('map', async () => {
                const saved = await integrationsApi.saveMapping(ws, conn.id, mapping.map((m) => ({ eventKey: m.key, templateName: m.mapping?.name || null, language: m.mapping?.language || null })));
                setMapping(saved);
                return 'Template mapping saved.';
              })}>
                Save mapping
              </Button>
            </div>
          </Section>
          <Section title="Send a test message" hint="Sends one approved template from your number to the number you enter. Meta may charge your account for the conversation; Intellix.Bot does not.">
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <input
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="Number with country code"
                aria-label="Test recipient number"
                inputMode="tel"
                className="h-9 rounded-lg border border-input-border bg-input px-3 text-[13px] text-foreground"
              />
              <select aria-label="Template to test" value={testTpl} onChange={(e) => setTestTpl(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2 text-[13px] text-foreground">
                <option value="">Choose a template</option>
                {approved.map((t) => (
                  <option key={t.id} value={`${t.name}|${t.language}`}>{t.name} ({t.language})</option>
                ))}
              </select>
              <Button
                variant="outline"
                disabled={!testTo.trim() || !testTpl}
                loading={act.busy === 'testwa'}
                onClick={() => act.run('testwa', async () => {
                  const [templateName, language] = testTpl.split('|');
                  const r = await integrationsApi.testWhatsApp(ws, conn.id, { to: testTo.trim(), templateName, language });
                  if (!r.ok) throw new Error(r.message);
                  return r.message;
                })}
              >
                <Send className="h-4 w-4" strokeWidth={1.5} />
                Send test
              </Button>
            </div>
            {act.fields.to && <p className="text-[11px] text-destructive">{act.fields.to}</p>}
          </Section>
        </>
      )}

      {tab === 'setup' && (
        <>
          <InlineNotice>
            Uses the WhatsApp Business Cloud API from Meta. Messages to people outside a 24-hour conversation need approved templates, and people who reply STOP no longer receive messages from this number.
          </InlineNotice>
          <Section title="Account">
            <div className="grid gap-3 sm:grid-cols-2">
              <HubField label="Business account ID" value={f.wabaId} onChange={set('wabaId')} error={act.fields.wabaId} required mono />
              <HubField label="Phone number ID" value={f.phoneNumberId} onChange={set('phoneNumberId')} error={act.fields.phoneNumberId} hint="Not the phone number itself" required mono />
              <HubField label="Graph API version" value={f.apiVersion} onChange={set('apiVersion')} error={act.fields.apiVersion} mono />
              <HubField label="Default language" value={f.defaultLanguage} onChange={set('defaultLanguage')} error={act.fields.defaultLanguage} mono />
            </div>
          </Section>
          <Section title="Credentials" hint="Stored encrypted. They are never shown again after saving.">
            <HubField
              label={conn?.credentialHints.accessToken ? 'Replace access token' : 'Permanent access token'}
              type="password"
              value={f.accessToken}
              onChange={set('accessToken')}
              error={act.fields.accessToken}
              autoComplete="new-password"
              hint={conn?.credentialHints.accessToken ? <SecretHint hint={conn.credentialHints.accessToken} /> : 'A system user token with whatsapp_business_messaging and whatsapp_business_management'}
            />
            <HubField
              label={conn?.credentialHints.appSecret ? 'Replace app secret' : 'App secret'}
              type="password"
              value={f.appSecret}
              onChange={set('appSecret')}
              error={act.fields.appSecret}
              autoComplete="new-password"
              hint={conn?.credentialHints.appSecret ? <SecretHint hint={conn.credentialHints.appSecret} /> : 'Used to check that webhooks really come from Meta'}
            />
            <Toggle label="Use the platform WhatsApp sender if this number fails" checked={f.fallbackToPlatform} onChange={set('fallbackToPlatform')} hint="Only until a sender mode is chosen in the Notification Command Center, which then decides. The platform sender is always paid from the wallet first; opt-outs and timeouts are never resent." />
          </Section>
          {conn && webhook && (
            <Section title="Webhook" hint="In your Meta app, under WhatsApp > Configuration, paste these and subscribe to the messages field">
              <CopyRow label="Callback URL" value={webhook.callbackUrl} />
              {webhook.verifyToken && <CopyRow label="Verify token" value={webhook.verifyToken} />}
            </Section>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            {conn ? <ConnectionControls ws={ws} conn={conn} act={act} onRemoved={onRemoved} /> : <span />}
            <Button loading={act.busy === 'save'} onClick={() => act.run('save', async () => {
              const body: Record<string, unknown> = { wabaId: f.wabaId.trim(), phoneNumberId: f.phoneNumberId.trim(), apiVersion: f.apiVersion.trim(), defaultLanguage: f.defaultLanguage.trim(), fallbackToPlatform: f.fallbackToPlatform };
              if (f.accessToken) body.accessToken = f.accessToken.trim();
              if (f.appSecret) body.appSecret = f.appSecret.trim();
              const saved = await integrationsApi.saveWhatsApp(ws, body, conn?.id);
              setF((x) => ({ ...x, accessToken: '', appSecret: '' }));
              const test = await integrationsApi.test(ws, saved.id);
              onChanged(test.connection || saved);
              if (!test.ok) throw new Error(`Saved, but Meta refused the connection: ${test.message}`);
              return `${test.message} Next, sync your templates.`;
            })}>
              {conn ? 'Save and test' : 'Connect and test'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
