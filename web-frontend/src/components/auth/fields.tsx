'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { COUNTRIES, defaultCountryIso } from '@/lib/auth/countries';
import { looksNumeric, passwordStrength, toE164 } from '@/lib/auth/auth-helpers';
import { cn } from '@/lib/utils';

const FIELD =
  'flex h-11 w-full items-center rounded-xl border bg-input text-sm transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30';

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

function CountrySelect({ iso, onChange }: { iso: string; onChange: (iso: string) => void }) {
  const country = COUNTRIES.find((c) => c.iso === iso);
  return (
    <div className="relative h-full shrink-0 border-r border-border">
      <span className="pointer-events-none flex h-full items-center px-3 text-sm font-medium" aria-hidden>
        {country?.iso} {country?.code}
      </span>
      <select
        value={iso}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Country code"
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {COUNTRIES.map((c) => (
          <option key={c.iso} value={c.iso}>
            {c.name} ({c.code})
          </option>
        ))}
      </select>
    </div>
  );
}

/** Email-or-mobile input. The country selector appears only when a number is being typed. */
export function IdentifierField({
  mode,
  value,
  onChange,
  country,
  onCountry,
  error,
  label,
  autoFocus,
  disabled,
}: {
  mode: 'any' | 'email' | 'phone';
  value: string;
  onChange: (v: string) => void;
  country: string;
  onCountry: (iso: string) => void;
  error?: string | null;
  label?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const showCountry =
    mode === 'phone' ? !value.trim().startsWith('+') : mode === 'any' && looksNumeric(value) && !value.trim().startsWith('+');
  const text = label || { any: 'Email or mobile number', email: 'Email address', phone: 'WhatsApp number' }[mode];
  return (
    <Field label={text} error={error}>
      {({ id, describedBy, invalid }) => (
        <div className={cn(FIELD, 'overflow-hidden', invalid ? 'border-destructive' : 'border-border')}>
          {showCountry && <CountrySelect iso={country} onChange={onCountry} />}
          <input
            id={id}
            name={mode === 'phone' ? 'tel' : 'username'}
            type={mode === 'phone' ? 'tel' : mode === 'email' ? 'email' : 'text'}
            inputMode={mode === 'phone' ? 'tel' : 'email'}
            autoComplete={mode === 'phone' ? 'tel' : 'username'}
            autoCapitalize="none"
            spellCheck={false}
            autoFocus={autoFocus}
            disabled={disabled}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={mode === 'phone' ? 'Mobile number' : 'name@company.com'}
            className="h-full w-full min-w-0 bg-transparent px-3.5 outline-none placeholder:text-muted-foreground"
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
  error,
  autoComplete = 'current-password',
  action,
  showStrength,
  autoFocus,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  autoComplete?: 'current-password' | 'new-password';
  action?: React.ReactNode;
  showStrength?: boolean;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const s = passwordStrength(value);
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

/** Links only when the operator has published documents; never a dead link. */
export function TermsText() {
  const terms = process.env.NEXT_PUBLIC_TERMS_URL;
  const privacy = process.env.NEXT_PUBLIC_PRIVACY_URL;
  const link = (href: string | undefined, text: string) =>
    href ? (
      <a href={href} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
        {text}
      </a>
    ) : (
      <span className="font-medium">{text}</span>
    );
  return (
    <>
      I agree to the {link(terms, 'Terms of Service')} and {link(privacy, 'Privacy Policy')}.
    </>
  );
}
