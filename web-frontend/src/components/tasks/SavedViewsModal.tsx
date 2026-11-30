'use client';

import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Bookmark } from 'lucide-react';
import { tasksApi } from '@/lib/api/tasks.api';

interface SavedViewsModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  projectId?: string;
  currentViewType: string;
  filters?: any;
  sorting?: any;
  grouping?: any;
  visibleColumns?: string[];
  editingView?: any | null;
  onViewSaved: (saved?: any) => void;
}

export function SavedViewsModal({
  isOpen,
  onClose,
  workspaceId,
  projectId,
  currentViewType,
  filters,
  sorting,
  grouping,
  visibleColumns,
  editingView,
  onViewSaved,
}: SavedViewsModalProps) {
  const [name, setName] = useState('');
  const [shareScope, setShareScope] = useState<'PERSONAL' | 'WORKSPACE'>('PERSONAL');
  const [isDefault, setIsDefault] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (editingView) {
      setName(editingView.name || '');
      setShareScope(editingView.shareScope === 'WORKSPACE' ? 'WORKSPACE' : 'PERSONAL');
      setIsDefault(Boolean(editingView.isDefault));
      setIsPinned(Boolean(editingView.isPinned));
    } else {
      setName('');
      setShareScope('PERSONAL');
      setIsDefault(false);
      setIsPinned(false);
    }
    setError(null);
  }, [isOpen, editingView]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please provide a name for this view.');
      return;
    }

    try {
      setIsSubmitting(true);
      setError(null);
      const saved = editingView?.id
        ? await tasksApi.updateSavedView(editingView.id, {
            name: name.trim(),
            viewType: currentViewType.toUpperCase(),
            filters: filters || {},
            sorting: sorting || {},
            grouping: grouping || {},
            visibleColumns: visibleColumns || [],
            shareScope,
            isShared: shareScope === 'WORKSPACE',
            isDefault,
            isPinned,
          })
        : await tasksApi.createSavedView(workspaceId, {
            name: name.trim(),
            viewType: currentViewType.toUpperCase(),
            projectId: projectId || undefined,
            filters: filters || {},
            sorting: sorting || {},
            grouping: grouping || {},
            visibleColumns: visibleColumns || [],
            shareScope,
            isShared: shareScope === 'WORKSPACE',
            isDefault,
            isPinned,
          });
      onViewSaved(saved);
      onClose();
    } catch (err: any) {
      setError(err?.detail || err?.message || 'Failed to save view');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Bookmark className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle>{editingView ? 'Edit Saved View' : 'Save Custom View'}</DialogTitle>
              <p className="text-xs text-muted-foreground">
                Save current scope, filters, sort, grouping, and visible columns
              </p>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 py-2">
          {error && (
            <div className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
              {error}
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-foreground mb-1 block">View Name</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., My Urgent Sprint Queue"
              required
            />
          </div>

          <div className="space-y-2 pt-1 border-t border-border">
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={shareScope === 'WORKSPACE'}
                onChange={(e) => setShareScope(e.target.checked ? 'WORKSPACE' : 'PERSONAL')}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              Share this view with workspace members
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              Pin view to quick switcher bar
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              Set as my default view for this hub
            </label>
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={isSubmitting}>
              {editingView ? 'Update View' : 'Save View'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
