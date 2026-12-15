'use client';

import React, { useId } from 'react';
import { Mail } from 'lucide-react';
import type { Connection, Health, ProviderKey } from '@/lib/api/integrations.api';
import { cn } from '@/lib/utils';

/** Recognizable vendor marks, drawn inline so they work offline and in both themes. */
export function BrandMark({ provider, size = 36, className }: { provider: ProviderKey; size?: number; className?: string }) {
  const box = cn('inline-flex shrink-0 items-center justify-center rounded-[10px] border border-border bg-surface', className);
  const s = { width: size, height: size };
  const glyph = Math.round(size * 0.62);
  if (provider === 'GOOGLE_CALENDAR') {
    return (
      <span className={box} style={s} aria-hidden>
        <svg width={glyph} height={glyph} viewBox="0 0 48 48">
          <rect x="6" y="6" width="36" height="36" rx="5" fill="#fff" />
          <path d="M6 13a7 7 0 0 1 7-7h22a7 7 0 0 1 7 7v2H6z" fill="#4285F4" />
          <path d="M42 15v20l-7 7V15z" fill="#34A853" opacity=".9" />
          <path d="M6 35V15h29v27H13a7 7 0 0 1-7-7z" fill="#fff" />
          <path d="M35 42v-7h7z" fill="#EA4335" />
          <path d="M6 35a7 7 0 0 0 7 7h22v-7z" fill="#188038" opacity=".25" />
          <rect x="6" y="6" width="36" height="36" rx="5" fill="none" stroke="#DADCE0" />
          <text x="20.5" y="33" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="14" fontWeight="700" fill="#1A73E8">
            31
          </text>
        </svg>
      </span>
    );
  }
  if (provider === 'WHATSAPP_CLOUD') {
    return (
      <span className={box} style={s} aria-hidden>
        <svg width={glyph} height={glyph} viewBox="0 0 24 24">
          <path
            fill="#25D366"
            d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"
          />
        </svg>
      </span>
    );
  }
  if (provider === 'SMTP') {
    return (
      <span className={box} style={s} aria-hidden>
        <Mail className="text-foreground" style={{ width: glyph * 0.8, height: glyph * 0.8 }} strokeWidth={1.5} />
      </span>
    );
  }
  // Model Context Protocol mark, and the Intellix.Bot server using the same protocol
  return (
    <span className={cn(box, provider === 'MCP_SERVER' && 'bg-foreground')} style={s} aria-hidden>
      <svg width={glyph} height={glyph} viewBox="0 0 24 24" fill="none" stroke={provider === 'MCP_SERVER' ? 'var(--background)' : 'currentColor'} strokeWidth="1.8" strokeLinecap="round" className="text-foreground">
        <path d="M3.5 11.2 11 3.7a2.6 2.6 0 0 1 3.7 3.7l-5.7 5.7" />
        <path d="m9.2 12.9 5.6-5.6a2.6 2.6 0 0 1 3.7 3.7l-6.8 6.8a.9.9 0 0 0 0 1.3l1.4 1.4" />
        <path d="M12.9 5.6 7.3 11.2a2.6 2.6 0 0 0 3.7 3.7l5.6-5.6" />
      </svg>
    </span>
  );
}

const HEALTH: Record<Health, { label: string; dot: string; text: string; pill: string }> = {
  HEALTHY: { label: 'Healthy', dot: 'bg-success', text: 'text-success-ink', pill: 'bg-success/10 ring-success/20' },
  DEGRADED: { label: 'Degraded', dot: 'bg-warning', text: 'text-warning-ink', pill: 'bg-warning/10 ring-warning/25' },
  FAILING: { label: 'Failing', dot: 'bg-destructive', text: 'text-destructive-ink', pill: 'bg-destructive/10 ring-destructive/20' },
  NEEDS_ATTENTION: { label: 'Needs attention', dot: 'bg-warning', text: 'text-warning-ink', pill: 'bg-warning/10 ring-warning/25' },
  PAUSED: { label: 'Paused', dot: 'bg-muted-foreground/50', text: 'text-muted-foreground', pill: 'bg-muted ring-border' },
  UNKNOWN: { label: 'Not checked', dot: 'bg-muted-foreground/50', text: 'text-muted-foreground', pill: 'bg-muted ring-border' },
};

/** The hub's signal lamp: a compact pill with a status dot, used for every connection's health. Healthy pulses. */
export function StatusLamp({ health, className, quiet }: { health: Health; className?: string; quiet?: boolean }) {
  const h = HEALTH[health] || HEALTH.UNKNOWN;
  if (quiet) {
    return (
      <span className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground', className)}>
        <span className={cn('h-1.5 w-1.5 rounded-full', h.dot)} aria-hidden />
        {h.label}
      </span>
    );
  }
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', h.pill, h.text, className)}>
      <span className="relative inline-flex h-1.5 w-1.5" aria-hidden>
        {health === 'HEALTHY' && <span className={cn('absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 motion-reduce:hidden', h.dot)} />}
        <span className={cn('relative inline-flex h-1.5 w-1.5 rounded-full', h.dot)} />
      </span>
      {h.label}
    </span>
  );
}

