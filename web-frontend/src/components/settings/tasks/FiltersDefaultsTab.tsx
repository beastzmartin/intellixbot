'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Clock,
  Bookmark,
  ExternalLink,
  Copy,
  Pin,
  Trash2,
  User,
  Globe,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  WorkspaceTaskSettingsBundle,
  ORIGIN_LABELS,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';
import { tasksApi } from '@/lib/api/tasks.api';

interface FiltersDefaultsTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onUpdated: (bundle: WorkspaceTaskSettingsBundle, msg?: string) => void;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

const DUE_TIME_OPTIONS = [
  { id: '9AM', label: '9:00 AM', value: '09:00' },
  { id: '12PM', label: '12:00 PM', value: '12:00' },
  { id: '3PM', label: '3:00 PM', value: '15:00' },
  { id: '5PM', label: '5:00 PM', value: '17:00' },
  { id: '7PM', label: '7:00 PM (Recommended)', value: '19:00' },
];

export function FiltersDefaultsTab({
  workspaceId,
  bundle,
  onUpdated,
  onStatusChange,
}: FiltersDefaultsTabProps) {
  const router = useRouter();
  const canManage = bundle.capabilities?.canManageFilters ?? false;

  const [wsDueTime, setWsDueTime] = useState(bundle.effective.defaultDueTime || '19:00');
  const [wsPreset, setWsPreset] = useState(bundle.effective.defaultDueTimePreset || '7PM');
  const [allowPersonal, setAllowPersonal] = useState(bundle.effective.allowPersonalDueTimeOverride);
  const [defaultFilter, setDefaultFilter] = useState(bundle.effective.defaultTaskViewFilter);
  const [personalDueTime, setPersonalDueTime] = useState<string>(
    bundle.personalPreferences?.defaultDueTimeOverride || '',
  );

  const [savedViews, setSavedViews] = useState<any[]>([]);
  const [newFilterName, setNewFilterName] = useState('');
  const [newFilterShareScope, setNewFilterShareScope] = useState<'PERSONAL' | 'WORKSPACE'>('PERSONAL');

  useEffect(() => {
    setWsDueTime(bundle.effective.defaultDueTime || '19:00');
    setWsPreset(bundle.effective.defaultDueTimePreset || '7PM');
    setAllowPersonal(bundle.effective.allowPersonalDueTimeOverride);
    setDefaultFilter(bundle.effective.defaultTaskViewFilter);
    setPersonalDueTime(bundle.personalPreferences?.defaultDueTimeOverride || '');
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
        defaultDueTime: wsDueTime,
        defaultDueTimePreset: wsPreset,
        allowPersonalDueTimeOverride: allowPersonal,
        defaultTaskViewFilter: defaultFilter,
      });
      onUpdated(updated, 'Workspace due time defaults saved');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to save due time defaults');
    }
  };

  const handleSavePersonalDueTime = async (overrideVal: string | null) => {
    try {
      onStatusChange('saving');
      const updated = await taskSettingsApi.updatePersonalPreferences(workspaceId, {
        defaultDueTimeOverride: overrideVal,
      });
      onUpdated(updated, 'Personal default due time updated');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Personal due time restricted by admin');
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
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-foreground">Saved Filters & Default Due Times</h2>
            <Badge variant="outline" className="text-[10px]">
              {ORIGIN_LABELS[bundle.sources.defaultDueTime]}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Configure automatic due times for new date-only tasks (in {bundle.workspaceTimezone}), personal overrides, and saved filter views.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => router.push('/my-tasks')} className="text-xs gap-1.5 shrink-0">
          <ExternalLink className="w-3.5 h-3.5" /> Open Tasks
        </Button>
      </div>

      {/* Workspace Default Due Time */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-bold text-foreground">Workspace Default Due Time</h3>
          </div>
          <span className="text-[11px] text-muted-foreground">Timezone: {bundle.workspaceTimezone}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Applied to newly created tasks with a date when no explicit time is entered. Existing tasks are never modified.
        </p>

        <div className="flex flex-wrap gap-2">
          {DUE_TIME_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={!canManage}
              onClick={() => {
                setWsPreset(opt.id);
                setWsDueTime(opt.value);
              }}
              className={`px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer ${
                wsPreset === opt.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-surface border-border text-foreground hover:bg-surface-hover'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <div className="flex items-center gap-2">
            <input
              type="time"
              disabled={!canManage}
              value={wsDueTime}
              onChange={(e) => {
                setWsPreset('CUSTOM');
                setWsDueTime(e.target.value);
              }}
              className="h-8 px-2.5 text-xs rounded-xl border border-border bg-input text-foreground"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs pt-2 border-t border-border/60 cursor-pointer">
          <input
            type="checkbox"
            checked={allowPersonal}
            disabled={!canManage}
            onChange={(e) => setAllowPersonal(e.target.checked)}
          />
          <span>Allow members to override with their own &ldquo;Just Me&rdquo; personal default due time</span>
        </label>

        {canManage && (
          <div className="pt-1">
            <Button size="sm" onClick={handleSaveWorkspaceDefaults}>
              Save Workspace Defaults
            </Button>
          </div>
        )}
      </div>

      {/* Just Me Personal Override */}
      <div className="p-5 rounded-2xl border border-primary/30 bg-primary/5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-bold text-foreground">Just Me — Overrides the workspace</h3>
          </div>
          {personalDueTime && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => handleSavePersonalDueTime(null)}
              className="h-7 text-xs gap-1"
            >
              <RotateCcw className="w-3 h-3" /> Reset to Workspace Default
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {allowPersonal
            ? 'Your personal default due time overrides workspace/project defaults only when you create tasks.'
            : 'Administrator has locked personal default due time overrides in this workspace.'}
        </p>
        <div className="flex items-center gap-2">
          <input
            type="time"
            disabled={!allowPersonal}
            value={personalDueTime || wsDueTime}
            onChange={(e) => setPersonalDueTime(e.target.value)}
            className="h-9 px-3 text-xs rounded-xl border border-border bg-card text-foreground"
          />
          <Button
            size="sm"
            disabled={!allowPersonal}
            onClick={() => handleSavePersonalDueTime(personalDueTime || wsDueTime)}
          >
            Save Personal Default
          </Button>
        </div>
      </div>

      {/* Predefined Filters */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <h3 className="text-sm font-bold text-foreground">Predefined Dynamic Filters</h3>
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
