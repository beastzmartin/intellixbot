'use client';

import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckSquare,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleStop,
  Clock,
  Coins,
  Copy,
  FileBarChart,
  FolderKanban,
  GitBranch,
  Loader2,
  Lock,
  Plug,
  Send,
  ShieldCheck,
  Sparkles,
  Split,
  Timer,
  Trash2,
  Users,
  Workflow,
  XCircle,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { NODE_H, NODE_W, VARIANT_META, type NodeHealth, type NodeVariant, type RunState, type VariantMeta } from '@/lib/automations/canvas';

const ICONS: Record<string, LucideIcon> = {
  Zap,
  CalendarClock,
  GitBranch,
  Split,
  Timer,
  ShieldCheck,
  CheckSquare,
  FolderKanban,
  Clock,
  Users,
  Send,
  FileBarChart,
  Sparkles,
  Plug,
  Building2,
  Workflow,
  CircleStop,
};
export const variantIcon = (v: NodeVariant): LucideIcon => ICONS[VARIANT_META[v].icon] ?? Workflow;

/** One restrained dot per group; everything else on the node stays neutral. */
export const TONE_DOT: Record<VariantMeta['tone'], string> = {
  neutral: 'bg-foreground/55',
  blue: 'bg-info',
  violet: 'bg-primary',
  amber: 'bg-warning',
  emerald: 'bg-success',
  teal: 'bg-success/70',
  sky: 'bg-info/60',
  rose: 'bg-destructive',
  slate: 'bg-muted-foreground/70',
};

/** Restrained tinted tile per group: the only colour on a node besides state. */
export const TONE_TILE: Record<VariantMeta['tone'], string> = {
  neutral: 'bg-foreground/[0.06] text-foreground/80',
  blue: 'bg-info/10 text-info',
  violet: 'bg-primary/10 text-primary',
  amber: 'bg-warning/10 text-warning',
  emerald: 'bg-success/10 text-success',
  teal: 'bg-success/10 text-success',
  sky: 'bg-info/10 text-info',
  rose: 'bg-destructive/10 text-destructive',
  slate: 'bg-muted-foreground/10 text-muted-foreground',
};

export function VariantChip({ variant, size = 'md' }: { variant: NodeVariant; size?: 'sm' | 'md' }) {
  const Icon = variantIcon(variant);
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-lg', TONE_TILE[VARIANT_META[variant].tone], size === 'sm' ? 'h-7 w-7' : 'h-9 w-9')}>
      <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]'} strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}

const RUN_META: Record<RunState, { icon: LucideIcon; text: string; className: string }> = {
  running: { icon: Loader2, text: 'Running', className: 'text-info' },
  completed: { icon: CircleCheck, text: 'Completed', className: 'text-success' },
  failed: { icon: XCircle, text: 'Failed', className: 'text-destructive' },
  waiting: { icon: CircleDashed, text: 'Waiting', className: 'text-warning' },
  skipped: { icon: CircleSlash, text: 'Skipped', className: 'text-muted-foreground' },
};
export const runStateText = (s: RunState) => RUN_META[s].text;

const HEALTH_TEXT: Record<NodeHealth, string> = {
  invalid: 'has problems to fix',
  incomplete: 'needs required settings',
  warning: 'has notes',
  unavailable: 'is not available',
  valid: 'ready',
};

export interface StudioNodeProps {
  id: string;
  variant: NodeVariant;
  kindLabel: string;
  title: string;
  subtitle: string;
  health: NodeHealth;
  issueCount: number;
  metered: 'paid' | 'metered' | 'blocked' | null;
  runState: RunState | null;
  selected: boolean;
  primary: boolean;
  readOnly: boolean;
  join?: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}

/**
 * A step on the canvas. Detail lives in the inspector; the node shows what it is, whether it is ready, whether it
 * costs money and, during a test or a run, what happened to it.
 */
export function StudioNode(p: StudioNodeProps) {
  const run = p.runState ? RUN_META[p.runState] : null;
  const RunIcon = run?.icon;
  const unavailable = p.health === 'unavailable';
  return (
    <div className="group relative" style={{ width: NODE_W, height: NODE_H }}>
      <button
        type="button"
        id={`adv-node-${p.id}`}
        data-node-id={p.id}
        aria-pressed={p.selected}
        aria-label={`${p.kindLabel}: ${p.title}, ${HEALTH_TEXT[p.health]}${run ? `, ${run.text.toLowerCase()}` : ''}${p.metered ? `, ${p.metered === 'blocked' ? 'paid step, blocked' : p.metered}` : ''}`}
        onPointerDown={p.onPointerDown}
        onKeyDown={p.onKeyDown}
        onContextMenu={p.onContextMenu}
        className={cn(
          'flex h-full w-full items-center gap-3 rounded-2xl border bg-surface px-3 text-left shadow-card outline-none',
          'transition-[border-color,box-shadow,background-color] duration-150 ease-unslop focus-visible:ring-2 focus-visible:ring-ring',
          p.selected ? 'border-primary ring-4 ring-primary/15' : p.health === 'invalid' ? 'border-destructive/70' : p.runState === 'failed' ? 'border-destructive/60' : 'border-border hover:border-border-strong',
          p.runState === 'skipped' && 'opacity-60',
        )}
      >
        <VariantChip variant={p.variant} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
            <span className="truncate">{p.subtitle}</span>
            {p.join && <span className="font-mono">· join all</span>}
          </span>
          <span className={cn('block truncate text-[13px] font-medium leading-5', unavailable ? 'text-muted-foreground line-through decoration-muted-foreground/50' : 'text-foreground')}>{p.title}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          {run && RunIcon ? (
            <RunIcon className={cn('h-4 w-4', run.className, p.runState === 'running' && 'animate-spin')} strokeWidth={1.5} aria-hidden="true" />
          ) : p.health === 'invalid' ? (
            <span className="inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums text-destructive"><AlertCircle className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />{p.issueCount}</span>
          ) : p.health === 'incomplete' ? (
            <CircleDashed className="h-3.5 w-3.5 text-warning" strokeWidth={1.5} aria-hidden="true" />
          ) : p.health === 'warning' ? (
            <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
          ) : unavailable ? (
            <Lock className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
          ) : null}
          {p.metered && (
            <Coins className={cn('h-3.5 w-3.5', p.metered === 'blocked' ? 'text-destructive/80' : 'text-muted-foreground')} strokeWidth={1.5} aria-hidden="true" />
          )}
        </span>
      </button>
      {!p.readOnly && p.primary && (p.onDuplicate || p.onDelete) && (
        <div className="nodrag nopan absolute -top-10 right-0 z-10 flex items-center gap-0.5 rounded-lg border border-border bg-surface-elevated p-0.5 shadow-popover" role="toolbar" aria-label={`Actions for ${p.title}`}>
          {p.onDuplicate && (
            <button type="button" onClick={p.onDuplicate} aria-label="Duplicate step" title="Duplicate (Ctrl+D)" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
          {p.onDelete && (
            <button type="button" onClick={p.onDelete} aria-label="Delete step" title="Delete (Del)" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
