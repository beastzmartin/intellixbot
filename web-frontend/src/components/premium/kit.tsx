'use client';

import React, { useId } from 'react';
import Link from 'next/link';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Shared surface system for the Integrations and Administration pages: ambient canvas, page hero, tinted stat
 * cards, squircle icon badges, segmented tabs, status pills and empty states. Every colour comes from theme
 * tokens (with opacity), so the same markup reads correctly in light and dark.
 */

export type PremiumTone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export const TONE: Record<PremiumTone, { wash: string; border: string; badge: string; text: string; dot: string; stroke: string; bar: string }> = {
  primary: {
    wash: 'bg-primary/[0.035]',
    border: 'border-primary/20',
    badge: 'bg-primary/10 text-primary-ink ring-primary/15',
    text: 'text-primary-ink',
    dot: 'bg-primary',
    stroke: 'var(--primary)',
    bar: 'bg-gradient-to-r from-indigo-500 to-violet-500',
  },
  success: {
    wash: 'bg-success/[0.035]',
    border: 'border-success/20',
    badge: 'bg-success/10 text-success-ink ring-success/15',
    text: 'text-success-ink',
    dot: 'bg-success',
    stroke: 'var(--success)',
    bar: 'bg-gradient-to-r from-emerald-500 to-teal-500',
  },
  warning: {
    wash: 'bg-warning/[0.04]',
    border: 'border-warning/25',
    badge: 'bg-warning/10 text-warning-ink ring-warning/20',
    text: 'text-warning-ink',
    dot: 'bg-warning',
    stroke: 'var(--warning)',
    bar: 'bg-gradient-to-r from-amber-400 to-orange-500',
  },
  danger: {
    wash: 'bg-destructive/[0.035]',
    border: 'border-destructive/20',
    badge: 'bg-destructive/10 text-destructive-ink ring-destructive/15',
    text: 'text-destructive-ink',
    dot: 'bg-destructive',
    stroke: 'var(--destructive)',
    bar: 'bg-gradient-to-r from-rose-500 to-red-500',
  },
  info: {
    wash: 'bg-info/[0.035]',
    border: 'border-info/20',
    badge: 'bg-info/10 text-info-ink ring-info/15',
    text: 'text-info-ink',
    dot: 'bg-info',
    stroke: 'var(--info)',
    bar: 'bg-gradient-to-r from-sky-500 to-cyan-500',
  },
  neutral: {
    wash: 'bg-surface',
    border: 'border-border',
    badge: 'bg-muted text-muted-foreground ring-border',
    text: 'text-muted-foreground',
    dot: 'bg-muted-foreground/50',
    stroke: 'var(--muted-foreground)',
    bar: 'bg-muted-foreground/50',
  },
};

/** Main container surface: hairline border, layered ambient shadow, slight translucency over the canvas. */
export const premiumCard =
  'rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)] backdrop-blur-sm dark:shadow-[0_4px_24px_-4px_rgba(0,0,0,0.3)]';

/** Hover lift for cards that open something. */
export const premiumLift =
  'transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-border-strong hover:shadow-[0_12px_32px_-8px_rgba(15,23,42,0.10),0_2px_4px_rgba(15,23,42,0.04)] motion-reduce:transition-none motion-reduce:hover:translate-y-0';

/** Signature Indigo→Violet primary call to action; add to a primary Button's className. */
export const gradientCta = 'border-0 bg-brand-gradient text-white shadow-sm shadow-indigo-500/25 hover:brightness-105';

/** Recessed rounded-xl input look with an indigo focus ring. */
export const premiumControl =
  'w-full rounded-xl border border-input-border bg-input px-3 text-sm text-foreground shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)] placeholder:text-muted-foreground transition-[border-color,box-shadow] duration-150 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10 disabled:opacity-60';

// ------------------------------------------------------------------ Canvas

