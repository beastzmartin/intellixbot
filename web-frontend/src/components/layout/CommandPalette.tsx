'use client';

import { DictateButton } from '@/components/voice/DictateButton';
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  CheckSquare,
  Building2,
  Users,
  Settings,
  Plus,
  Moon,
  Sun,
  LayoutDashboard,
  UserCheck,
  UsersRound,
  FolderKanban,
  Inbox,
  CalendarRange,
  AlertTriangle,
  LayoutTemplate,
  Archive,
  Trash2,
  Layers,
  Clock,
  CalendarOff,
  Briefcase,
  Globe,
  Lightbulb,
  Wand2,
  Sparkles,
  Plug,
  SlidersHorizontal,
  Bell,
  BellRing,
  BarChart3,
  FileCheck2,
  CreditCard,
  CalendarDays,
  LayoutGrid,
  LifeBuoy,
  MapPin,
  ClipboardCheck,
} from 'lucide-react';
import { useTheme } from '@/components/theme/ThemeProvider';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { apiClient } from '@/lib/api/client';
import { evaluateRouteAccess } from '@/lib/workspace/route-access';
import {
  filterAuthorizedCommandDescriptors,
  type CommandItemId,
} from '@/lib/navigation/command-palette';
import type { WorkspaceModuleKey } from '@/lib/workspace/module-visibility';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenQuickTask: () => void;
  /** Opens the AI Task Creator; the item is hidden when not given. */
  onOpenAiTask?: () => void;
  /** Opens the workspace AI assistant; hidden when not given. */
  onOpenAiAssistant?: () => void;
}

interface CommandItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: string | number }>;
  action?: () => void;
  path?: string;
}

const COMMAND_ICONS: Record<CommandItemId, React.ComponentType<{ className?: string; strokeWidth?: string | number }>> = {
  'new-task': Plus,
  'new-task-ai': Wand2,
  'ask-ai-workspace': Sparkles,
  'toggle-theme': Sun,
  'nav-client-portal': Globe,
  'nav-my-workplace': UserCheck,
  'nav-dashboard': LayoutDashboard,
  'nav-dashboards': LayoutGrid,
  'nav-tasks': CheckSquare,
  'nav-inbox': Inbox,
  'nav-today': Sun,
  'nav-upcoming': CalendarRange,
  'nav-overdue': AlertTriangle,
  'nav-projects': FolderKanban,
  'nav-calendar': CalendarDays,
  'nav-clients': Briefcase,
  'nav-depts': Building2,
  'nav-teams': UsersRound,
  'nav-templates': LayoutTemplate,
  'nav-people': Users,
  'nav-approvals': FileCheck2,
  'nav-reports': BarChart3,
  'nav-analytics': BarChart3,
  'nav-alerts-wallet': BellRing,
  'nav-integrations': Plug,
  'nav-integrations-settings': SlidersHorizontal,
  'nav-attendance': Clock,
  'nav-attendance-ops': ClipboardCheck,
  'nav-attendance-field': MapPin,
  'nav-attendance-reports': BarChart3,
  'nav-leave': CalendarOff,
  'nav-workspaces': Layers,
  'nav-organizations': Building2,
  'nav-archive': Archive,
  'nav-trash': Trash2,
  'nav-settings-tasks': SlidersHorizontal,
  'nav-settings': Settings,
  'nav-billing': CreditCard,
  'nav-notifications': Bell,
  'nav-support': LifeBuoy,
  'nav-affiliate': SparklesIconFallback,
};

function SparklesIconFallback(props: { className?: string; strokeWidth?: string | number }) {
  return <Globe {...props} />;
}

interface CommandGroup {
  group: string;
  items: CommandItem[];
}

interface SearchResults {
  tasks?: Array<{ id: string; title: string; taskKey?: string }>;
  projects?: Array<{ id: string; name: string }>;
  ideas?: Array<{ id: string; title: string }>;
  employees?: Array<{ id: string; fullName: string; designation?: string }>;
  departments?: Array<{ id: string; name: string }>;
  clients?: Array<{ id: string; name: string; companyName?: string }>;
  files?: Array<{ id: string; originalFileName: string; taskId?: string; projectId?: string }>;
}

