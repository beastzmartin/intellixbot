'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface DialogProps {
  isOpen?: boolean;
  open?: boolean;
  onClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
  /** 'side' opens a full-height panel from the right edge. */
  variant?: 'center' | 'side';
  ariaLabel?: string;
}

/** Open dialogs, newest last. Escape and focus belong to the newest one only. */
const stack: string[] = [];
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Rendered at the end of the page, so no parent's spacing, transform, or overflow can move or clip it.
 * Inside an open native modal it renders there, because nothing outside that modal can be seen.
 */
export function Dialog({
  isOpen,
  open,
  onClose,
  onOpenChange,
  title,
  description,
  children,
  className,
  variant = 'center',
  ariaLabel,
}: DialogProps) {
  const visible = open ?? isOpen ?? false;
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<Element | null>(null);
  const close = useRef<() => void>(() => undefined);
  close.current = () => {
    onClose?.();
    onOpenChange?.(false);
  };

  useEffect(() => {
    if (!visible) {
      setTarget(null);
      return;
    }
    const modals = document.querySelectorAll('dialog:modal');
    setTarget(modals[modals.length - 1] || document.body);
  }, [visible]);

  useEffect(() => {
    if (!visible || !target) return;
    const before = document.activeElement as HTMLElement | null;
    stack.push(id);
    const box = panel.current;
    if (box && !box.contains(document.activeElement)) {
      (box.querySelector<HTMLElement>('[autofocus]') || box).focus({ preventScroll: true });
    }
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        close.current();
      } else if (e.key === 'Tab' && box) {
        const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => x.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === box)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stack.splice(stack.indexOf(id), 1);
      document.body.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, [visible, target, id]);

  if (!visible || !target) return null;
  const side = variant === 'side';

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50 flex bg-black/50',
        side ? 'justify-end' : 'items-center justify-center p-4',
      )}
      onMouseDown={(e) => side && e.target === e.currentTarget && close.current()}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel || title}
        tabIndex={-1}
        className={cn(
          'z-10 bg-surface-elevated text-foreground shadow-popover outline-none',
          side
            ? 'flex h-full w-full flex-col border-l border-border'
            : 'max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border',
          className,
        )}
      >
        {(title || description) && (
          <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
            <div className="min-w-0 pr-3">
              {title && <h2 className="text-base font-medium text-foreground tracking-tight">{title}</h2>}
              {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => close.current()}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-surface-hover hover:text-foreground"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>,
    target,
  );
}

export function DialogContent({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('p-5', className)}>{children}</div>;
}

export function DialogHeader({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('flex flex-col space-y-1.5 pb-4 border-b border-border', className)}>{children}</div>;
}

export function DialogTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return <h2 className={cn('text-base font-medium text-foreground tracking-tight', className)}>{children}</h2>;
}

export function DialogFooter({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('flex items-center justify-end gap-2 pt-4 border-t border-border mt-4', className)}>{children}</div>;
}