/** Page wrapper with a faint dot grid and corner mesh glow behind the content. */
export function PremiumPage({ children, className, width = 'max-w-6xl', flush }: { children: React.ReactNode; className?: string; width?: string; /** No own padding: for pages whose shell already pads them. */ flush?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <div className="relative isolate min-h-full">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] select-none overflow-hidden [mask-image:radial-gradient(ellipse_75%_100%_at_50%_0%,#000_35%,transparent_100%)]">
        <div className="absolute -left-24 -top-32 h-[340px] w-[520px] rounded-full bg-indigo-500/[0.07] blur-3xl" />
        <div className="absolute -right-24 -top-24 h-[300px] w-[460px] rounded-full bg-violet-500/[0.06] blur-3xl" />
        <div className="absolute right-1/3 -top-40 h-[260px] w-[360px] rounded-full bg-cyan-400/[0.05] blur-3xl" />
        <svg className="absolute inset-0 h-full w-full text-foreground/[0.07] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,#000_30%,transparent_80%)]">
          <defs>
            <pattern id={`dots-${id}`} width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" fill="currentColor" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#dots-${id})`} />
        </svg>
      </div>
      <div className={cn('mx-auto w-full space-y-6', !flush && 'px-4 py-6 sm:px-6 lg:py-8', width, className)}>{children}</div>
    </div>
  );
}

// ------------------------------------------------------------------ Icons

export function IconBadge({ icon: Icon, tone = 'primary', size = 'md', className }: { icon: LucideIcon; tone?: PremiumTone; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const box = size === 'sm' ? 'h-7 w-7 rounded-lg' : size === 'lg' ? 'h-11 w-11 rounded-2xl' : 'h-9 w-9 rounded-xl';
  const glyph = size === 'sm' ? 'h-3.5 w-3.5' : size === 'lg' ? 'h-5 w-5' : 'h-[18px] w-[18px]';
  return (
    <span aria-hidden className={cn('inline-flex shrink-0 items-center justify-center ring-1 ring-inset', box, TONE[tone].badge, className)}>
      <Icon className={glyph} strokeWidth={1.75} />
    </span>
  );
}

// ------------------------------------------------------------------ Header

export interface Crumb {
  label: string;
  href?: string;
}

export function PageHero({
  icon,
  tone = 'primary',
  crumbs,
  title,
  description,
  actions,
  meta,
}: {
  icon?: LucideIcon;
  tone?: PremiumTone;
  crumbs?: Crumb[];
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
}) {
  return (
    <header className="space-y-3">
      {crumbs && crumbs.length > 0 && (
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {crumbs.map((c, i) => (
              <li key={`${c.label}-${i}`} className="inline-flex items-center gap-1">
                {i > 0 && <ChevronRight className="h-3 w-3 opacity-60" strokeWidth={1.75} aria-hidden />}
                {c.href && i < crumbs.length - 1 ? (
                  <Link href={c.href} className="rounded transition-colors hover:text-foreground">
                    {c.label}
                  </Link>
                ) : (
                  <span aria-current={i === crumbs.length - 1 ? 'page' : undefined} className={cn(i === crumbs.length - 1 && 'font-medium text-foreground')}>
                    {c.label}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3.5">
          {icon && <IconBadge icon={icon} tone={tone} size="lg" className="mt-0.5 shadow-sm" />}
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
            {description && <p className="mt-1 max-w-2xl text-[13px] leading-5 text-muted-foreground">{description}</p>}
            {meta && <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>}
          </div>
        </div>
        {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
      </div>
    </header>
  );
}

// ------------------------------------------------------------------ Status

export function StatusPill({ tone = 'neutral', children, live, className }: { tone?: PremiumTone; children: React.ReactNode; live?: boolean; className?: string }) {
  const t = TONE[tone];
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', t.badge, className)}>
      <span className="relative inline-flex h-1.5 w-1.5" aria-hidden>
        {live && <span className={cn('absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 motion-reduce:hidden', t.dot)} />}
        <span className={cn('relative inline-flex h-1.5 w-1.5 rounded-full', t.dot, live && 'shadow-[0_0_0_3px_rgba(16,185,129,0.15)]')} />
      </span>
      {children}
    </span>
  );
}

// ------------------------------------------------------------------ Stats

/** Smooth area sparkline. Draw only real series; returns nothing for fewer than two points. */
export function Sparkline({ values, tone = 'primary', width = 96, height = 32, className }: { values: number[]; tone?: PremiumTone; width?: number; height?: number; className?: string }) {
  const gid = useId().replace(/:/g, '');
  if (!values || values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * width, height - 3 - ((v - min) / span) * (height - 6)] as const);
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    d += ` C ${cx} ${y0}, ${cx} ${y1}, ${x1} ${y1}`;
  }
  const stroke = TONE[tone].stroke;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn('overflow-visible', className)} aria-hidden>
      <defs>
        <linearGradient id={`sg-${gid}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L ${width} ${height} L 0 ${height} Z`} fill={`url(#sg-${gid})`} />
      <path d={d} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Rounded-cap progress ring; `value` is 0–1. */
export function Ring({ value, tone = 'primary', size = 44, stroke = 5, children }: { value: number; tone?: PremiumTone; size?: number; stroke?: number; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={stroke} opacity={0.7} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={TONE[tone].stroke} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v)} className="transition-[stroke-dashoffset] duration-500 ease-out" />
      </svg>
      {children && <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold tabular-nums text-foreground">{children}</span>}
    </span>
  );
}

/** Slim rounded track with a gradient fill; `value` is 0–1. */
export function ProgressTrack({ value, tone = 'primary', label, className }: { value: number; tone?: PremiumTone; label?: string; className?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100);
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cn('h-full rounded-full transition-[width] duration-500 ease-out', TONE[tone].bar)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Corner line-art watermark for stat and feature cards. */
function Watermark({ icon: Icon, tone }: { icon: LucideIcon; tone: PremiumTone }) {
  return (
    <span aria-hidden className={cn('pointer-events-none absolute -bottom-4 -right-3 select-none opacity-[0.08]', TONE[tone].text)}>
      <Icon className="h-24 w-24" strokeWidth={1.25} />
    </span>
  );
}

export function StatCard({
  label,
  value,
  tone = 'neutral',
  icon,
  badge,
  hint,
  spark,
  onClick,
  active,
  loading,
}: {
  label: string;
  value: React.ReactNode;
  tone?: PremiumTone;
  icon?: LucideIcon;
  badge?: React.ReactNode;
  hint?: React.ReactNode;
  spark?: number[];
  onClick?: () => void;
  active?: boolean;
  loading?: boolean;
}) {
  const t = TONE[tone];
  const hasSpark = Boolean(spark && spark.length > 1);
  const body = (
    <>
      {icon && !hasSpark && <Watermark icon={icon} tone={tone} />}
      <div className="relative flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          {icon && <IconBadge icon={icon} tone={tone} size="sm" />}
          <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
        </span>
        {badge}
      </div>
      <div className="relative mt-3 text-2xl font-bold tabular-nums tracking-tight text-foreground sm:text-3xl">
        {loading ? <span className="inline-block h-8 w-16 animate-pulse rounded-lg bg-muted align-middle" /> : value}
      </div>
      <div className="relative mt-2 flex min-h-[20px] items-end justify-between gap-3">
        {hint ? <span className="min-w-0 truncate text-xs text-muted-foreground">{hint}</span> : <span />}
        {hasSpark && <Sparkline values={spark!} tone={tone === 'neutral' ? 'primary' : tone} width={84} height={28} />}
      </div>
    </>
  );
  const cls = cn('relative overflow-hidden rounded-2xl border p-4 text-left sm:p-5', tone === 'neutral' ? 'border-border/80 bg-surface' : cn(t.wash, t.border), 'shadow-[0_1px_2px_rgba(15,23,42,0.03)]');
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={cn(cls, premiumLift, 'w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', active && 'ring-2 ring-primary/40')}>
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}

// ------------------------------------------------------------------ Tabs

export interface SegmentItem<T extends string> {
  id: T;
  label: React.ReactNode;
  count?: number;
  icon?: LucideIcon;
  disabled?: boolean;
  title?: string;
}

/**
 * Recessed pill switcher. `mode="tabs"` exposes tab semantics (role=tab/aria-selected); `mode="nav"` uses
 * aria-current for routed sections. Scrolls sideways instead of wrapping.
 */
export function SegmentedTabs<T extends string>({ items, value, onChange, label, mode = 'tabs', className }: { items: Array<SegmentItem<T>>; value: T; onChange: (v: T) => void; label: string; mode?: 'tabs' | 'nav'; className?: string }) {
  return (
    <div className={cn('-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0', className)}>
      <div role={mode === 'tabs' ? 'tablist' : undefined} aria-label={label} className="inline-flex min-w-max items-center gap-1 rounded-xl border border-border/60 bg-muted/70 p-1">
        {items.map((it) => {
          const on = it.id === value;
          const Icon = it.icon;
          return (
            <button
              key={it.id}
              type="button"
              role={mode === 'tabs' ? 'tab' : undefined}
              aria-selected={mode === 'tabs' ? on : undefined}
              aria-current={mode === 'nav' && on ? 'page' : undefined}
              disabled={it.disabled}
              title={it.title}
              onClick={() => onChange(it.id)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                on ? 'bg-surface text-foreground shadow-[0_1px_3px_rgba(15,23,42,0.08)] ring-1 ring-border/70' : 'text-muted-foreground hover:text-foreground',
                it.disabled && 'cursor-not-allowed opacity-40 hover:text-muted-foreground',
              )}
            >
              {Icon && <Icon className={cn('h-3.5 w-3.5', on && 'text-primary-ink')} strokeWidth={1.75} aria-hidden />}
              {it.label}
              {typeof it.count === 'number' && (
                <span className={cn('rounded-full px-1.5 text-[11px] tabular-nums', on ? 'bg-primary/10 text-primary-ink' : 'bg-surface/80 text-muted-foreground')}>{it.count}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Empty

export function EmptyState({ icon, tone = 'primary', title, description, action, className }: { icon: LucideIcon; tone?: PremiumTone; title: string; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn(premiumCard, 'flex flex-col items-center px-6 py-12 text-center', className)}>
      <IconBadge icon={icon} tone={tone} size="lg" />
      <p className="mt-4 text-sm font-semibold text-foreground">{title}</p>
      {description && <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** Card section header: icon badge, title, hint and an optional right-hand action. */
export function CardHeading({ icon, tone = 'primary', title, hint, actions, className }: { icon?: LucideIcon; tone?: PremiumTone; title: React.ReactNode; hint?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {icon && <IconBadge icon={icon} tone={tone} />}
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
