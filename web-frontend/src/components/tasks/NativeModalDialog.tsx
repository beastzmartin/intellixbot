'use client';

import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface NativeModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  maxWidthClass?: string;
  preventLightDismiss?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Accessible native HTML `<dialog>` modal using `showModal()`, `closedby`,
 * explicit `aria-labelledby` / `aria-describedby`, and `returnValue` reset.
 */
export function NativeModalDialog({
  open,
  onClose,
  title,
  description,
  maxWidthClass = 'max-w-xl',
  preventLightDismiss = false,
  children,
  footer,
}: NativeModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      dialog.returnValue = '';
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          // Safe guard during SSR / test DOM environments
        }
      }
    } else if (dialog.open) {
      dialog.close('');
    }
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      // Native browser light-dismiss configuration when supported
      {...({ closedby: preventLightDismiss ? 'closerequest' : 'any' } as Record<string, string>)}
      onClose={(e) => {
        e.currentTarget.returnValue = '';
        onClose();
      }}
      onClick={(e) => {
        if (!preventLightDismiss && e.target === e.currentTarget) {
          onClose();
        }
      }}
      className={cn(
        'm-auto w-[calc(100%-2rem)] rounded-2xl border border-border bg-surface p-0 text-foreground shadow-2xl',
        'open:flex open:flex-col max-h-[90vh] overflow-hidden',
        maxWidthClass,
      )}
    >
      <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 shrink-0">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground leading-6">
            {title}
          </h2>
          {description ? (
            <p id={descId} className="mt-1 text-xs text-muted-foreground leading-relaxed">
              {description}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="inline-flex h-8 w-8 min-h-8 min-w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-muted-foreground hover:border-border hover:bg-surface-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>

      {footer ? (
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border bg-muted/30 px-5 py-3.5 shrink-0">
          {footer}
        </div>
      ) : null}
    </dialog>
  );
}
