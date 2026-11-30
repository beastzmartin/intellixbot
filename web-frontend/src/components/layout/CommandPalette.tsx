'use client';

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
} from 'lucide-react';
import { useTheme } from '@/components/theme/ThemeProvider';
import { canOpenRoute } from '@/lib/workspace/route-access';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { apiClient } from '@/lib/api/client';
import type { WorkspaceModuleKey } from '@/lib/workspace/module-visibility';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenQuickTask: () => void;
}

interface CommandItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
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

export function CommandPalette({ isOpen, onClose, onOpenQuickTask }: CommandPaletteProps) {
  const router = useRouter();
  const { setTheme, resolvedTheme } = useTheme();
  const { activeWorkspace, activeWorkspaceId, isModuleEnabled, hasPermission, isExternalClientOnly } =
    useWorkspace();
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searching, setSearching] = useState(false);

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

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
          `/search?workspaceId=${encodeURIComponent(activeWorkspaceId)}&q=${encodeURIComponent(query.trim())}`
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
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        isOpen ? onClose() : null; // Handled in parent
      }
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
      group: 'Quick Actions',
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
        {
          id: 'toggle-theme',
          label: `Switch to ${resolvedTheme === 'dark' ? 'Light' : 'Dark'} mode`,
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
        { id: 'nav-dashboard', label: 'Go to Dashboard', icon: LayoutDashboard, path: '/dashboard' },
        { id: 'nav-tasks', label: 'Go to My Tasks', icon: CheckSquare, path: '/my-tasks', module: 'tasks' },
        { id: 'nav-inbox', label: 'Go to Inbox', icon: Inbox, path: '/inbox', module: 'tasks' },
        { id: 'nav-today', label: 'Go to Today', icon: Sun, path: '/today', module: 'tasks' },
        { id: 'nav-upcoming', label: 'Go to Upcoming', icon: CalendarRange, path: '/upcoming', module: 'tasks' },
        { id: 'nav-overdue', label: 'Go to Overdue Tasks', icon: AlertTriangle, path: '/overdue', module: 'tasks' },
        { id: 'nav-projects', label: 'Go to Projects', icon: FolderKanban, path: '/projects', module: 'projects', permission: 'project.read' },
        { id: 'nav-clients', label: 'Go to Clients Directory', icon: Briefcase, path: '/clients', module: 'clients', permission: 'clients.read', hideInPersonal: true },
        { id: 'nav-client-portal', label: 'Open Client Portal', icon: Globe, path: '/client-portal' },
        { id: 'nav-depts', label: 'Go to Departments', icon: Building2, path: '/departments', module: 'departments', permission: 'departments.view', hideInPersonal: true },
        { id: 'nav-templates', label: 'Go to Templates', icon: LayoutTemplate, path: '/templates', module: 'tasks' },
        { id: 'nav-people', label: 'Go to Members & Permissions', icon: Users, path: '/people', permission: 'workspace.members.read', hideInPersonal: true },
        { id: 'nav-attendance', label: 'Go to Attendance', icon: Clock, path: '/attendance', module: 'attendance', hideInPersonal: true },
        { id: 'nav-leave', label: 'Go to Leave Management', icon: CalendarOff, path: '/leave', module: 'attendance', hideInPersonal: true },
        { id: 'nav-workspaces', label: 'Manage Workspaces', icon: Layers, path: '/workspaces' },
        { id: 'nav-archive', label: 'Go to Archive', icon: Archive, path: '/archive', module: 'tasks' },
        { id: 'nav-trash', label: 'Go to Trash', icon: Trash2, path: '/trash', module: 'tasks' },
        { id: 'nav-settings', label: 'Go to Workspace Settings', icon: Settings, path: '/settings' },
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
        if (!canOpenRoute(i.path, hasPermission)) return false;
        return i.label.toLowerCase().includes(query.toLowerCase());
      }),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-24 p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-surface border border-border rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden text-foreground">
        {/* Search Input */}
        <div className="flex items-center px-4 py-3 border-b border-border">
          <Search className="w-4 h-4 text-muted-foreground mr-3 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${activeWorkspace?.name || 'workspace'} or type a command...`}
            className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-muted text-muted-foreground">
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div className="max-h-80 overflow-y-auto p-2 space-y-3">
          {query.trim().length >= 2 && (
            <div className="space-y-1.5">
              <div className="px-2 py-1 text-[10px] font-bold text-primary uppercase tracking-wider flex items-center justify-between">
                <span>Workspace Results ({activeWorkspace?.name || 'Active'})</span>
                {searching && <span className="text-[10px] font-normal text-muted-foreground">Searching…</span>}
              </div>
              {searchResults && (
                <>
                  {(searchResults.tasks || []).map((t) => (
                    <button
                      key={`t-${t.id}`}
                      onClick={() => { router.push(`/tasks/${t.id}`); onClose(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-surface-hover text-left"
                    >
                      <CheckSquare className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span className="font-mono text-[10px] text-muted-foreground">{t.taskKey}</span>
                      <span className="truncate flex-1 font-medium">{t.title}</span>
                    </button>
                  ))}
                  {(searchResults.projects || []).map((p) => (
                    <button
                      key={`p-${p.id}`}
                      onClick={() => { router.push(`/projects/${p.id}`); onClose(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-surface-hover text-left"
                    >
                      <FolderKanban className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                      <span className="truncate flex-1 font-medium">{p.name}</span>
                      <span className="text-[10px] text-muted-foreground">Project</span>
                    </button>
                  ))}
                  {(searchResults.ideas || []).map((idea) => (
                    <button
                      key={`i-${idea.id}`}
                      onClick={() => { router.push('/ideas'); onClose(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-surface-hover text-left"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="truncate flex-1 font-medium">{idea.title}</span>
                      <span className="text-[10px] text-muted-foreground">Idea</span>
                    </button>
                  ))}
                  {(searchResults.employees || []).map((emp) => (
                    <button
                      key={`e-${emp.id}`}
                      onClick={() => { router.push('/people'); onClose(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-surface-hover text-left"
                    >
                      <Users className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span className="truncate flex-1 font-medium">{emp.fullName}</span>
                      <span className="text-[10px] text-muted-foreground">{emp.designation || 'Employee'}</span>
                    </button>
                  ))}
                  {(searchResults.departments || []).map((dept) => (
                    <button
                      key={`d-${dept.id}`}
                      onClick={() => { router.push(`/departments/${dept.id}`); onClose(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-surface-hover text-left"
                    >
                      <Building2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      <span className="truncate flex-1 font-medium">{dept.name}</span>
                      <span className="text-[10px] text-muted-foreground">Department</span>
                    </button>
                  ))}
                  {(searchResults.clients || []).map((c) => (
                    <button
                      key={`c-${c.id}`}
                      onClick={() => { router.push('/clients'); onClose(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-surface-hover text-left"
                    >
                      <Briefcase className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                      <span className="truncate flex-1 font-medium">{c.name}</span>
                      <span className="text-[10px] text-muted-foreground">{c.companyName || 'Client'}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
          {filtered.length > 0 ? (
            filtered.map((g) => (
              <div key={g.group}>
                <div className="px-2 py-1 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  {g.group}
                </div>
                <div className="space-y-0.5 mt-1">
                  {g.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          if (item.action) {
                            item.action();
                          } else if (item.path) {
                            router.push(item.path);
                            onClose();
                          }
                        }}
                        className="w-full flex items-center space-x-3 px-3 py-2 rounded-xl text-xs font-medium text-foreground hover:bg-surface-hover text-left transition-colors cursor-pointer"
                      >
                        <Icon className="w-4 h-4 text-muted-foreground" />
                        <span className="flex-1">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <div className="text-center py-6 text-xs text-muted-foreground">
              No matching commands found.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
