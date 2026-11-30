'use client';

/** Small building blocks shared by the board, the list views, the form and the detail panel. */
import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bold, Building2, Globe, Heading, Italic, Link2, List, Lock, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import type { Idea, IdeaPerson, IdeaVisibility } from '@/lib/api/ideas.api';
import { MarkdownInline, parseMarkdown, titleCase } from '@/lib/ideas/helpers';
import { cn } from '@/lib/utils';

export const fieldClass =
  'h-9 w-full rounded-xl border border-border bg-input px-3 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40 disabled:opacity-50';
export const areaClass =
  'w-full rounded-xl border border-border bg-input p-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40';

export const VISIBILITY = {
  PRIVATE: { label: 'Only me', space: 'Sketchpad', icon: Lock },
  WORKSPACE: { label: 'Entire workspace', space: 'Open Floor', icon: Globe },
  DEPARTMENTS: { label: 'Selected departments', space: 'Team Room', icon: Building2 },
} as const;

export function VisibilityMark({ value, withLabel }: { value: IdeaVisibility; withLabel?: boolean }) {
  const { icon: Icon, space, label } = VISIBILITY[value];
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground" title={`${space}: ${label}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {withLabel ? <span>{space}</span> : <span className="sr-only">{space}</span>}
    </span>
  );
}

const PRIORITY_CLASS: Record<string, string> = {
  URGENT: 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  HIGH: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  MEDIUM: 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400',
  LOW: 'border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-300',
};

export function PriorityMark({ value }: { value: string }) {
  return (
    <span className={cn('rounded-md border px-1.5 py-0.5 text-[11px] font-medium', PRIORITY_CLASS[value])}>
      {titleCase(value)}
    </span>
  );
}

