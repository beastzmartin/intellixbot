'use client';

import React, { useMemo, useState } from 'react';
import { Check, Plus, Search, Sliders, X } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type {
  DashboardWidgetPlacement,
  WidgetColSpan,
  WidgetRegistryDescriptor,
} from '@/lib/api/dashboards.api';
import { cn } from '@/lib/utils';

export function AddWidgetModal({
  isOpen,
  onClose,
  availableWidgets,
  currentWidgets,
  onAddWidget,
}: {
  isOpen: boolean;
  onClose: () => void;
  availableWidgets: WidgetRegistryDescriptor[];
  currentWidgets: DashboardWidgetPlacement[];
  onAddWidget: (widget: WidgetRegistryDescriptor) => void;
}) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  const addedCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of currentWidgets) {
      map.set(w.widgetId, (map.get(w.widgetId) || 0) + 1);
    }
    return map;
  }, [currentWidgets]);

  const categories = useMemo(() => {
    const cats = Array.from(new Set((availableWidgets || []).map((w) => w.category)));
    return ['ALL', ...cats];
  }, [availableWidgets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (availableWidgets || []).filter((w) => {
      if (selectedCategory !== 'ALL' && w.category !== selectedCategory) return false;
      if (q && !`${w.name} ${w.title} ${w.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [availableWidgets, search, selectedCategory]);

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Add Authorized Dashboard Widget"
      description="Only widgets permitted for your active role, modules, and workspace perspective are shown."
      className="max-w-3xl"
    >
      <div className="space-y-4">
        {/* Search + Category Pills */}
        <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
          <div className="relative flex-1">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search widgets by name or metric..."
              className="w-full h-9 rounded-xl border border-border bg-background pl-9 pr-3 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors',
                  selectedCategory === cat
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-background text-muted-foreground hover:text-foreground',
                )}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Widget Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[55vh] overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <div className="col-span-full py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
              No authorized widgets match this search.
            </div>
          ) : (
            filtered.map((w) => {
              const addedCount = addedCountMap.get(w.id) || 0;
              const disabled = addedCount > 0 && !w.allowMultiple;

              return (
                <div
                  key={w.id}
                  className="rounded-xl border border-border bg-background/70 p-3.5 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-foreground">{w.name}</p>
                      <Badge variant="secondary" className="text-[10px] shrink-0">
                        {w.category}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      {w.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60 text-[11px]">
                    <span className="text-muted-foreground">
                      Default: {w.defaultColSpan}/12 cols
                    </span>
                    <Button
                      size="sm"
                      variant={disabled ? 'outline' : 'primary'}
                      disabled={disabled}
                      onClick={() => onAddWidget(w)}
                      className="h-7 px-2.5 text-xs gap-1"
                    >
                      {disabled ? (
                        <>
                          <Check className="h-3 w-3" /> Added
                        </>
                      ) : (
                        <>
                          <Plus className="h-3 w-3" /> Add{addedCount > 0 ? ' Another' : ''}
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function ConfigureWidgetModal({
  isOpen,
  onClose,
  placement,
  descriptor,
  onSave,
}: {
  isOpen: boolean;
  onClose: () => void;
  placement: DashboardWidgetPlacement | null;
  descriptor: WidgetRegistryDescriptor | null;
  onSave: (updated: DashboardWidgetPlacement) => void;
}) {
  const [title, setTitle] = useState(placement?.title || descriptor?.title || '');
  const [colSpan, setColSpan] = useState<WidgetColSpan>(
    placement?.colSpan || descriptor?.defaultColSpan || 6,
  );
  const [config, setConfig] = useState<Record<string, any>>(placement?.config || {});

  React.useEffect(() => {
    if (placement && descriptor) {
      setTitle(placement.title || descriptor.title || '');
      setColSpan(placement.colSpan || descriptor.defaultColSpan || 6);
      setConfig(placement.config || {});
    }
  }, [placement, descriptor]);

  if (!isOpen || !placement || !descriptor) return null;

  const spanOptions: Array<{ span: WidgetColSpan; label: string }> = (
    [
      { span: 4 as const, label: 'Compact (1/3 Width)' },
      { span: 6 as const, label: 'Standard (1/2 Width)' },
      { span: 8 as const, label: 'Wide (2/3 Width)' },
      { span: 12 as const, label: 'Full Width' },
    ]
  ).filter((opt) => opt.span >= descriptor.minColSpan && opt.span <= descriptor.maxColSpan);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      ...placement,
      title: title.trim() || descriptor.title,
      colSpan,
      config,
    });
    onClose();
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={`Configure: ${descriptor.name}`}
      description="Customize widget title, responsive width, and display behavior."
      className="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div>
          <label className="block font-semibold text-foreground mb-1">Display Title</label>
          <input
            type="text"
            maxLength={60}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary"
          />
        </div>

        <div>
          <label className="block font-semibold text-foreground mb-1">Grid Size</label>
          <select
            value={colSpan}
            onChange={(e) => setColSpan(Number(e.target.value) as WidgetColSpan)}
            className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none"
          >
            {spanOptions.map((o) => (
              <option key={o.span} value={o.span}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        {(descriptor.configSchema?.fields || []).map((field) => (
          <div key={field.key}>
            <label className="block font-semibold text-foreground mb-1">{field.label}</label>
            {field.type === 'select' ? (
              <select
                value={config[field.key] ?? field.defaultValue}
                onChange={(e) => setConfig({ ...config, [field.key]: e.target.value })}
                className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none"
              >
                {(field.options || []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : field.type === 'number' ? (
              <input
                type="number"
                min={field.min ?? 1}
                max={field.max ?? 50}
                value={config[field.key] ?? field.defaultValue}
                onChange={(e) => setConfig({ ...config, [field.key]: Number(e.target.value) })}
                className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none"
              />
            ) : field.type === 'boolean' ? (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config[field.key] ?? field.defaultValue)}
                  onChange={(e) => setConfig({ ...config, [field.key]: e.target.checked })}
                />
                <span>Enable</span>
              </label>
            ) : (
              <input
                type="text"
                value={config[field.key] ?? field.defaultValue ?? ''}
                onChange={(e) => setConfig({ ...config, [field.key]: e.target.value })}
                className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none"
              />
            )}
          </div>
        ))}

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            <X className="h-3.5 w-3.5 mr-1" /> Cancel
          </Button>
          <Button type="submit" size="sm">
            <Sliders className="h-3.5 w-3.5 mr-1" /> Apply Changes
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
