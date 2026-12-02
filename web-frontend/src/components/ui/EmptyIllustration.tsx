'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export type EmptyIllustrationVariant =
  | 'today'
  | 'upcoming'
  | 'projects'
  | 'calendar'
  | 'ideas'
  | 'checklists'
  | 'approvals'
  | 'templates'
  | 'people'
  | 'reports'
  | 'automations'
  | 'archive'
  | 'trash';

/**
 * Architectural hairline SVG illustrations aligned to Graphite light/dark surface tokens.
 * Each graphic uses neutral structural ink with a single primary focal mark.
 */
export function EmptyIllustration({
  variant,
  className,
}: {
  variant: EmptyIllustrationVariant;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 96 68"
      width="96"
      height="68"
      fill="none"
      aria-hidden="true"
      className={cn('mx-auto block shrink-0 text-muted-foreground', className)}
    >
      {/* Subtle drafted baseline */}
      <line x1="12" y1="60" x2="84" y2="60" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.25" strokeLinecap="round" />

      {variant === 'today' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="20" y="14" width="56" height="40" rx="6" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <path d="M32 30a16 16 0 0 1 32 0" stroke="var(--primary)" />
          <line x1="26" y1="30" x2="70" y2="30" stroke="currentColor" strokeOpacity="0.3" />
          <line x1="48" y1="10" x2="48" y2="12" stroke="var(--primary)" />
          <rect x="28" y="37" width="12" height="3" rx="1.5" fill="var(--primary)" fillOpacity="0.25" />
          <line x1="44" y1="38.5" x2="66" y2="38.5" stroke="currentColor" strokeOpacity="0.35" />
          <line x1="28" y1="45.5" x2="58" y2="45.5" stroke="currentColor" strokeOpacity="0.25" />
        </g>
      )}

      {variant === 'upcoming' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="16" y="14" width="44" height="11" rx="3.5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <circle cx="23" cy="19.5" r="2" fill="var(--primary)" />
          <line x1="29" y1="19.5" x2="52" y2="19.5" stroke="currentColor" strokeOpacity="0.4" />
          <rect x="26" y="30" width="46" height="11" rx="3.5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <circle cx="33" cy="35.5" r="2" stroke="currentColor" strokeOpacity="0.45" />
          <line x1="39" y1="35.5" x2="64" y2="35.5" stroke="currentColor" strokeOpacity="0.35" />
          <rect x="36" y="46" width="44" height="10" rx="3.5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.28" />
          <line x1="44" y1="51" x2="70" y2="51" stroke="currentColor" strokeOpacity="0.28" />
        </g>
      )}

      {variant === 'projects' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="18" y="18" width="44" height="32" rx="5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.28" />
          <rect x="26" y="12" width="52" height="38" rx="5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.42" />
          <path d="M26 22h52" stroke="currentColor" strokeOpacity="0.25" />
          <rect x="32" y="15.5" width="14" height="3" rx="1.5" fill="var(--primary)" />
          <rect x="32" y="28" width="22" height="5" rx="2" fill="var(--primary)" fillOpacity="0.16" stroke="var(--primary)" strokeWidth="1" />
          <line x1="32" y1="39" x2="68" y2="39" stroke="currentColor" strokeOpacity="0.3" />
          <line x1="32" y1="44" x2="56" y2="44" stroke="currentColor" strokeOpacity="0.22" />
        </g>
      )}

      {variant === 'calendar' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="20" y="13" width="56" height="42" rx="6" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.4" />
          <line x1="20" y1="24" x2="76" y2="24" stroke="currentColor" strokeOpacity="0.28" />
          <line x1="35" y1="10" x2="35" y2="16" stroke="currentColor" strokeOpacity="0.45" />
          <line x1="61" y1="10" x2="61" y2="16" stroke="currentColor" strokeOpacity="0.45" />
          <line x1="39" y1="24" x2="39" y2="55" stroke="currentColor" strokeOpacity="0.18" />
          <line x1="57" y1="24" x2="57" y2="55" stroke="currentColor" strokeOpacity="0.18" />
          <line x1="20" y1="39" x2="76" y2="39" stroke="currentColor" strokeOpacity="0.18" />
          <rect x="42" y="27.5" width="12" height="8" rx="2" fill="var(--primary)" fillOpacity="0.18" stroke="var(--primary)" strokeWidth="1.2" />
        </g>
      )}

      {variant === 'ideas' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="18" y="14" width="60" height="40" rx="6" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <path d="M33 37c4-8 14-8 18 0s14 8 18-4" stroke="var(--primary)" />
          <circle cx="33" cy="37" r="3" fill="var(--surface)" stroke="var(--primary)" />
          <circle cx="51" cy="37" r="3" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.55" />
          <circle cx="69" cy="33" r="3" fill="var(--primary)" />
          <line x1="26" y1="22" x2="44" y2="22" stroke="currentColor" strokeOpacity="0.3" />
        </g>
      )}

      {variant === 'checklists' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="24" y="11" width="48" height="44" rx="6" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.4" />
          <path d="M33 24l2.5 2.5L40 21.5" stroke="var(--primary)" />
          <line x1="45" y1="24" x2="64" y2="24" stroke="currentColor" strokeOpacity="0.4" />
          <rect x="33" y="32" width="6" height="6" rx="1.5" stroke="currentColor" strokeOpacity="0.35" />
          <line x1="45" y1="35" x2="61" y2="35" stroke="currentColor" strokeOpacity="0.3" />
          <rect x="33" y="42" width="6" height="6" rx="1.5" stroke="currentColor" strokeOpacity="0.25" />
          <line x1="45" y1="45" x2="57" y2="45" stroke="currentColor" strokeOpacity="0.25" />
        </g>
      )}

      {variant === 'approvals' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="16" y="18" width="24" height="28" rx="4.5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <rect x="56" y="18" width="24" height="28" rx="4.5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <path d="M40 32h16" stroke="currentColor" strokeOpacity="0.4" />
          <circle cx="48" cy="32" r="5" fill="var(--surface)" stroke="var(--primary)" />
          <path d="M46 32l1.4 1.4 2.8-2.8" stroke="var(--primary)" />
          <line x1="22" y1="27" x2="34" y2="27" stroke="currentColor" strokeOpacity="0.3" />
          <line x1="62" y1="27" x2="74" y2="27" stroke="currentColor" strokeOpacity="0.3" />
        </g>
      )}

      {variant === 'templates' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="20" y="13" width="24" height="18" rx="4" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <rect x="52" y="13" width="24" height="18" rx="4" fill="var(--surface)" stroke="var(--primary)" strokeOpacity="0.7" />
          <rect x="20" y="36" width="24" height="18" rx="4" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.3" />
          <rect x="52" y="36" width="24" height="18" rx="4" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.35" />
          <line x1="57" y1="20" x2="71" y2="20" stroke="var(--primary)" />
          <line x1="25" y1="20" x2="37" y2="20" stroke="currentColor" strokeOpacity="0.35" />
        </g>
      )}

      {variant === 'people' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="18" y="17" width="38" height="35" rx="5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.3" />
          <rect x="40" y="13" width="38" height="39" rx="5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.42" />
          <circle cx="59" cy="26" r="5" stroke="var(--primary)" />
          <path d="M49 42c1.8-4 5.2-6 10-6s8.2 2 10 6" stroke="currentColor" strokeOpacity="0.45" />
          <circle cx="31" cy="28" r="3.5" stroke="currentColor" strokeOpacity="0.35" />
        </g>
      )}

      {variant === 'reports' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="18" y="13" width="60" height="41" rx="6" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.38" />
          <line x1="26" y1="45" x2="70" y2="45" stroke="currentColor" strokeOpacity="0.28" />
          <rect x="30" y="34" width="6" height="11" rx="1.5" fill="currentColor" fillOpacity="0.16" />
          <rect x="40" y="27" width="6" height="18" rx="1.5" fill="currentColor" fillOpacity="0.24" />
          <rect x="50" y="21" width="6" height="24" rx="1.5" fill="var(--primary)" />
          <rect x="60" y="30" width="6" height="15" rx="1.5" fill="currentColor" fillOpacity="0.18" />
        </g>
      )}

      {variant === 'automations' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="16" y="25" width="16" height="16" rx="4" fill="var(--surface)" stroke="var(--primary)" />
          <rect x="40" y="16" width="16" height="14" rx="4" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.4" />
          <rect x="40" y="36" width="16" height="14" rx="4" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.3" />
          <rect x="64" y="25" width="16" height="16" rx="4" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.45" />
          <path d="M32 33h4l4-10M36 33l4 10M56 23l8 8M56 43l8-8" stroke="currentColor" strokeOpacity="0.35" />
          <circle cx="24" cy="33" r="2" fill="var(--primary)" />
        </g>
      )}

      {variant === 'archive' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <rect x="20" y="21" width="56" height="33" rx="5" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.4" />
          <rect x="16" y="14" width="64" height="9" rx="3" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.45" />
          <line x1="40" y1="32" x2="56" y2="32" stroke="var(--primary)" strokeWidth="2" />
        </g>
      )}

      {variant === 'trash' && (
        <g strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <path d="M30 22h36l-3 32a4 4 0 0 1-4 3.5H37a4 4 0 0 1-4-3.5L30 22Z" fill="var(--surface)" stroke="currentColor" strokeOpacity="0.4" />
          <path d="M25 22h46" stroke="currentColor" strokeOpacity="0.45" />
          <path d="M39 22v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5" stroke="var(--primary)" />
          <line x1="42" y1="31" x2="43" y2="47" stroke="currentColor" strokeOpacity="0.25" />
          <line x1="54" y1="31" x2="53" y2="47" stroke="currentColor" strokeOpacity="0.25" />
        </g>
      )}
    </svg>
  );
}

/** Shared empty-state surface aligned to the Graphite workspace system. */
export function EmptyStatePanel({
  variant,
  title,
  description,
  action,
  className,
}: {
  variant: EmptyIllustrationVariant;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-border bg-surface px-6 py-12 text-center',
        className,
      )}
    >
      <EmptyIllustration variant={variant} />
      <h3 className="mt-4 text-sm font-medium text-foreground">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
        {description}
      </p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}