const STATUS_TEXT: Record<Connection['status'], string> = {
  PENDING: 'Waiting for a successful test',
  CONNECTED: 'Connected',
  ERROR: 'Error',
  NEEDS_REAUTH: 'Needs reconnecting',
  DISABLED: 'Paused',
  DISCONNECTED: 'Disconnected',
};
export const statusText = (s: Connection['status']) => STATUS_TEXT[s] || s;

export const control =
  'w-full rounded-xl border border-input-border bg-input px-3 text-sm text-foreground shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)] placeholder:text-muted-foreground transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-4 focus:ring-primary/10 focus:border-primary disabled:opacity-60';

export function HubField({
  label,
  value,
  onChange,
  type = 'text',
  hint,
  error,
  placeholder,
  required,
  autoComplete = 'off',
  mono,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  hint?: React.ReactNode;
  error?: string;
  placeholder?: string;
  required?: boolean;
  autoComplete?: string;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] font-medium text-foreground">
        {label}
        {required && <span className="text-muted-foreground"> (required)</span>}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        spellCheck={false}
        aria-invalid={Boolean(error)}
        aria-describedby={error || hint ? `${id}-d` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cn(control, 'h-9', mono && 'font-mono text-[13px]', error && 'border-destructive focus:ring-destructive/15')}
      />
      {(error || hint) && (
        <p id={`${id}-d`} className={cn('mt-1 text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

export function HubSelect({ label, value, onChange, options, hint }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; hint?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] font-medium text-foreground">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cn(control, 'h-9')}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 py-2', disabled && 'opacity-60')}>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-foreground">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          checked ? 'border-transparent bg-brand-gradient shadow-sm shadow-indigo-500/25' : 'border-border bg-surface-active',
        )}
      >
        <span className={cn('absolute left-0 top-0.5 h-3.5 w-3.5 rounded-full bg-background shadow-sm transition-transform duration-150', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
      </button>
    </label>
  );
}

export function Section({ title, hint, actions, children }: { title: string; hint?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-foreground">{title}</h3>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function InlineNotice({ tone = 'neutral', children }: { tone?: 'neutral' | 'error' | 'success' | 'warning'; children: React.ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-xl border px-3.5 py-2.5 text-[13px]',
        tone === 'error' && 'border-destructive/20 bg-destructive/[0.05] text-destructive-ink',
        tone === 'success' && 'border-success/20 bg-success/[0.05] text-success-ink',
        tone === 'warning' && 'border-warning/25 bg-warning/[0.06] text-foreground',
        tone === 'neutral' && 'border-border/80 bg-muted/40 text-muted-foreground',
      )}
    >
      {children}
    </div>
  );
}

/** Masked secret value with its last characters, shown next to "replace" inputs. */
export function SecretHint({ hint }: { hint?: string }) {
  if (!hint) return null;
  return <span className="font-mono text-xs text-muted-foreground">Saved {hint}</span>;
}

export function errorText(err: unknown): string {
  return (err as Error)?.message || 'Something went wrong. Try again.';
}

export function when(iso?: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} h ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

/** For use inside a sentence, like "Checked just now". Dates keep their own casing. */
export function whenLower(iso?: string | null): string {
  const w = when(iso);
  return w === 'Just now' || w === 'Never' ? w.toLowerCase() : w;
}

export const ACTION_LABEL: Record<string, string> = {
  CREATED: 'Added',
  CONNECTED: 'Connected',
  RECONNECTED: 'Reconnected',
  CONFIG_UPDATED: 'Settings changed',
  TESTED: 'Connection test',
  TEST_EMAIL: 'Test email',
  ASSISTANT_SETTINGS: 'WhatsApp assistant',
  ENABLED: 'Resumed',
  DISABLED: 'Paused',
  DISCONNECTED: 'Disconnected',
  SYNC: 'Sync',
  RESYNC_REQUESTED: 'Resync requested',
  TEMPLATE_SYNC: 'Template sync',
  TEMPLATE_MAPPING_UPDATED: 'Template mapping',
  WEBHOOK: 'Webhook',
  WEBHOOK_VERIFY: 'Webhook check',
  DISCOVERY: 'Discovery',
  CAPABILITY_UPDATED: 'Tool permissions',
  TOOL_EXECUTED: 'Tool run',
  TOOL_BLOCKED: 'Tool blocked',
  TOOL_APPROVAL_REQUESTED: 'Approval requested',
  TOOL_APPROVED: 'Approved',
  TOOL_REJECTED: 'Rejected',
  TOKEN_CREATED: 'Token created',
  TOKEN_REVOKED: 'Token revoked',
  OAUTH_AUTHORIZED: 'Authorized',
  OAUTH_FAILED: 'Authorization failed',
  NEEDS_REAUTH: 'Access lost',
  CONNECT_FAILED: 'Connection failed',
  MESSAGE_RETRIED: 'Message retried',
  POLICY_UPDATED: 'Platform policy',
  CALENDAR_RECREATED: 'Calendar recreated',
};
