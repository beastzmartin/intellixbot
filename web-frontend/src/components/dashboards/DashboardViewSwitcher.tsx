'use client';

import React from 'react';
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

const PERSPECTIVE_ICONS: Record<string, React.ComponentType<{ className?: string; strokeWidth?: string | number }>> = {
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

  const eligible = dashboardContext?.eligibleDashboards || [];
  if (eligible.length <= 1) return null;

  const activeKey = dashboardContext?.activeDashboard;

  return (
    <div
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/70 p-1',
        className,
      )}
      role="tablist"
      aria-label={`Dashboard views for ${activeWorkspace?.name || 'workspace'}`}
    >
      {eligible.map((def) => {
        const Icon = PERSPECTIVE_ICONS[def.icon] || CheckSquare;
        const isActive = def.key === activeKey;
        return (
          <button
            key={def.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => void selectDashboardPerspective(def.key as DashboardPerspectiveKey)}
            title={def.description}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer',
              isActive
                ? 'bg-surface text-foreground border border-border shadow-card'
                : 'border border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
            <span>{def.label}</span>
          </button>
        );
      })}
    </div>
  );
}
