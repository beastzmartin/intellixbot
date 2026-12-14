'use client';

import React, { useRef } from 'react';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import type { DashboardPerspectiveKey } from '@/lib/api/workspaces.api';
import {
  Building2,
  CheckSquare,
  Clock,
  Crown,
  Eye,
  FolderKanban,
  Globe,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';

const PERSPECTIVE_ICONS: Record<
  string,
  React.ComponentType<{ className?: string; strokeWidth?: string | number }>
> = {
  Crown,
  ShieldCheck,
  Building2,
  Users,
  FolderKanban,
  Clock,
  CheckSquare,
  Globe,
  Eye,
  User,
};

export function DashboardViewSwitcher({ className }: { className?: string }) {
  const { dashboardContext, selectDashboardPerspective, activeWorkspace } = useWorkspace();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const eligible = dashboardContext?.eligibleDashboards || [];
  if (eligible.length <= 1) return null;

  const activeKey = dashboardContext?.activeDashboard;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const idx = eligible.findIndex((d) => d.key === activeKey);
    const currentIdx = idx >= 0 ? idx : 0;
    let nextIdx = currentIdx;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % eligible.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + eligible.length) % eligible.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = eligible.length - 1;

    const target = eligible[nextIdx];
    if (!target) return;
    e.preventDefault();
    tabRefs.current[nextIdx]?.focus();
    void selectDashboardPerspective(target.key as DashboardPerspectiveKey);
  };

  return (
    <div
      className={cn(
        'border-b border-border overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
    >
      <div
        role="tablist"
        aria-label={`Dashboard views for ${activeWorkspace?.name || 'workspace'}`}
        onKeyDown={handleKeyDown}
        className="-mb-px flex min-w-max items-center gap-5"
      >
        {eligible.map((def, idx) => {
          const Icon = PERSPECTIVE_ICONS[def.icon] || CheckSquare;
          const isActive = def.key === activeKey;
          return (
            <button
              key={def.key}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              onClick={() => void selectDashboardPerspective(def.key as DashboardPerspectiveKey)}
              title={def.description}
              className={cn(
                'relative inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap text-sm transition-colors cursor-pointer after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:transition-transform after:duration-200 after:ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive
                  ? 'font-semibold text-primary-ink after:scale-x-100'
                  : 'font-medium text-muted-foreground after:scale-x-0 hover:text-foreground',
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
              <span>{def.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
