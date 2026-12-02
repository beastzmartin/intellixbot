'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

export interface TooltipProps {
  label: string;
  meta?: string | number;
  side?: 'right' | 'bottom' | 'top';
  disabled?: boolean;
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
}

/**
 * Portal-rendered tooltip for collapsed sidebar items and compact icon triggers.
 * Positioned via viewport coordinates so scroll containers never clip it,
 * and dismissible with Escape / pointer leave / blur (WCAG 1.4.13).
 */
export function Tooltip({
  label,
  meta,
  side = 'right',
  disabled = false,
  children,
}: TooltipProps) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLElement | null>(null);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const gap = 8;

    if (side === 'right') {
      setCoords({
        top: Math.max(8, Math.min(window.innerHeight - 40, rect.top + rect.height / 2)),
        left: rect.right + gap,
      });
    } else if (side === 'top') {
      setCoords({
        top: Math.max(8, rect.top - gap),
        left: Math.max(8, Math.min(window.innerWidth - 16, rect.left + rect.width / 2)),
      });
    } else {
      setCoords({
        top: Math.min(window.innerHeight - 40, rect.bottom + gap),
        left: Math.max(8, Math.min(window.innerWidth - 16, rect.left + rect.width / 2)),
      });
    }
  }, [side]);

  const show = useCallback(
    (delay = 100) => {
      if (disabled) return;
      clearTimers();
      openTimerRef.current = setTimeout(() => {
        updatePosition();
        setOpen(true);
      }, delay);
    },
    [disabled, clearTimers, updatePosition],
  );

  const hide = useCallback(
    (delay = 60) => {
      clearTimers();
      closeTimerRef.current = setTimeout(() => {
        setOpen(false);
      }, delay);
    },
    [clearTimers],
  );

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearTimers();
        setOpen(false);
      }
    };
    const onScrollOrResize = () => updatePosition();
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, clearTimers, updatePosition]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  if (disabled) return children;

  const childProps = children.props;
  const cloned = React.cloneElement(children, {
    ref: (node: HTMLElement | null) => {
      triggerRef.current = node;
      const existingRef = (children as unknown as { ref?: React.Ref<HTMLElement> }).ref;
      if (typeof existingRef === 'function') existingRef(node);
      else if (existingRef && typeof existingRef === 'object') {
        (existingRef as React.MutableRefObject<HTMLElement | null>).current = node;
      }
    },
    'aria-describedby': open
      ? [childProps['aria-describedby'], tooltipId].filter(Boolean).join(' ')
      : childProps['aria-describedby'],
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(e);
      show(100);
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(e);
      hide(60);
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(e);
      show(0);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(e);
      hide(0);
    },
  } as React.HTMLAttributes<HTMLElement>);

  return (
    <>
      {cloned}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            onMouseEnter={() => clearTimers()}
            onMouseLeave={() => hide(60)}
            style={{
              top: coords.top,
              left: coords.left,
              transform:
                side === 'right'
                  ? 'translateY(-50%)'
                  : side === 'top'
                    ? 'translate(-50%, -100%)'
                    : 'translateX(-50%)',
            }}
            className={cn(
              'fixed z-[70] inline-flex items-center gap-2 rounded-md border border-border-strong',
              'bg-foreground px-2.5 py-1 text-xs font-medium text-background shadow-popover',
              'whitespace-nowrap select-none',
            )}
          >
            <span>{label}</span>
            {meta !== undefined && meta !== null && String(meta) !== '' && (
              <span className="font-mono text-[11px] tabular-nums opacity-75">{meta}</span>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
