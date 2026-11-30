'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  Filter,
  RotateCcw,
  BookmarkPlus,
  Trash2,
  Calendar,
  Building2,
  FolderKanban,
  CheckSquare,
  Briefcase,
  User,
  Activity,
  Layers,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ActivityQuery, ActivityCategory, ActivitySource } from '@/lib/api/activity.api';
import { cn } from '@/lib/utils';

interface SavedFilterPreset {
  id: string;
  name: string;
  query: ActivityQuery;
}

interface ActivityFilterDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  query: ActivityQuery;
  onApply: (newQuery: ActivityQuery) => void;
  onReset: () => void;
}

export function ActivityFilterDrawer({
  isOpen,
  onClose,
  query,
  onApply,
  onReset,
}: ActivityFilterDrawerProps) {
  const [localQuery, setLocalQuery] = useState<ActivityQuery>(query);
  const [savedPresets, setSavedPresets] = useState<SavedFilterPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [showSavePresetInput, setShowSavePresetInput] = useState(false);

  // Sync with prop when drawer opens
  useEffect(() => {
    if (isOpen) {
      setLocalQuery(query);
    }
  }, [isOpen, query]);

  // Load saved presets from localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem('atmp_activity_saved_filters');
      if (stored) {
        setSavedPresets(JSON.parse(stored));
      }
    } catch {
      // Ignore localStorage errors
    }
  }, []);

  const handleSavePreset = () => {
    if (!newPresetName.trim()) return;
    const newPreset: SavedFilterPreset = {
      id: `preset_${Date.now()}`,
      name: newPresetName.trim(),
      query: { ...localQuery },
    };
    const updated = [newPreset, ...savedPresets];
    setSavedPresets(updated);
    try {
      localStorage.setItem('atmp_activity_saved_filters', JSON.stringify(updated));
    } catch {
      // Ignore
    }
    setNewPresetName('');
    setShowSavePresetInput(false);
  };

  const handleDeletePreset = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(updated);
    try {
      localStorage.setItem('atmp_activity_saved_filters', JSON.stringify(updated));
    } catch {
      // Ignore
    }
  };

  const handleApplyPreset = (preset: SavedFilterPreset) => {
    setLocalQuery(preset.query);
    onApply(preset.query);
    onClose();
  };

  if (!isOpen) return null;

  const categories: { label: string; value: ActivityCategory }[] = [
    { label: 'All Categories', value: 'ALL' },
    { label: 'Tasks Created', value: 'CREATED' },
    { label: 'Status Changes', value: 'STATUS' },
    { label: 'Comments', value: 'COMMENTS' },
    { label: 'Completed Tasks', value: 'COMPLETED' },
    { label: 'Assignments', value: 'ASSIGNED' },
    { label: 'Priority Escalations', value: 'PRIORITY' },
    { label: 'Automations', value: 'AUTOMATIONS' },
    { label: 'Projects', value: 'PROJECTS' },
    { label: 'Departments', value: 'DEPARTMENTS' },
    { label: 'Checklists', value: 'CHECKLISTS' },
    { label: 'Approvals', value: 'APPROVALS' },
    { label: 'Verification Proof', value: 'PROOF' },
    { label: 'Attachments', value: 'ATTACHMENTS' },
    { label: 'Reminders', value: 'REMINDERS' },
    { label: 'Due Date Changes', value: 'DUE_DATE' },
    { label: 'Time Tracking', value: 'TIME_TRACKING' },
    { label: 'Clients Portal', value: 'CLIENTS' },
    { label: 'Archived & Trash', value: 'ARCHIVED' },
    { label: 'Settings Updates', value: 'SETTINGS' },
  ];

  const sources: { label: string; value: ActivitySource }[] = [
    { label: 'Web Application', value: 'WEB' },
    { label: 'Mobile App', value: 'MOBILE' },
    { label: 'Automation Engine', value: 'AUTOMATION' },
    { label: 'External API', value: 'API' },
    { label: 'System Process', value: 'SYSTEM' },
  ];

  const priorities = [
    { label: 'Low', value: 'LOW' },
    { label: 'Medium', value: 'MEDIUM' },
    { label: 'High', value: 'HIGH' },
    { label: 'Urgent', value: 'URGENT' },
  ];

  const datePresets = [
    { label: 'All Dates', value: 'all' },
    { label: 'Today', value: 'today' },
    { label: 'Yesterday', value: 'yesterday' },
    { label: 'Last 7 Days', value: 'last7days' },
    { label: 'Last 30 Days', value: 'last30days' },
    { label: 'Custom Range', value: 'custom' },
  ];

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/40 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
      <div
        className="w-full max-w-md bg-surface border-l border-border h-full shadow-2xl flex flex-col select-none animate-in slide-in-from-right duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-16 px-6 border-b border-border flex items-center justify-between shrink-0 bg-surface">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">Advanced Activity Filters</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Saved Presets Strip */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                Saved Filter Views
              </span>
              <button
                type="button"
                onClick={() => setShowSavePresetInput(!showSavePresetInput)}
                className="text-xs font-semibold text-primary hover:underline flex items-center gap-1"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Save Current
              </button>
            </div>

            {showSavePresetInput && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl border border-primary/30 bg-primary/5 animate-in fade-in">
                <input
                  type="text"
                  placeholder="View name (e.g. My Pending Approvals)..."
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  className="flex-1 bg-surface border border-border rounded-lg px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground outline-hidden focus:border-primary"
                />
                <Button size="sm" onClick={handleSavePreset} className="h-7 text-xs">
                  Save
                </Button>
              </div>
            )}

            {savedPresets.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {savedPresets.map((preset) => (
                  <div
                    key={preset.id}
                    onClick={() => handleApplyPreset(preset)}
                    className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-surface hover:border-primary/50 text-xs font-medium text-foreground cursor-pointer transition-colors"
                  >
                    <span>{preset.name}</span>
                    <button
                      type="button"
                      onClick={(e) => handleDeletePreset(preset.id, e)}
                      className="text-muted-foreground hover:text-rose-500 opacity-60 group-hover:opacity-100 transition-opacity"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground italic">
                No saved views yet. Configure filters below and click Save Current.
              </p>
            )}
          </div>

          <hr className="border-border/60" />

          {/* Activity Category Filter */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-muted-foreground" />
              Activity Category
            </label>
            <select
              value={localQuery.category || 'ALL'}
              onChange={(e) => setLocalQuery({ ...localQuery, category: e.target.value })}
              className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-hidden focus:border-primary"
            >
              {categories.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          {/* Date Range Selector */}
          <div className="space-y-2.5">
            <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
              Date Range Preset
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {datePresets.map((dp) => {
                const isActive = (localQuery.datePreset || 'all') === dp.value;
                return (
                  <button
                    key={dp.value}
                    type="button"
                    onClick={() => setLocalQuery({ ...localQuery, datePreset: dp.value })}
                    className={cn(
                      'px-2.5 py-1.5 rounded-lg text-xs font-medium border text-center transition-colors cursor-pointer',
                      isActive
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {dp.label}
                  </button>
                );
              })}
            </div>

            {/* Custom Date Pickers */}
            {localQuery.datePreset === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-1 animate-in fade-in">
                <div>
                  <span className="text-[10px] text-muted-foreground font-medium block mb-1">
                    From
                  </span>
                  <input
                    type="date"
                    value={localQuery.dateFrom || ''}
                    onChange={(e) =>
                      setLocalQuery({ ...localQuery, dateFrom: e.target.value })
                    }
                    className="w-full bg-surface border border-border rounded-lg px-2 py-1.5 text-xs text-foreground outline-hidden focus:border-primary"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-muted-foreground font-medium block mb-1">
                    To
                  </span>
                  <input
                    type="date"
                    value={localQuery.dateTo || ''}
                    onChange={(e) =>
                      setLocalQuery({ ...localQuery, dateTo: e.target.value })
                    }
                    className="w-full bg-surface border border-border rounded-lg px-2 py-1.5 text-xs text-foreground outline-hidden focus:border-primary"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Activity Source */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-muted-foreground" />
              Activity Source
            </label>
            <select
              value={localQuery.source || ''}
              onChange={(e) => setLocalQuery({ ...localQuery, source: e.target.value || undefined })}
              className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-hidden focus:border-primary"
            >
              <option value="">All Sources (Web, Mobile, Automation, API)</option>
              {sources.map((src) => (
                <option key={src.value} value={src.value}>
                  {src.label}
                </option>
              ))}
            </select>
          </div>

          {/* Priority */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-foreground">Priority Filter</label>
            <div className="grid grid-cols-4 gap-1.5">
              {priorities.map((p) => {
                const isActive = localQuery.priority === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() =>
                      setLocalQuery({
                        ...localQuery,
                        priority: isActive ? undefined : p.value,
                      })
                    }
                    className={cn(
                      'px-2 py-1.5 rounded-lg text-xs font-medium border text-center transition-colors cursor-pointer',
                      isActive
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Action Performed By (Actor ID) */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-muted-foreground" />
              Action Performed By (User ID or Name)
            </label>
            <input
              type="text"
              placeholder="Filter by user..."
              value={localQuery.actorId || ''}
              onChange={(e) =>
                setLocalQuery({ ...localQuery, actorId: e.target.value || undefined })
              }
              className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground outline-hidden focus:border-primary"
            />
          </div>

          {/* Project ID */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <FolderKanban className="w-3.5 h-3.5 text-muted-foreground" />
              Project Filter
            </label>
            <input
              type="text"
              placeholder="Project ID..."
              value={localQuery.projectId || ''}
              onChange={(e) =>
                setLocalQuery({ ...localQuery, projectId: e.target.value || undefined })
              }
              className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground outline-hidden focus:border-primary"
            />
          </div>

          {/* Task ID */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <CheckSquare className="w-3.5 h-3.5 text-muted-foreground" />
              Task Filter
            </label>
            <input
              type="text"
              placeholder="Task ID or Key..."
              value={localQuery.taskId || ''}
              onChange={(e) =>
                setLocalQuery({ ...localQuery, taskId: e.target.value || undefined })
              }
              className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground outline-hidden focus:border-primary"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-border shrink-0 bg-surface flex items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onReset();
              onClose();
            }}
            className="text-xs text-muted-foreground hover:text-foreground gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset All
          </Button>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                onApply(localQuery);
                onClose();
              }}
            >
              Apply Filters
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
