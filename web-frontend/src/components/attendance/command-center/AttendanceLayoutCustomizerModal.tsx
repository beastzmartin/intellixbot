'use client';

import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  DashboardWidgetPlacement,
  dashboardsApi,
  ResolvedLayoutResponse,
} from '@/lib/api/dashboards.api';

interface Props {
  workspaceId: string;
  open: boolean;
  layout: ResolvedLayoutResponse | null;
  onClose: () => void;
  onLayoutUpdated: (next: ResolvedLayoutResponse) => void;
}

const SIZE_OPTIONS: Array<{ colSpan: 4 | 6 | 8 | 12; size: 'COMPACT' | 'STANDARD' | 'WIDE' | 'FULL'; label: string }> = [
  { colSpan: 4, size: 'COMPACT', label: '1/3 width' },
  { colSpan: 6, size: 'STANDARD', label: '1/2 width' },
  { colSpan: 8, size: 'WIDE', label: '2/3 width' },
  { colSpan: 12, size: 'FULL', label: 'Full width' },
];

export function AttendanceLayoutCustomizerModal({
  workspaceId,
  open,
  layout,
  onClose,
  onLayoutUpdated,
}: Props) {
  const [draft, setDraft] = useState<DashboardWidgetPlacement[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && layout) {
      setDraft([...layout.widgets].sort((a, b) => a.rowOrder - b.rowOrder));
      setError(null);
    }
  }, [open, layout]);

  if (!layout) return null;

  const activeWidgetIds = new Set(draft.map((w) => w.widgetId));
  const addableWidgets = (layout.availableWidgets || []).filter((w) => !activeWidgetIds.has(w.id));

  const move = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= draft.length) return;
    const next = [...draft];
    const tmp = next[idx];
    next[idx] = next[target];
    next[target] = tmp;
    setDraft(next.map((w, i) => ({ ...w, rowOrder: i + 1 })));
  };

  const changeWidth = (idx: number, colSpan: 4 | 6 | 8 | 12) => {
    const match = SIZE_OPTIONS.find((s) => s.colSpan === colSpan) || SIZE_OPTIONS[3];
    setDraft((prev) =>
      prev.map((w, i) => (i === idx ? { ...w, colSpan: match.colSpan, size: match.size } : w)),
    );
  };

  const removeWidget = (idx: number) => {
    setDraft((prev) =>
      prev.filter((_, i) => i !== idx).map((w, i) => ({ ...w, rowOrder: i + 1 })),
    );
  };

  const addWidget = (widgetId: string) => {
    const desc = layout.availableWidgets.find((w) => w.id === widgetId);
    if (!desc) return;
    setDraft((prev) => [
      ...prev,
      {
        instanceId: `${desc.id}__custom_${Date.now()}`,
        widgetId: desc.id,
        title: desc.title,
        size: desc.defaultSize,
        colSpan: desc.defaultColSpan,
        rowOrder: prev.length + 1,
        config: {},
      },
    ]);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await dashboardsApi.saveLayout(workspaceId, {
        perspective: 'ATTENDANCE_COMMAND_CENTER',
        widgets: draft,
        expectedRevision: layout.revision,
      });
      onLayoutUpdated(saved);
      onClose();
    } catch (err: any) {
      if (err?.status === 409) {
        const latest = await dashboardsApi.getLayout(workspaceId, 'ATTENDANCE_COMMAND_CENTER').catch(() => null);
        if (latest) onLayoutUpdated(latest);
        setError('Layout changed in another tab or device. Latest layout loaded — apply your edits and save again.');
      } else {
        setError(err?.message || 'Failed to save customized layout.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setError(null);
    try {
      const reset = await dashboardsApi.resetLayout(workspaceId, 'ATTENDANCE_COMMAND_CENTER');
      onLayoutUpdated(reset);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to reset layout.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Customize Attendance Command Center"
      description="Reorder, resize, hide, or restore widgets authorized for your permissions."
      className="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        {error && (
          <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/25 text-destructive">
            {error}
          </div>
        )}

        <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
          {draft.map((item, idx) => {
            const desc = layout.availableWidgets.find((w) => w.id === item.widgetId);
            const minSpan = desc?.minColSpan ?? 4;
            const maxSpan = desc?.maxColSpan ?? 12;
            return (
              <div
                key={item.instanceId}
                className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-border bg-surface"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground truncate">{item.title || desc?.title || item.widgetId}</div>
                  {desc?.description && (
                    <div className="text-[11px] text-muted-foreground truncate">{desc.description}</div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <label htmlFor={`w-span-${item.instanceId}`} className="sr-only">Width</label>
                  <select
                    id={`w-span-${item.instanceId}`}
                    value={item.colSpan}
                    onChange={(e) => changeWidth(idx, Number(e.target.value) as 4 | 6 | 8 | 12)}
                    className="h-7 px-2 bg-background border border-border rounded text-foreground"
                  >
                    {SIZE_OPTIONS.filter((s) => s.colSpan >= minSpan && s.colSpan <= maxSpan).map((s) => (
                      <option key={s.colSpan} value={s.colSpan}>{s.label}</option>
                    ))}
                  </select>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={idx === 0}
                    onClick={() => move(idx, -1)}
                    aria-label="Move up"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={idx === draft.length - 1}
                    onClick={() => move(idx, 1)}
                    aria-label="Move down"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={draft.length <= 1}
                    onClick={() => removeWidget(idx)}
                    aria-label="Hide widget"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-destructive" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        {addableWidgets.length > 0 && (
          <div className="pt-2 border-t border-border space-y-2">
            <div className="font-medium text-muted-foreground">Available widgets</div>
            <div className="flex flex-wrap gap-1.5">
              {addableWidgets.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => addWidget(w.id)}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-border bg-background hover:bg-surface-hover text-foreground font-medium"
                >
                  <Plus className="w-3 h-3 text-primary" />
                  {w.title}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleReset} loading={saving}>
              <RotateCcw className="w-3.5 h-3.5" />
              Reset to role default
            </Button>
            <Badge variant="outline">Revision {layout.revision}</Badge>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleSave} loading={saving}>
              <Save className="w-3.5 h-3.5" />
              Save layout
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
