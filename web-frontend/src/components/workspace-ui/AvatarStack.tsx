import React from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/utils';

export interface StackPerson {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

/** Overlapping avatars with a "+N" chip. The full list is in the accessible label and tooltip. */
export function AvatarStack({ people, max = 3, className }: { people: StackPerson[]; max?: number; className?: string }) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  const names = people.map((p) => p.name).join(', ');
  return (
    <span className={cn('inline-flex items-center', className)} role="img" aria-label={names} title={names}>
      {shown.map((p, i) => (
        <Avatar key={p.id} src={p.avatarUrl} name={p.name} size="sm" className={cn('h-6 w-6 text-[10px] ring-2 ring-surface', i > 0 && '-ml-1.5')} />
      ))}
      {extra > 0 && (
        <span className="-ml-1.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-border bg-muted px-1 text-[10px] font-medium tabular-nums text-muted-foreground ring-2 ring-surface">
          +{extra}
        </span>
      )}
    </span>
  );
}
