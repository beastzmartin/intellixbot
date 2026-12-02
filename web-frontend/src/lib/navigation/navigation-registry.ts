import {
  Activity,
  Archive,
  BarChart2,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarOff,
  CalendarRange,
  CheckCircle2,
  CheckSquare,
  Clock,
  Crown,
  Eye,
  FileCheck2,
  FileEdit,
  Fingerprint,
  FolderKanban,
  Globe,
  Inbox,
  Layers,
  LayoutDashboard,
  LayoutTemplate,
  Lightbulb,
  Link2,
  Plug,
  ScrollText,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  User,
  Users,
  Zap,
} from 'lucide-react';
import type React from 'react';
import type { NavigationGroupOutput } from '@/lib/api/workspaces.api';
import {
  isWorkspaceModuleVisible,
  type WorkspaceModuleKey,
} from '@/lib/workspace/module-visibility';
import {
  FALLBACK_NAVIGATION_REGISTRY,
  filterFallbackNavigationGroups,
  type NavigationFallbackParams,
} from './navigation-fallback';

export const NAVIGATION_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Activity,
  Archive,
  BarChart2,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarOff,
  CalendarRange,
  CheckCircle2,
  CheckSquare,
  Clock,
  Crown,
  Eye,
  FileCheck2,
  FileEdit,
  Fingerprint,
  FolderKanban,
  Globe,
  Inbox,
  Layers,
  LayoutDashboard,
  LayoutTemplate,
  Lightbulb,
  Link2,
  Plug,
  ScrollText,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  User,
  Users,
  Zap,
};

export function resolveNavIcon(iconName: string): React.ComponentType<{ className?: string }> {
  return NAVIGATION_ICON_MAP[iconName] || LayoutDashboard;
}

export { FALLBACK_NAVIGATION_REGISTRY };

/** Resolves UI fallback sidebar groups using workspace module visibility rules. */
export function resolveFallbackNavigationGroups(
  params: NavigationFallbackParams,
): NavigationGroupOutput[] {
  return filterFallbackNavigationGroups(params, (m) =>
    isWorkspaceModuleVisible({
      ...m,
      moduleKey: m.moduleKey as WorkspaceModuleKey,
    }),
  );
}
