'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bookmark,
  ExternalLink,
  Copy,
  Pin,
  Trash2,
  User,
  Globe,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  WorkspaceTaskSettingsBundle,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';
import { tasksApi } from '@/lib/api/tasks.api';

interface FiltersDefaultsTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onUpdated: (bundle: WorkspaceTaskSettingsBundle, msg?: string) => void;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

export function FiltersDefaultsTab({
  workspaceId,
  bundle,
  onUpdated,
  onStatusChange,
}: FiltersDefaultsTabProps) {
  const router = useRouter();
  const canManage = bundle.capabilities?.canManageFilters ?? false;

  const [defaultFilter, setDefaultFilter] = useState(bundle.effective.defaultTaskViewFilter);
  const [savedViews, setSavedViews] = useState<any[]>([]);
  const [newFilterName, setNewFilterName] = useState('');
  const [newFilterShareScope, setNewFilterShareScope] = useState<'PERSONAL' | 'WORKSPACE'>('PERSONAL');

  useEffect(() => {
    setDefaultFilter(bundle.effective.defaultTaskViewFilter);
  }, [bundle]);

  const loadViews = async () => {
    const views = await tasksApi.getSavedViews(workspaceId).catch(() => []);
    setSavedViews(views);
  };

  useEffect(() => {
    loadViews();
  }, [workspaceId]);

  const handleSaveWorkspaceDefaults = async () => {
    try {
      onStatusChange('saving');
      const updated = await taskSettingsApi.updateFiltersDefaults(workspaceId, {
        defaultTaskViewFilter: defaultFilter,
      });
      onUpdated(updated, 'Default filter saved');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'The default filter was not saved');
    }
  };

  const handleCreateQuickView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFilterName.trim()) return;
    await tasksApi.createSavedView(workspaceId, {
      name: newFilterName.trim(),
      viewType: 'LIST',
      shareScope: newFilterShareScope,
      visibility: newFilterShareScope === 'WORKSPACE' ? 'WORKSPACE' : 'PRIVATE',
      presetKey: defaultFilter,
      filters: { presetKey: defaultFilter },
    });
    setNewFilterName('');
    loadViews();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
        <div>
          <h2 className="text-base font-bold text-foreground">Saved filters</h2>
          <p className="text-xs text-muted-foreground mt-1">
            The filter task pages open with, and saved filter views.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => router.push('/my-tasks')} className="text-xs gap-1.5 shrink-0">
          <ExternalLink className="w-3.5 h-3.5" /> Open Tasks
        </Button>
      </div>

      {/* Predefined Filters */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-foreground">Predefined Dynamic Filters</h3>
          {canManage && (
            <Button size="sm" disabled={defaultFilter === bundle.effective.defaultTaskViewFilter} onClick={handleSaveWorkspaceDefaults}>
              Save default filter
            </Button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
          {bundle.predefinedFilters.map((pf) => (
            <div
              key={pf.key}
              onClick={() => {
                if (canManage) setDefaultFilter(pf.key);
              }}
              className={`p-3 rounded-xl border text-xs transition-all cursor-pointer ${
                defaultFilter === pf.key
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                  : 'border-border bg-surface hover:bg-surface-hover'
              }`}
            >
              <div className="flex items-center justify-between font-bold text-foreground">
                <span>{pf.label}</span>
                {defaultFilter === pf.key && <Badge className="text-[9px]">Default</Badge>}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">{pf.description}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Saved Filters Manager */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-foreground">Saved Filters ({savedViews.length})</h3>
            <p className="text-xs text-muted-foreground">
              Manage Personal vs Shared saved views (pin, duplicate, or remove).
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateQuickView} className="flex flex-wrap gap-2">
          <Input
            value={newFilterName}
            onChange={(e) => setNewFilterName(e.target.value)}
            placeholder="New saved filter name..."
            className="max-w-xs h-9 text-xs"
          />
          <select
            value={newFilterShareScope}
            onChange={(e) => setNewFilterShareScope(e.target.value as any)}
            className="h-9 px-3 text-xs rounded-xl border border-border bg-input text-foreground"
          >
            <option value="PERSONAL">Personal Only</option>
            <option value="WORKSPACE">Share with Workspace</option>
          </select>
          <Button type="submit" size="sm">
            Create Filter
          </Button>
        </form>

        <div className="space-y-2">
          {savedViews.map((v) => (
            <div
              key={v.id}
              className="p-3 rounded-xl border border-border bg-surface flex items-center justify-between text-xs"
            >
              <div className="flex items-center gap-2.5">
                <Bookmark className="w-3.5 h-3.5 text-primary" />
                <span className="font-bold text-foreground">{v.name}</span>
                <Badge variant="outline" className="text-[10px] gap-1">
                  {v.shareScope === 'WORKSPACE' || v.visibility === 'WORKSPACE' ? (
                    <>
                      <Globe className="w-2.5 h-2.5" /> Shared
                    </>
                  ) : (
                    <>
                      <User className="w-2.5 h-2.5" /> Personal
                    </>
                  )}
                </Badge>
                {v.isPinned && <Badge variant="secondary" className="text-[10px]">Pinned</Badge>}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0"
                  title="Pin/Unpin"
                  onClick={async () => {
                    await tasksApi.updateSavedView(v.id, { isPinned: !v.isPinned });
                    loadViews();
                  }}
                >
                  <Pin className={`w-3.5 h-3.5 ${v.isPinned ? 'text-primary' : 'text-muted-foreground'}`} />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0"
                  title="Duplicate"
                  onClick={async () => {
                    await tasksApi.duplicateSavedView(v.id);
                    loadViews();
                  }}
                >
                  <Copy className="w-3.5 h-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0 text-rose-500"
                  title="Delete"
                  onClick={async () => {
                    await tasksApi.deleteSavedView(v.id);
                    loadViews();
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
