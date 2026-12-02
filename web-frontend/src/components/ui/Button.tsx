import React, { forwardRef } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
  isLoading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, isLoading, disabled, children, ...props }, ref) => {
    const isSpinning = loading || isLoading;
    const variants = {
      primary:
        'bg-primary text-primary-foreground hover:bg-primary-hover shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] focus-visible:ring-ring',
      secondary:
        'bg-surface-active text-foreground hover:bg-surface-hover border border-border',
      outline:
        'bg-surface border border-border text-foreground hover:bg-surface-hover hover:border-border-strong',
      ghost:
        'bg-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground',
      destructive:
        'bg-destructive text-destructive-foreground hover:opacity-90 focus-visible:ring-destructive',
    };

    const sizes = {
      sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
      md: 'h-9 px-3.5 text-[13px] rounded-lg gap-2',
      lg: 'h-10 px-5 text-sm rounded-lg gap-2',
      icon: 'h-8 w-8 p-0 rounded-lg justify-center',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || isSpinning}
        className={cn(
          'inline-flex items-center justify-center whitespace-nowrap font-medium select-none cursor-pointer',
          'transition-[color,background-color,border-color,transform] duration-150 ease-unslop active:scale-[0.98]',
          'focus-visible:outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50',
          variants[variant],
          sizes[size],
          className,
        )}
        {...props}
      >
        {isSpinning ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" strokeWidth={1.5} /> : null}
        {children}
      </button>
    );
  },
);
Button.displayName = 'Button';
