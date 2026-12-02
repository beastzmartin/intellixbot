'use client';

import React from 'react';
import { Check, ExternalLink, Minus } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import type { FieldMember } from '@/lib/api/custom-fields.api';
import { FieldLike, formatFieldDate, formatNumber, isCheckbox, isEmptyValue, isNumeric, isSelect, parseKeys, safeUrl } from '@/lib/tasks/custom-fields';
import { OptionChip } from './FieldInput';

/** A saved answer, the way its type is read. `display` is the server's text for names the page does not have. */
export function FieldValue({
  field, value, members = [], timezone = 'UTC', display, empty = '—', compact = false,
}: {
  field: FieldLike;
  value: string | undefined;
  members?: FieldMember[];
  timezone?: string;
  display?: string;
  empty?: string;
  compact?: boolean;
}) {
  if (isEmptyValue(field.fieldType, value)) return <span className="text-muted-foreground">{empty}</span>;
  const text = String(value);
  const type = field.fieldType;
  if (isSelect(type)) {
    const keys = type === 'MULTI_SELECT' ? parseKeys(text) : [text];
    const shown = compact ? keys.slice(0, 2) : keys;
    return (
      <span className="flex flex-wrap items-center gap-1">
        {shown.map((k) => {
          const o = field.options?.find((x) => x.key === k);
          return <OptionChip key={k} label={o?.label || k} color={o?.color} />;
        })}
        {keys.length > shown.length && <span className="text-[10px] text-muted-foreground">+{keys.length - shown.length}</span>}
      </span>
    );
  }
  if (isCheckbox(type)) {
    const yes = text.toLowerCase() === 'true';
    return (
      <span className="inline-flex items-center gap-1">
        {yes ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Minus className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
        {yes ? 'Yes' : 'No'}
      </span>
    );
  }
  if (type === 'USER') {
    const m = members.find((x) => x.id === text);
    const name = m?.displayName || display || 'Former member';
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Avatar name={name} src={m?.avatarUrl || undefined} size="sm" className="h-5 w-5" />
        <span className="truncate">{name}</span>
      </span>
    );
  }
  if (type === 'URL') {
    const href = safeUrl(text);
    if (!href) return <span className="break-all">{text}</span>;
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        onClick={(e) => e.stopPropagation()}
        className="inline-flex max-w-full items-center gap-1 text-primary hover:underline"
      >
        <span className="truncate">{text.replace(/^https?:\/\//, '')}</span>
        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
      </a>
    );
  }
  if (type === 'EMAIL' || type === 'PHONE')
    return (
      <a
        href={type === 'EMAIL' ? `mailto:${encodeURIComponent(text).replace('%40', '@')}` : `tel:${text.replace(/[^\d+]/g, '')}`}
        onClick={(e) => e.stopPropagation()}
        className="truncate text-primary hover:underline"
      >
        {text}
      </a>
    );
  if (isNumeric(type)) return <span className="tabular-nums">{formatNumber(field, text)}</span>;
  if (type === 'DATE' || type === 'DATETIME') return <span>{formatFieldDate(type, text, timezone)}</span>;
  return <span className={compact ? 'block truncate' : 'whitespace-pre-wrap break-words'}>{['DEPARTMENT', 'PROJECT', 'CLIENT'].includes(type) ? display || text : text}</span>;
}
