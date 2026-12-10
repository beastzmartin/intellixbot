'use client';

import React from 'react';
import { Briefcase, CheckSquare, Clock, type LucideIcon } from 'lucide-react';
import { AppModule, useModule } from '@/lib/module/ModuleContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Tooltip } from '@/components/ui/Tooltip';
import { cn } from '@/lib/utils';

interface ModuleSwitcherProps {
  collapsed?: boolean;
  className?: string;
}

export function ModuleSwitcher({ collapsed = false, className }: ModuleSwitcherProps) {
  const { activeModule, switchModule, attendanceAvailable, hrmsAvailable } = useModule();
  const { isSwitching } = useWorkspace();

  const tabs: Array<{ key: AppModule; label: string; aria: string; Icon: LucideIcon }> = [
    { key: 'tasks', label: 'Tasks', aria: 'Tasks module', Icon: CheckSquare },
  ];
  if (attendanceAvailable) {
    tabs.push({ key: 'attendance', label: 'Attendance', aria: 'Attendance module', Icon: Clock });
  }
  if (hrmsAvailable) {
    tabs.push({ key: 'hrms', label: 'HRMS', aria: 'HRMS module', Icon: Briefcase });
  }

  if (tabs.length <= 1) return null;

  if (collapsed) {
    return (
      <div
        className={cn('flex flex-col items-center gap-1', className)}
        role="tablist"
        aria-label="Workspace module"
        aria-orientation="vertical"
      >
        {tabs.map(({ key, label, aria, Icon }) => {
          const active = activeModule === key;
          return (
            <Tooltip key={key} label={label} side="right">
              <button
                type="button"
                role="tab"
                disabled={isSwitching}
                aria-selected={active}
                aria-label={aria}
                onClick={() => switchModule(key)}
                className={cn(
                  'relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors duration-150 ease-unslop cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed',
                  active
                    ? 'bg-sidebar-active border-border text-foreground shadow-card dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'border-transparent text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
                )}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-primary"
                  />
                )}
                <Icon className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </Tooltip>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'grid gap-1 rounded-lg border border-border bg-muted/70 p-1 select-none',
        tabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2',
        className,
      )}
      role="tablist"
      aria-label="Workspace module"
    >
      {tabs.map(({ key, label, Icon }) => {
        const active = activeModule === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            disabled={isSwitching}
            aria-selected={active}
            onClick={() => switchModule(key)}
            className={cn(
              'flex h-7 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed',
              active
                ? 'bg-surface text-foreground border border-border shadow-card'
                : 'border border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
