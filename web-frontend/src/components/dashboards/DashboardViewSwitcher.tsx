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

const PERSPECTIVE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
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
        'flex flex-wrap items-center gap-1.5 rounded-2xl border border-border bg-card/70 p-1.5',
        className,
      )}
      role="tablist"
      aria-label={`Dashboard perspectives for ${activeWorkspace?.name || 'workspace'}`}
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
              'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer',
              isActive
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{def.label}</span>
          </button>
        );
      })}
    </div>
  );
}
