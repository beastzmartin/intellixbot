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
} from 'lucide-react';
import { useTheme } from '@/components/theme/ThemeProvider';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { apiClient } from '@/lib/api/client';
import type { WorkspaceModuleKey } from '@/lib/workspace/module-visibility';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenQuickTask: () => void;
  /** Opens the AI Task Creator; the item is hidden when not given. */
  onOpenAiTask?: () => void;
}

interface CommandItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: string | number }>;
  action?: () => void;
  path?: string;
  module?: WorkspaceModuleKey;
  permission?: string;
  hideInPersonal?: boolean;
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

export function CommandPalette({ isOpen, onClose, onOpenQuickTask, onOpenAiTask }: CommandPaletteProps) {
  const router = useRouter();
  const { setTheme, resolvedTheme } = useTheme();
  const { activeWorkspace, activeWorkspaceId, isModuleEnabled, hasPermission, isExternalClientOnly } =
    useWorkspace();
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searching, setSearching] = useState(false);

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setSearchResults(null);
      setSearching(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !activeWorkspaceId || query.trim().length < 2) {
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
  }, [isOpen, activeWorkspaceId, query]);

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

  const actions: CommandGroup[] = [
    {
      group: 'Quick actions',
      items: [
        {
          id: 'new-task',
          label: 'Create new task',
          icon: Plus,
          action: () => {
            onClose();
            onOpenQuickTask();
          },
        },
        ...(onOpenAiTask
          ? [
              {
                id: 'new-task-ai',
                label: 'Create tasks with AI',
                icon: Wand2,
                action: () => {
                  onClose();
                  onOpenAiTask();
                },
              },
            ]
          : []),
        {
          id: 'toggle-theme',
          label: `Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`,
          icon: resolvedTheme === 'dark' ? Sun : Moon,
          action: () => {
            setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
            onClose();
          },
        },
      ],
    },
    {
      group: 'Navigation',
      items: [
        { id: 'nav-dashboard', label: 'Dashboard', icon: LayoutDashboard, path: '/dashboard' },
        { id: 'nav-tasks', label: 'My tasks', icon: CheckSquare, path: '/my-tasks', module: 'tasks' },
        { id: 'nav-inbox', label: 'Inbox', icon: Inbox, path: '/inbox', module: 'tasks' },
        { id: 'nav-today', label: 'Today', icon: Sun, path: '/today', module: 'tasks' },
        { id: 'nav-upcoming', label: 'Upcoming', icon: CalendarRange, path: '/upcoming', module: 'tasks' },
        { id: 'nav-overdue', label: 'Overdue tasks', icon: AlertTriangle, path: '/overdue', module: 'tasks' },
        { id: 'nav-projects', label: 'Projects', icon: FolderKanban, path: '/projects', module: 'projects', permission: 'project.read' },
        { id: 'nav-clients', label: 'Clients', icon: Briefcase, path: '/clients', module: 'clients', permission: 'clients.read', hideInPersonal: true },
        { id: 'nav-client-portal', label: 'Client portal', icon: Globe, path: '/client-portal' },
        { id: 'nav-depts', label: 'Departments', icon: Building2, path: '/departments', module: 'departments', permission: 'departments.view', hideInPersonal: true },
        { id: 'nav-templates', label: 'Templates', icon: LayoutTemplate, path: '/templates', module: 'tasks' },
        { id: 'nav-people', label: 'Members & roles', icon: Users, path: '/people', permission: 'workspace.members.read', hideInPersonal: true },
        { id: 'nav-attendance', label: 'Attendance', icon: Clock, path: '/attendance', module: 'attendance', hideInPersonal: true },
        { id: 'nav-leave', label: 'Leave management', icon: CalendarOff, path: '/leave', module: 'attendance', hideInPersonal: true },
        { id: 'nav-workspaces', label: 'Workspaces', icon: Layers, path: '/workspaces' },
        { id: 'nav-archive', label: 'Archive', icon: Archive, path: '/archive', module: 'tasks' },
        { id: 'nav-trash', label: 'Trash', icon: Trash2, path: '/trash', module: 'tasks' },
        { id: 'nav-settings', label: 'Workspace settings', icon: Settings, path: '/settings' },
      ],
    },
  ];

  const filtered = actions
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => {
        if (isExternalClientOnly && i.path && i.path !== '/client-portal') return false;
        if (i.hideInPersonal && isPersonal) return false;
        if (i.module && !isModuleEnabled(i.module)) return false;
        if (i.permission && !hasPermission(i.permission)) return false;
        return i.label.toLowerCase().includes(query.toLowerCase());
      }),
    }))
    .filter((g) => g.items.length > 0);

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
                  {(searchResults.tasks || []).map((t) => (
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
                  {(searchResults.projects || []).map((p) => (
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
                  {(searchResults.ideas || []).map((idea) => (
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
                  {(searchResults.employees || []).map((emp) => (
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
                  {(searchResults.departments || []).map((dept) => (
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
                  {(searchResults.clients || []).map((c) => (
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