export function Chip({ children, tone, className }: { children: React.ReactNode; tone?: 'good' | 'warn' | 'bad'; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
        tone === 'good' && 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
        tone === 'warn' && 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
        tone === 'bad' && 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400',
        !tone && 'border-border text-muted-foreground',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function People({ idea }: { idea: Pick<Idea, 'author' | 'assignee'> }) {
  const person = (p: IdeaPerson, role: string) => (
    <span key={role} title={`${role}: ${p.displayName || 'Member'}`}>
      <Avatar size="sm" src={p.avatarUrl} name={p.displayName || 'Member'} className="h-6 w-6 text-[10px] ring-2 ring-card" />
    </span>
  );
  return (
    <span className="flex -space-x-1.5">
      {idea.author && person(idea.author, 'Creator')}
      {idea.assignee && idea.assignee.id !== idea.author?.id && person(idea.assignee, 'Assignee')}
    </span>
  );
}

export function reviewTone(status: string) {
  return status === 'APPROVED' ? 'good' : status === 'REJECTED' ? 'bad' : 'warn';
}

export function conversionTone(state: string) {
  return state === 'SUCCEEDED' ? 'good' : state === 'FAILED' || state === 'BLOCKED' ? 'bad' : state === 'CANCELLED' ? undefined : 'warn';
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** A heading that groups the items after it */
  heading?: boolean;
}

/** Keyboard-friendly action menu, rendered at the page end so columns cannot clip it. */
export function ActionMenu({ label, items, children, className }: { label: string; items: MenuItem[]; children: React.ReactNode; className?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const close = () => {
    setAt(null);
    button.current?.focus({ preventScroll: true });
  };
  const open = () => {
    const box = button.current!.getBoundingClientRect();
    const height = Math.min(items.length * 32 + 12, 320);
    setAt({
      top: box.bottom + height > window.innerHeight ? Math.max(8, box.top - height - 4) : box.bottom + 4,
      left: Math.max(8, Math.min(box.right - 208, window.innerWidth - 216)),
    });
  };
  const keys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const entries = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not([disabled])'));
    const index = entries.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      entries[(index + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length]?.focus();
    }
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        onClick={(e) => {
          e.stopPropagation();
          if (at) close();
          else open();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        className={cn('inline-flex h-7 min-w-7 items-center justify-center rounded-lg px-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground', className)}
      >
        {children}
      </button>
      {at &&
        createPortal(
          <div
            className="fixed inset-0 z-[60]"
            onClick={(e) => {
              e.stopPropagation();
              close();
            }}
          >
            <div
              role="menu"
              aria-label={label}
              onKeyDown={keys}
              ref={(node) => {
                if (node && !node.contains(document.activeElement)) node.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
              }}
              style={at}
              className="fixed max-h-80 w-52 overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-xl"
            >
              {items.map((item, i) =>
                item.heading ? (
                  <p key={i} className="px-2 pb-1 pt-2 text-[11px] font-semibold text-muted-foreground">{item.label}</p>
                ) : (
                  <button
                    key={i}
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      close();
                      item.onSelect();
                    }}
                    className={cn(
                      'block w-full truncate rounded-lg px-2 py-1.5 text-left text-xs hover:bg-surface-hover focus:bg-surface-hover focus:outline-hidden disabled:opacity-40',
                      item.danger ? 'text-destructive' : 'text-foreground',
                    )}
                  >
                    {item.label}
                  </button>
                ),
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function Inline({ parts }: { parts: MarkdownInline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.type === 'bold') return <strong key={i}>{p.text}</strong>;
        if (p.type === 'italic') return <em key={i}>{p.text}</em>;
        if (p.type === 'code') return <code key={i} className="rounded bg-muted px-1 text-[0.9em]">{p.text}</code>;
        if (p.type === 'link') {
          return (
            <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">{p.text}</a>
          );
        }
        return <React.Fragment key={i}>{p.text}</React.Fragment>;
      })}
    </>
  );
}

/** Renders a safe subset of Markdown as elements; raw HTML is shown as text. */
export function Markdown({ source }: { source: string }) {
  return (
    <div className="space-y-2 break-words text-sm leading-relaxed text-foreground">
      {parseMarkdown(source).map((block, i) => {
        if ('items' in block) {
          const Tag = block.type;
          return (
            <Tag key={i} className={cn('space-y-1 pl-5', block.type === 'ul' ? 'list-disc' : 'list-decimal')}>
              {block.items.map((item, j) => <li key={j}><Inline parts={item} /></li>)}
            </Tag>
          );
        }
        if (block.type === 'heading') return <h4 key={i} className="font-semibold"><Inline parts={block.content} /></h4>;
        if (block.type === 'quote') {
          return <blockquote key={i} className="border-l-2 border-border pl-3 text-muted-foreground"><Inline parts={block.content} /></blockquote>;
        }
        return <p key={i} className="whitespace-pre-wrap"><Inline parts={block.content} /></p>;
      })}
    </div>
  );
}

/** Markdown editor with formatting buttons and a preview. */
export function RichText({ value, onChange, placeholder, rows = 5, id }: { value: string; onChange: (v: string) => void; placeholder?: string; rows?: number; id?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const wrap = (before: string, after = '', perLine = false) => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: from, selectionEnd: to } = el;
    const selected = value.slice(from, to);
    const text = perLine
      ? (selected || '').split('\n').map((l) => `${before}${l}`).join('\n')
      : `${before}${selected || 'text'}${after}`;
    const lead = perLine && from > 0 && value[from - 1] !== '\n' ? '\n' : '';
    onChange(value.slice(0, from) + lead + text + value.slice(to));
    requestAnimationFrame(() => el.focus());
  };
  const tool = (label: string, Icon: typeof Bold, run: () => void) => (
    <button key={label} type="button" aria-label={label} title={label} onClick={run} disabled={preview}
      className="rounded-md p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-40">
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
  return (
    <div className="rounded-xl border border-border bg-input focus-within:ring-2 focus-within:ring-primary/40">
      <div className="flex items-center gap-0.5 border-b border-border px-1.5 py-1">
        {tool('Bold', Bold, () => wrap('**', '**'))}
        {tool('Italic', Italic, () => wrap('_', '_'))}
        {tool('Heading', Heading, () => wrap('## ', '', true))}
        {tool('List', List, () => wrap('- ', '', true))}
        {tool('Link', Link2, () => wrap('[', '](https://)'))}
        <button type="button" onClick={() => setPreview((p) => !p)} className="ml-auto rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-surface-hover">
          {preview ? 'Write' : 'Preview'}
        </button>
      </div>
      {preview ? (
        <div className="min-h-24 p-3">{value.trim() ? <Markdown source={value} /> : <p className="text-sm text-muted-foreground">Nothing to preview.</p>}</div>
      ) : (
        <textarea ref={ref} id={id} rows={rows} value={value} placeholder={placeholder} maxLength={20000}
          onChange={(e) => onChange(e.target.value)}
          className="w-full resize-y bg-transparent p-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden" />
      )}
    </div>
  );
}

/** Tags with inline creation: Enter or comma adds, Backspace on an empty box removes the last one. */
export function TagInput({ value, onChange, suggestions }: { value: string[]; onChange: (v: string[]) => void; suggestions: string[] }) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const tag = raw.trim().slice(0, 50);
    if (tag && value.length < 20 && !value.some((t) => t.toLowerCase() === tag.toLowerCase())) onChange([...value, tag]);
    setText('');
  };
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-xl border border-border bg-input px-2 py-1 focus-within:ring-2 focus-within:ring-primary/40">
      {value.map((tag) => (
        <Chip key={tag}>
          {tag}
          <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => onChange(value.filter((t) => t !== tag))}>
            <X className="h-3 w-3" />
          </button>
        </Chip>
      ))}
      <input
        value={text}
        list="idea-tag-suggestions"
        aria-label="Add tag"
        placeholder={value.length ? '' : 'Add tags'}
        onChange={(e) => (e.target.value.endsWith(',') ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(text);
          } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => add(text)}
        className="min-w-24 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden"
      />
      <datalist id="idea-tag-suggestions">
        {suggestions.filter((s) => !value.includes(s)).map((s) => <option key={s} value={s} />)}
      </datalist>
    </div>
  );
}

export function errorText(err: any, fallback = 'Something went wrong. Try again.'): string {
  return err?.detail || err?.title || err?.message || fallback;
}
