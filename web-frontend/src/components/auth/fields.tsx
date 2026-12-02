'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, Eye, EyeOff, Search } from 'lucide-react';
import { COUNTRIES, defaultCountryIso } from '@/lib/auth/countries';
import { looksNumeric, passwordStrength, toE164 } from '@/lib/auth/auth-helpers';
import { PasswordPolicyInfo } from '@/lib/api/auth.api';
import { cn } from '@/lib/utils';

const FIELD =
  'flex h-11 w-full items-center rounded-xl border bg-input text-base transition-colors sm:text-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30';

export function Field({
  label,
  error,
  hint,
  action,
  children,
}: {
  label: string;
  error?: string | null;
  hint?: React.ReactNode;
  action?: React.ReactNode;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => React.ReactNode;
}) {
  const id = useId();
  const msgId = `${id}-msg`;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        {action}
      </div>
      {children({ id, describedBy: error || hint ? msgId : undefined, invalid: Boolean(error) })}
      {(error || hint) && (
        <p id={msgId} className={cn('mt-1.5 text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

export function TextField({
  label,
  error,
  hint,
  ...props
}: { label: string; error?: string | null; hint?: React.ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} error={error} hint={hint}>
      {({ id, describedBy, invalid }) => (
        <div className={cn(FIELD, invalid ? 'border-destructive' : 'border-border')}>
          <input
            {...props}
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className="h-full w-full rounded-xl bg-transparent px-3.5 outline-none placeholder:text-muted-foreground"
          />
        </div>
      )}
    </Field>
  );
}

/** Remembers the chosen country for this visit so switching methods does not reset it. */
export function useCountry() {
  const [iso, setIsoState] = useState('IN');
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = sessionStorage.getItem('auth_country');
    } catch {}
    setIsoState(saved && COUNTRIES.some((c) => c.iso === saved) ? saved : defaultCountryIso());
  }, []);
  const setIso = (next: string) => {
    setIsoState(next);
    try {
      sessionStorage.setItem('auth_country', next);
    } catch {}
  };
  const country = useMemo(() => COUNTRIES.find((c) => c.iso === iso) || COUNTRIES[0], [iso]);
  return { country, setIso, format: (raw: string) => toE164(raw, country.code) };
}

export function CountrySelect({
  iso,
  onChange,
  disabled,
}: {
  iso: string;
  onChange: (iso: string) => void;
  disabled?: boolean;
}) {
  const country = useMemo(() => COUNTRIES.find((c) => c.iso === iso) || COUNTRIES[0], [iso]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.includes(q.startsWith('+') ? q : `+${q}`) ||
        c.iso.toLowerCase().includes(q),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => searchRef.current?.focus(), 0);
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative h-full shrink-0 border-r border-border">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Country code: ${country.name} ${country.code}`}
        onClick={() => {
          setQuery('');
          setOpen((v) => !v);
        }}
        className="flex h-full items-center gap-1.5 px-3 text-sm font-medium text-foreground hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
      >
        <span className="font-mono text-xs uppercase text-muted-foreground">{country.iso}</span>
        <span className="tabular-nums">{country.code}</span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose country calling code"
          className="absolute left-0 top-full z-50 mt-1.5 w-72 overflow-hidden rounded-xl border border-border bg-surface shadow-lg"
        >
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search country or dial code..."
              aria-label="Search country or dial code"
              className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-3 text-center text-xs text-muted-foreground">No matching countries</li>
            ) : (
              filtered.map((c) => {
                const selected = c.iso === iso;
                return (
                  <li key={c.iso} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(c.iso);
                        setOpen(false);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors hover:bg-surface-hover',
                        selected ? 'bg-primary/5 font-semibold text-primary' : 'text-foreground',
                      )}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span className="w-6 font-mono text-[11px] text-muted-foreground">{c.iso}</span>
                        <span className="truncate">{c.name}</span>
                      </span>
                      <span className="ml-2 flex items-center gap-1.5 tabular-nums text-muted-foreground">
                        {c.code}
                        {selected && <Check className="h-3.5 w-3.5 text-primary" aria-hidden />}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Email-or-mobile input. The country selector appears only when a number is being typed. */
export function IdentifierField({
  mode,
  value,
  onChange,
  onBlur,
  country,
  onCountry,
  error,
  label,
  autoFocus,
  disabled,
  showCountryPicker,
}: {
  mode: 'any' | 'email' | 'phone';
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  country: string;
  onCountry: (iso: string) => void;
  error?: string | null;
  label?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  showCountryPicker?: boolean;
}) {
  const showCountry =
    showCountryPicker ??
    (mode === 'phone' ? !value.trim().startsWith('+') : mode === 'any' && looksNumeric(value) && !value.trim().startsWith('+'));
  const text = label || { any: 'Email or mobile number', email: 'Email address', phone: 'WhatsApp number' }[mode];
  return (
    <Field label={text} error={error}>
      {({ id, describedBy, invalid }) => (
        <div className={cn(FIELD, 'overflow-visible', invalid ? 'border-destructive' : 'border-border')}>
          {showCountry && <CountrySelect iso={country} onChange={onCountry} disabled={disabled} />}
          <input
            id={id}
            name={mode === 'phone' ? 'tel' : mode === 'email' ? 'email' : 'username'}
            type={mode === 'phone' ? 'tel' : mode === 'email' ? 'email' : 'text'}
            inputMode={mode === 'phone' ? 'tel' : 'email'}
            autoComplete={mode === 'phone' ? 'tel-national' : mode === 'email' ? 'email' : 'username'}
            autoCapitalize="none"
            spellCheck={false}
            autoFocus={autoFocus}
            disabled={disabled}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            value={value}
            onBlur={onBlur}
            onChange={(e) => onChange(e.target.value)}
            placeholder={mode === 'phone' ? 'Mobile number' : 'name@company.com'}
            className="h-full w-full min-w-0 rounded-xl bg-transparent px-3.5 outline-none placeholder:text-muted-foreground"
          />
        </div>
      )}
    </Field>
  );
}

export function PasswordField({
  label = 'Password',
  value,
  onChange,
  onBlur,
  error,
  autoComplete = 'current-password',
  action,
  showStrength,
  policy,
  autoFocus,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  error?: string | null;
  autoComplete?: 'current-password' | 'new-password';
  action?: React.ReactNode;
  showStrength?: boolean;
  policy?: Partial<PasswordPolicyInfo>;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const s = passwordStrength(value, policy);
  const colors = ['bg-muted', 'bg-destructive', 'bg-warning', 'bg-info', 'bg-success'];
  return (
    <div>
      <Field label={label} error={error} action={action}>
        {({ id, describedBy, invalid }) => (
          <div className={cn(FIELD, invalid ? 'border-destructive' : 'border-border')}>
            <input
              id={id}
              type={visible ? 'text' : 'password'}
              autoComplete={autoComplete}
              autoFocus={autoFocus}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              maxLength={256}
              value={value}
              onBlur={onBlur}
              onChange={(e) => onChange(e.target.value)}
              className="h-full w-full min-w-0 rounded-xl bg-transparent px-3.5 outline-none"
            />
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              aria-label={visible ? 'Hide password' : 'Show password'}
              aria-pressed={visible}
              className="mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        )}
      </Field>
      {showStrength && (
        <div className="mt-2" aria-live="polite">
          <div className="flex gap-1" aria-hidden>
            {[1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className={cn('h-1 flex-1 rounded-full transition-colors', i <= s.score ? colors[s.score] : 'bg-border')}
              />
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {[s.label, s.hint].filter(Boolean).join('. ')}
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * One-time code entry. A single real input sits over the drawn boxes, so paste, SMS/WhatsApp autofill,
 * password managers, and screen readers all work natively.
 */
export function OtpInput({
  value,
  onChange,
  onComplete,
  error,
  disabled,
  label = 'Verification code',
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  error?: string | null;
  disabled?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  // Also after a failed attempt, when the field is enabled again
  useEffect(() => {
    if (!disabled) ref.current?.focus();
  }, [disabled]);
  return (
    <Field label={label} error={error}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <div className="grid grid-cols-6 gap-2" aria-hidden>
            {Array.from({ length: 6 }, (_, i) => (
              <span
                key={i}
                className={cn(
                  'flex h-12 items-center justify-center rounded-xl border bg-input font-mono text-xl font-semibold tabular-nums transition-colors',
                  invalid
                    ? 'border-destructive'
                    : focused && i === Math.min(value.length, 5)
                      ? 'border-primary ring-2 ring-primary/30'
                      : 'border-border',
                )}
              >
                {value[i] || ''}
              </span>
            ))}
          </div>
          <input
            ref={ref}
            id={id}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            maxLength={12}
            disabled={disabled}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            value={value}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => {
              const next = e.target.value.replace(/\D/g, '').slice(0, 6);
              onChange(next);
              if (next.length === 6 && next !== value) onComplete?.(next);
            }}
            className="absolute inset-0 h-full w-full cursor-text rounded-xl bg-transparent text-transparent caret-transparent opacity-[0.01] outline-none"
          />
        </div>
      )}
    </Field>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
  error,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
  error?: string | null;
}) {
  return (
    <div>
      <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={Boolean(error)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-[var(--primary)]"
        />
        <span className="leading-snug">{children}</span>
      </label>
      {error && <p className="mt-1.5 text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Active links to Terms of Service and Privacy Policy pages. */
export function TermsText({
  lead = 'I agree to the',
  termsUrl,
  privacyUrl,
}: {
  lead?: string;
  termsUrl?: string;
  privacyUrl?: string;
}) {
  const terms = termsUrl || process.env.NEXT_PUBLIC_TERMS_URL || '/terms';
  const privacy = privacyUrl || process.env.NEXT_PUBLIC_PRIVACY_URL || '/privacy';
  const renderLink = (href: string, text: string) =>
    href.startsWith('http') ? (
      <a href={href} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
        {text}
      </a>
    ) : (
      <Link href={href} className="font-medium text-primary hover:underline">
        {text}
      </Link>
    );
  return (
    <>
      {lead} {renderLink(terms, 'Terms of Service')} and {renderLink(privacy, 'Privacy Policy')}.
    </>
  );
}

/** Official Google Identity button following brand visual restraint on light and dark surfaces. */
export function GoogleSignInButton({
  onClick,
  loading,
  disabled,
  label = 'Continue with Google',
}: {
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      className="flex h-11 w-full items-center justify-center gap-3 rounded-xl border border-border bg-surface px-4 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60"
    >
      <svg className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.37 24 12 24Z"
        />
        <path
          fill="#FBBC05"
          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.37 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
        />
      </svg>
      <span>{loading ? 'Connecting to Google…' : label}</span>
    </button>
  );
}
