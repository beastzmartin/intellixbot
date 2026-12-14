import React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'outline';
}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  const variants = {
    default: 'bg-surface-hover text-foreground border-border',
    secondary: 'bg-muted text-muted-foreground border-border',
    success: 'bg-success/10 text-success-ink border-success/25',
    warning: 'bg-warning/10 text-warning-ink border-warning/30',
    destructive: 'bg-destructive/10 text-destructive-ink border-destructive/25',
    outline: 'bg-transparent text-muted-foreground border-border',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium leading-4 border transition-colors duration-150',
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
