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
      primary: 'bg-primary text-primary-foreground hover:bg-primary-hover shadow-xs focus-visible:ring-ring',
      secondary: 'bg-surface hover:bg-surface-hover text-foreground border border-border shadow-xs',
      outline: 'bg-transparent border border-border text-foreground hover:bg-surface-hover',
      ghost: 'bg-transparent text-foreground hover:bg-surface-hover',
      destructive: 'bg-destructive text-destructive-foreground hover:opacity-90 shadow-xs focus-visible:ring-destructive',
    };

    const sizes = {
      sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
      md: 'h-9 px-4 text-sm rounded-xl gap-2',
      lg: 'h-11 px-6 text-base rounded-xl gap-2.5',
      icon: 'h-9 w-9 p-0 rounded-xl justify-center',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || isSpinning}
        className={cn(
          'inline-flex items-center justify-center whitespace-nowrap font-medium transition-colors select-none focus-visible:outline-hidden focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {isSpinning ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : null}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
