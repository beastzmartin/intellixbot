'use client';

import React from 'react';
import { CheckSquare, Clock } from 'lucide-react';
import { useModule } from '@/lib/module/ModuleContext';
import { cn } from '@/lib/utils';

interface ModuleSwitcherProps {
  collapsed?: boolean;
  className?: string;
}

export function ModuleSwitcher({ collapsed = false, className }: ModuleSwitcherProps) {
  const { activeModule, switchModule } = useModule();

  if (collapsed) {
    return (
      <div className={cn('flex flex-col items-center gap-1.5 py-1', className)}>
        <button
          type="button"
          onClick={() => switchModule('tasks')}
          className={cn(
            'w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer',
            activeModule === 'tasks'
              ? 'bg-primary text-primary-foreground shadow-xs font-semibold'
              : 'text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
          )}
          title="Tasks Module"
          aria-label="Switch to Tasks Module"
        >
          <CheckSquare className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => switchModule('attendance')}
          className={cn(
            'w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer',
            activeModule === 'attendance'
              ? 'bg-primary text-primary-foreground shadow-xs font-semibold'
              : 'text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
          )}
          title="Attendance Module"
          aria-label="Switch to Attendance Module"
        >
          <Clock className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'p-1 bg-muted/60 dark:bg-muted/40 rounded-xl border border-border/60 grid grid-cols-2 gap-1 select-none',
        className,
      )}
      role="tablist"
      aria-label="Application Module Switcher"
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeModule === 'tasks'}
        onClick={() => switchModule('tasks')}
        className={cn(
          'flex items-center justify-center gap-2 py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer',
          activeModule === 'tasks'
            ? 'bg-background text-foreground shadow-xs font-semibold border border-border/40'
            : 'text-muted-foreground hover:text-foreground hover:bg-sidebar-hover',
        )}
      >
        <CheckSquare
          className={cn('w-3.5 h-3.5 transition-colors', activeModule === 'tasks' ? 'text-primary' : '')}
        />
        <span>Tasks</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeModule === 'attendance'}
        onClick={() => switchModule('attendance')}
        className={cn(
          'flex items-center justify-center gap-2 py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer',
          activeModule === 'attendance'
            ? 'bg-background text-foreground shadow-xs font-semibold border border-border/40'
            : 'text-muted-foreground hover:text-foreground hover:bg-sidebar-hover',
        )}
      >
        <Clock
          className={cn(
            'w-3.5 h-3.5 transition-colors',
            activeModule === 'attendance' ? 'text-primary' : '',
          )}
        />
        <span>Attendance</span>
      </button>
    </div>
  );
}
