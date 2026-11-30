'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Filter, X, Plus } from 'lucide-react';
import { TaskStatus } from '@/lib/api/tasks.api';

export interface FilterCondition {
  id: string;
  field: 'priority' | 'statusCategory' | 'search';
  operator: 'equals' | 'contains';
  value: string;
}

interface FilterBuilderProps {
  statuses: TaskStatus[];
  onApplyFilters: (filters: FilterCondition[]) => void;
  activeFilters: FilterCondition[];
}

export function FilterBuilder({
  statuses,
  onApplyFilters,
  activeFilters,
}: FilterBuilderProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [filters, setFilters] = useState<FilterCondition[]>(activeFilters);

  const addCondition = () => {
    const newCond: FilterCondition = {
      id: Math.random().toString(36).substring(7),
      field: 'priority',
      operator: 'equals',
      value: 'HIGH',
    };
    const updated = [...filters, newCond];
    setFilters(updated);
    onApplyFilters(updated);
  };

  const removeCondition = (id: string) => {
    const updated = filters.filter((f) => f.id !== id);
    setFilters(updated);
    onApplyFilters(updated);
  };

  const updateCondition = (id: string, updates: Partial<FilterCondition>) => {
    const updated = filters.map((f) => (f.id === id ? { ...f, ...updates } : f));
    setFilters(updated);
    onApplyFilters(updated);
  };

  const clearAll = () => {
    setFilters([]);
    onApplyFilters([]);
    setIsOpen(false);
  };

  return (
    <div className="relative inline-block text-left">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setIsOpen(!isOpen)}
        className={`h-8 gap-1.5 text-xs ${filters.length > 0 ? 'border-primary text-primary bg-primary/5' : ''}`}
      >
        <Filter className="h-3.5 w-3.5" />
        Filter
        {filters.length > 0 && (
          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
            {filters.length}
          </span>
        )}
      </Button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 rounded-xl border border-border bg-card p-4 shadow-xl z-30 animate-in fade-in">
          <div className="flex items-center justify-between pb-2 border-b border-border">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Filter Tasks
            </span>
            {filters.length > 0 && (
              <button
                onClick={clearAll}
                className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
              >
                Clear all
              </button>
            )}
          </div>

          <div className="space-y-2 py-3">
            {filters.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-2">
                No active filters. Click add to filter tasks.
              </p>
            ) : (
              filters.map((cond) => (
                <div key={cond.id} className="flex items-center gap-1.5">
                  <select
                    value={cond.field}
                    onChange={(e) => updateCondition(cond.id, { field: e.target.value as any })}
                    className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground focus:outline-none"
                  >
                    <option value="priority">Priority</option>
                    <option value="statusCategory">Status Category</option>
                  </select>

                  <span className="text-[11px] text-muted-foreground">is</span>

                  {cond.field === 'priority' ? (
                    <select
                      value={cond.value}
                      onChange={(e) => updateCondition(cond.id, { value: e.target.value })}
                      className="h-7 flex-1 rounded border border-border bg-background px-1.5 text-xs text-foreground focus:outline-none"
                    >
                      <option value="URGENT">Urgent</option>
                      <option value="HIGH">High</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="LOW">Low</option>
                    </select>
                  ) : (
                    <select
                      value={cond.value}
                      onChange={(e) => updateCondition(cond.id, { value: e.target.value })}
                      className="h-7 flex-1 rounded border border-border bg-background px-1.5 text-xs text-foreground focus:outline-none"
                    >
                      <option value="NOT_STARTED">To Do</option>
                      <option value="ACTIVE">In Progress</option>
                      <option value="DONE">Done</option>
                    </select>
                  )}

                  <button
                    onClick={() => removeCondition(cond.id)}
                    className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="pt-2 border-t border-border flex items-center justify-between">
            <Button variant="ghost" size="sm" onClick={addCondition} className="h-7 text-xs gap-1">
              <Plus className="h-3 w-3" />
              Add Condition
            </Button>
            <Button size="sm" onClick={() => setIsOpen(false)} className="h-7 text-xs">
              Done
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
