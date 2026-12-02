'use client';

import React from 'react';
import { CheckSquare, Clock } from 'lucide-react';
import { useModule } from '@/lib/module/ModuleContext';
import { Tooltip } from '@/components/ui/Tooltip';
import { cn } from '@/lib/utils';

interface ModuleSwitcherProps {
  collapsed?: boolean;
  className?: string;
}

export function ModuleSwitcher({ collapsed = false, className }: ModuleSwitcherProps) {
  const { activeModule, switchModule } = useModule();

  if (collapsed) {
    return (
      <div
        className={cn('flex flex-col items-center gap-1', className)}
        role="tablist"
        aria-label="Workspace module"
        aria-orientation="vertical"
      >
        <Tooltip label="Tasks" side="right">
          <button
            type="button"
            role="tab"
            aria-selected={activeModule === 'tasks'}
            aria-label="Tasks module"
            onClick={() => switchModule('tasks')}
            className={cn(
              'relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors duration-150 ease-unslop cursor-pointer',
              activeModule === 'tasks'
                ? 'bg-sidebar-active border-border text-foreground shadow-card dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'border-transparent text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
            )}
          >
            {activeModule === 'tasks' && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-primary"
              />
            )}
            <CheckSquare className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </Tooltip>

        <Tooltip label="Attendance" side="right">
          <button
            type="button"
            role="tab"
            aria-selected={activeModule === 'attendance'}
            aria-label="Attendance module"
            onClick={() => switchModule('attendance')}
            className={cn(
              'relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors duration-150 ease-unslop cursor-pointer',
              activeModule === 'attendance'
                ? 'bg-sidebar-active border-border text-foreground shadow-card dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'border-transparent text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
            )}
          >
            {activeModule === 'attendance' && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-primary"
              />
            )}
            <Clock className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </Tooltip>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/70 p-1 select-none',
        className,
      )}
      role="tablist"
      aria-label="Workspace module"
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeModule === 'tasks'}
        onClick={() => switchModule('tasks')}
        className={cn(
          'flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer',
          activeModule === 'tasks'
            ? 'bg-surface text-foreground border border-border shadow-card'
            : 'border border-transparent text-muted-foreground hover:text-foreground',
        )}
      >
        <CheckSquare className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
        <span>Tasks</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeModule === 'attendance'}
        onClick={() => switchModule('attendance')}
        className={cn(
          'flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer',
          activeModule === 'attendance'
            ? 'bg-surface text-foreground border border-border shadow-card'
            : 'border border-transparent text-muted-foreground hover:text-foreground',
        )}
      >
        <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
        <span>Attendance</span>
      </button>
    </div>
  );
}
