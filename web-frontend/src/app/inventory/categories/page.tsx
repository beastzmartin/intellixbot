'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, FolderTree, Plus } from 'lucide-react';
import { InventoryNav } from '@/components/inventory/InventoryNav';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState, PageHero, PremiumPage, premiumCard } from '@/components/premium/kit';
import { resourcesApi, type InventoryCategory } from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function InventoryCategoriesPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canManage = Boolean(activeWorkspace?.isOwner) || hasPermission('inventory.categories.manage');

  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [parentId, setParentId] = useState('');
  const [saving, setSaving] = useState(false);

  const loadCategories = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const list = await resourcesApi.listCategories(activeWorkspaceId);
      setCategories(list);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load categories.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await resourcesApi.createCategory(activeWorkspaceId, {
        name: name.trim(),
        code: code.trim() || undefined,
        parentId: parentId || undefined,
      });
      setModalOpen(false);
      setName('');
      setCode('');
      setParentId('');
      await loadCategories();
      setStatusMsg({ type: 'success', text: 'Category created.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to create category.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <PremiumPage>
        <PageHero
          icon={FolderTree}
          tone="primary"
          crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Categories' }]}
          title="Inventory Categories Hierarchy"
          description="Organize catalog items in cycle-safe nested categories with optional default classification and tracking rules."
          actions={
            canManage ? (
              <Button size="sm" onClick={() => setModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>New Category</span>
              </Button>
            ) : undefined
          }
        />
        <InventoryNav />

        {statusMsg && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              statusMsg.type === 'success'
                ? 'border-success/25 bg-success/10 text-success-ink'
                : 'border-destructive/25 bg-destructive/10 text-destructive-ink'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        <div className={`${premiumCard} p-5`}>
          {loading ? (
            <Skeleton className="h-48 rounded-xl" />
          ) : categories.length === 0 ? (
            <EmptyState icon={FolderTree} title="No categories yet" description="Create nested categories to structure your catalog." />
          ) : (
            <div className="space-y-2">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  style={{ marginLeft: `${Math.min(cat.depth, 5) * 16}px` }}
                  className="rounded-xl border border-border bg-background px-4 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <span>{cat.name}</span>
                      {cat.code && <Badge variant="outline">{cat.code}</Badge>}
                      <Badge variant="secondary">Depth {cat.depth}</Badge>
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      {cat.itemCount ?? 0} item(s) · {cat.childCount ?? 0} sub-categor{(cat.childCount ?? 0) === 1 ? 'y' : 'ies'}
                    </div>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Archive category ${cat.name}`}
                      onClick={async () => {
                        if (!activeWorkspaceId) return;
                        try {
                          await resourcesApi.archiveCategory(activeWorkspaceId, cat.id);
                          await loadCategories();
                          setStatusMsg({ type: 'success', text: `Category "${cat.name}" archived.` });
                        } catch (err: any) {
                          setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to archive category.' });
                        }
                      }}
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title="Create Category">
          <form onSubmit={handleCreate} className="space-y-3">
            <Input label="Category Name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Fasteners" />
            <Input label="Short Code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} placeholder="FST" />
            <div className="space-y-1.5">
              <label htmlFor="cat-parent" className="block text-xs font-medium text-foreground">Parent Category (optional)</label>
              <select
                id="cat-parent"
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
              >
                <option value="">Top-Level Category</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" loading={saving}>Create</Button>
            </div>
          </form>
        </Dialog>
      </PremiumPage>
  );
}