export function CommandPalette({
  isOpen,
  onClose,
  onOpenQuickTask,
  onOpenAiTask,
  onOpenAiAssistant,
}: CommandPaletteProps) {
  const router = useRouter();
  const { setTheme, resolvedTheme } = useTheme();
  const {
    activeWorkspace,
    activeWorkspaceId,
    activePermissionMatrix,
    hasResolvedContext,
    isLoading,
    isSwitching,
    isModuleEnabled,
    workplaceAvailable,
    hasPermission,
    hasWorkplacePermission,
    isExternalClientOnly,
  } = useWorkspace();
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searching, setSearching] = useState(false);

  const contextSettled =
    hasResolvedContext &&
    !isLoading &&
    !isSwitching &&
    (Boolean(activeWorkspaceId) || isExternalClientOnly);
  const memberType = activePermissionMatrix?.memberType || activePermissionMatrix?.role?.key || null;

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setSearchResults(null);
      setSearching(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !contextSettled || isExternalClientOnly || !activeWorkspaceId || query.trim().length < 2) {
      setSearchResults(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiClient<SearchResults>(
          `/search?workspaceId=${encodeURIComponent(activeWorkspaceId)}&q=${encodeURIComponent(query.trim())}`,
        );
        if (!cancelled) setSearchResults(res || null);
      } catch {
        if (!cancelled) setSearchResults(null);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, contextSettled, isExternalClientOnly, activeWorkspaceId, query]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const canOpenPath = (href: string) =>
    contextSettled &&
    evaluateRouteAccess({
      href,
      workspaceType: activeWorkspace?.type,
      memberType: activePermissionMatrix?.memberType,
      roleKey: activePermissionMatrix?.role?.key || null,
      isExternalClientOnly,
      isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
      enabledModules: activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
      memberModuleAccess: activeWorkspace?.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
      workplaceAvailable,
      hasPermission,
      hasWorkplacePermission,
      isModuleVisible: (m) => isModuleEnabled(m as WorkspaceModuleKey),
    }).allowed;

  const authorizedDescriptors = filterAuthorizedCommandDescriptors({
    query,
    hasResolvedContext: contextSettled,
    hasActiveWorkspace: Boolean(activeWorkspaceId),
    workspaceType: activeWorkspace?.type,
    memberType,
    isExternalClientOnly,
    isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
    enabledModules: activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
    memberModuleAccess: activeWorkspace?.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
    workplaceAvailable,
    canOpenAiTask: Boolean(onOpenAiTask),
    canOpenAiAssistant: Boolean(onOpenAiAssistant),
    hasPermission,
    hasWorkplacePermission,
    isModuleEnabled: (m) => isModuleEnabled(m as WorkspaceModuleKey),
  });

  const actionsByGroup = new Map<string, CommandItem[]>();
  for (const desc of authorizedDescriptors) {
    const bucket = actionsByGroup.get(desc.group) || [];
    if (desc.id === 'new-task') {
      bucket.push({
        id: desc.id,
        label: desc.label,
        icon: Plus,
        action: () => {
          onClose();
          onOpenQuickTask();
        },
      });
    } else if (desc.id === 'new-task-ai' && onOpenAiTask) {
      bucket.push({
        id: desc.id,
        label: desc.label,
        icon: Wand2,
        action: () => {
          onClose();
          onOpenAiTask();
        },
      });
    } else if (desc.id === 'ask-ai-workspace' && onOpenAiAssistant) {
      bucket.push({
        id: desc.id,
        label: desc.label,
        icon: Sparkles,
        action: () => {
          onClose();
          onOpenAiAssistant();
        },
      });
    } else if (desc.id === 'toggle-theme') {
      bucket.push({
        id: desc.id,
        label: `Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`,
        icon: resolvedTheme === 'dark' ? Sun : Moon,
        action: () => {
          setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
          onClose();
        },
      });
    } else if (desc.path) {
      bucket.push({
        id: desc.id,
        label: desc.label,
        icon: COMMAND_ICONS[desc.id] || LayoutDashboard,
        path: desc.path,
      });
    }
    actionsByGroup.set(desc.group, bucket);
  }

  const filtered: CommandGroup[] = Array.from(actionsByGroup.entries())
    .filter(([, items]) => items.length > 0)
    .map(([group, items]) => ({ group, items }));

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 sm:pt-24 p-4 bg-black/50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command search"
        className="bg-surface-elevated border border-border rounded-xl shadow-popover max-w-lg w-full overflow-hidden text-foreground"
      >
        <div className="flex items-center px-3.5 py-2.5 border-b border-border gap-2.5">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} aria-hidden />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${activeWorkspace?.name || 'workspace'} or run a command`}
            aria-label="Search commands and workspace records"
            className="w-full bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-border bg-muted text-muted-foreground shrink-0">
            Esc
          </kbd>
        </div>
        {activeWorkspaceId && (
          <div className="px-3.5 py-1.5 border-b border-border">
            <DictateButton workspaceId={activeWorkspaceId} label="Search by voice" onText={(t) => setQuery(t)} />
          </div>
        )}

        <div className="max-h-80 overflow-y-auto p-2 space-y-4">
          {query.trim().length >= 2 && (
            <div className="space-y-1">
              <div className="px-2 py-1 text-xs font-medium text-muted-foreground flex items-center justify-between">
                <span>Results in {activeWorkspace?.name || 'workspace'}</span>
                {searching && <span className="text-[11px]">Searching</span>}
              </div>
              {searchResults && (
                <>
                  {canOpenPath('/tasks') && (searchResults.tasks || []).map((t) => (
                    <button
                      key={`t-${t.id}`}
                      type="button"
                      onClick={() => {
                        router.push(`/tasks/${t.id}`);
                        onClose();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-surface-hover text-left transition-colors"
                    >
                      <CheckSquare className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                      {t.taskKey && (
                        <span className="font-mono text-xs text-muted-foreground shrink-0">{t.taskKey}</span>
                      )}
                      <span className="truncate flex-1 font-medium">{t.title}</span>
                    </button>
                  ))}
                  {canOpenPath('/projects') && (searchResults.projects || []).map((p) => (
                    <button
                      key={`p-${p.id}`}
                      type="button"
                      onClick={() => {
                        router.push(`/projects/${p.id}`);
                        onClose();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-surface-hover text-left transition-colors"
                    >
                      <FolderKanban className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                      <span className="truncate flex-1 font-medium">{p.name}</span>
                      <span className="text-xs text-muted-foreground">Project</span>
                    </button>
                  ))}
                  {canOpenPath('/ideas') && (searchResults.ideas || []).map((idea) => (
                    <button
                      key={`i-${idea.id}`}
                      type="button"
                      onClick={() => {
                        router.push('/ideas');
                        onClose();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-surface-hover text-left transition-colors"
                    >
                      <Lightbulb className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                      <span className="truncate flex-1 font-medium">{idea.title}</span>
                      <span className="text-xs text-muted-foreground">Idea</span>
                    </button>
                  ))}
                  {canOpenPath('/people') && (searchResults.employees || []).map((emp) => (
                    <button
                      key={`e-${emp.id}`}
                      type="button"
                      onClick={() => {
                        router.push('/people');
                        onClose();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-surface-hover text-left transition-colors"
                    >
                      <Users className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                      <span className="truncate flex-1 font-medium">{emp.fullName}</span>
                      <span className="text-xs text-muted-foreground">{emp.designation || 'Employee'}</span>
                    </button>
                  ))}
                  {canOpenPath('/departments') && (searchResults.departments || []).map((dept) => (
                    <button
                      key={`d-${dept.id}`}
                      type="button"
                      onClick={() => {
                        router.push(`/departments/${dept.id}`);
                        onClose();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-surface-hover text-left transition-colors"
                    >
                      <Building2 className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                      <span className="truncate flex-1 font-medium">{dept.name}</span>
                      <span className="text-xs text-muted-foreground">Department</span>
                    </button>
                  ))}
                  {canOpenPath('/clients') && (searchResults.clients || []).map((c) => (
                    <button
                      key={`c-${c.id}`}
                      type="button"
                      onClick={() => {
                        router.push('/clients');
                        onClose();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-surface-hover text-left transition-colors"
                    >
                      <Briefcase className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                      <span className="truncate flex-1 font-medium">{c.name}</span>
                      <span className="text-xs text-muted-foreground">{c.companyName || 'Client'}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}

          {filtered.length > 0 ? (
            filtered.map((g) => (
              <div key={g.group}>
                <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
                  {g.group}
                </div>
                <div className="space-y-0.5">
                  {g.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (item.action) {
                            item.action();
                          } else if (item.path) {
                            router.push(item.path);
                            onClose();
                          }
                        }}
                        className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] font-normal text-foreground hover:bg-surface-hover text-left transition-colors duration-150 cursor-pointer"
                      >
                        <Icon className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
                        <span className="flex-1 truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <div className="text-center py-6 text-xs text-muted-foreground">
              No matching commands found
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
