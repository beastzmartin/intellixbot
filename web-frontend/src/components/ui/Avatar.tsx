import React from 'react';
import { AssetImage } from './AssetImage';
import { cn } from '@/lib/utils';

export interface AvatarProps extends React.HTMLAttributes<HTMLDivElement> {
  src?: string | null;
  name?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function Avatar({ src, name = 'User', size = 'md', className, ...props }: AvatarProps) {
  const sizes = {
    sm: 'w-7 h-7 text-[11px]',
    md: 'w-9 h-9 text-xs',
    lg: 'w-12 h-12 text-sm',
  };

  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase() || 'U';

  return (
    <div
      className={cn(
        'relative rounded-full overflow-hidden bg-surface-active text-foreground flex items-center justify-center font-medium select-none shrink-0 border border-border',
        sizes[size],
        className,
      )}
      {...props}
    >
      {src ? (
        <AssetImage src={src} alt={name} className="w-full h-full object-cover" fallback={<span>{initials}</span>} />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}
