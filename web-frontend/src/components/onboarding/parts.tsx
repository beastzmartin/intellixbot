'use client';

import React from 'react';
import { ChevronDown } from 'lucide-react';
import { Field } from '@/components/auth/fields';
import { ActiveOnboarding, OnboardingState, OnboardingStep } from '@/lib/api/onboarding.api';
import { timezones } from '@/lib/onboarding/helpers';
import { cn } from '@/lib/utils';

export const FORM_ID = 'onboarding-step';

export interface StepProps {
  state: ActiveOnboarding;
  busy: boolean;
  /** Runs a change on the server and shows its result. Resolves to false when it failed. */
  run: (fn: () => Promise<OnboardingState>) => Promise<boolean>;
  saveDraft: (step: OnboardingStep, draft: object) => void;
  /** Replaces the state without moving on (for example after an upload). */
  patch: (fn: (s: ActiveOnboarding) => ActiveOnboarding) => void;
  setError: (text: string | null) => void;
  /** Label of the main button, while the step needs a different one. */
  setPrimary: (label: string | null) => void;
  /** Shows progress for work a step does itself. */
  setWorking: (on: boolean) => void;
}

export function Heading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="mb-7">
      <h1 tabIndex={-1} style={{ outline: 'none' }} className="text-2xl font-semibold tracking-tight sm:text-[28px] sm:leading-tight">
        {title}
      </h1>
      {children && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{children}</p>}
    </header>
  );
}

export function BareSelect({
  label,
  className,
  ...props
}: { label?: string } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={cn('relative w-full min-w-0', className)}>
      <select
        aria-label={label}
        {...props}
        className="h-11 w-full appearance-none truncate rounded-xl border border-border bg-input pl-3.5 pr-9 text-base text-foreground transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 sm:text-sm"
      />
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        strokeWidth={1.5}
        aria-hidden
      />
    </div>
  );
}

export function Select({
  label,
  value,
  onChange,
  children,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      {({ id, describedBy }) => (
        <BareSelect id={id} aria-describedby={describedBy} value={value} onChange={(e) => onChange(e.target.value)}>
          {children}
        </BareSelect>
      )}
    </Field>
  );
}

export function TimezoneSelect({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <Select label="Timezone" value={value} onChange={onChange} hint={hint}>
      {timezones(value).map((z) => (
        <option key={z} value={z}>
          {z.replace(/_/g, ' ')}
        </option>
      ))}
    </Select>
  );
}

/** One of a few options, chosen with a tap. */
export function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T | '';
  onChange: (v: T | '') => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? '' : o.value)}
            className={cn(
              'h-10 rounded-lg border px-3.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              on
                ? 'border-primary bg-primary/10 font-medium text-primary-ink'
                : 'border-border bg-surface text-foreground hover:border-border-strong hover:bg-surface-hover',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
