'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Boxes,
  Download,
  FolderTree,
  Package,
  Plus,
  QrCode,
  Scale,
  Search,
  Warehouse,
} from 'lucide-react';
import { InventoryNav } from '@/components/inventory/InventoryNav';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  EmptyState,
  PageHero,
  PremiumPage,
  StatCard,
  StatusPill,
  premiumCard,
} from '@/components/premium/kit';
import { triggerBrowserBlobDownload } from '@/lib/api/client';
import {
  resourcesApi,
  type InventoryCategory,
  type InventoryItem,
  type UnitOfMeasure,
} from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function InventoryCatalogPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canCreate = Boolean(activeWorkspace?.isOwner) || hasPermission('inventory.items.create');
  const canVariants = Boolean(activeWorkspace?.isOwner) || hasPermission('inventory.variants.manage');
  const canExport = Boolean(activeWorkspace?.isOwner) || hasPermission('inventory.export');

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [classification, setClassification] = useState('');
  const [scanCode, setScanCode] = useState('');
  const [scanResult, setScanResult] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newClassification, setNewClassification] = useState('STOCKABLE');
  const [newTrackingMode, setNewTrackingMode] = useState('NONE');
  const [newCategoryId, setNewCategoryId] = useState('');
  const [newBaseUomId, setNewBaseUomId] = useState('');
  const [newSku, setNewSku] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [newUnitCost, setNewUnitCost] = useState('');
  const [newSellingPrice, setNewSellingPrice] = useState('');
  const [newReorderPoint, setNewReorderPoint] = useState('');

  const [variantItem, setVariantItem] = useState<InventoryItem | null>(null);
  const [axisName, setAxisName] = useState('Size');
  const [axisValuesCsv, setAxisValuesCsv] = useState('S, M, L');
  const [variantPreview, setVariantPreview] = useState<any | null>(null);

  const [qrModalData, setQrModalData] = useState<any | null>(null);

  const loadMeta = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      const [cats, uomData] = await Promise.all([
        resourcesApi.listCategories(activeWorkspaceId).catch(() => []),
        resourcesApi.listUoms(activeWorkspaceId).catch(() => ({ uoms: [], conversions: [] })),
      ]);
      setCategories(cats);
      setUoms(uomData.uoms || []);
      if (uomData.uoms?.length && !newBaseUomId) {
        setNewBaseUomId(uomData.uoms[0].id);
      }
    } catch {}
  }, [activeWorkspaceId, newBaseUomId]);

  const loadItems = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const res = await resourcesApi.listItems(activeWorkspaceId, {
        search: search.trim() || undefined,
        categoryId: categoryId || undefined,
        classification: classification || undefined,
        limit: 50,
      });
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load inventory catalog.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, search, categoryId, classification]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const handleScanLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !scanCode.trim()) return;
    setStatusMsg(null);
    setScanResult(null);
    try {
      const match = await resourcesApi.lookupIdentifier(activeWorkspaceId, scanCode.trim());
      setScanResult(match);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'No matching SKU/barcode in this workspace.' });
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !newBaseUomId) {
      setStatusMsg({ type: 'error', text: 'Create or select a Base Unit of Measure first.' });
      return;
    }
    setCreating(true);
    setStatusMsg(null);
    try {
      await resourcesApi.createItem(activeWorkspaceId, {
        name: newName.trim(),
        classification: newClassification,
        trackingMode: newTrackingMode,
        categoryId: newCategoryId || undefined,
        baseUomId: newBaseUomId,
        sku: newSku.trim() || undefined,
        barcode: newBarcode.trim() || undefined,
        defaultUnitCost: newUnitCost.trim() || undefined,
        defaultSellingPrice: newSellingPrice.trim() || undefined,
        reorderPoint: newReorderPoint.trim() || undefined,
      });
      setCreateOpen(false);
      setNewName('');
      setNewSku('');
      setNewBarcode('');
      setNewUnitCost('');
      setNewSellingPrice('');
      setNewReorderPoint('');
      await loadItems();
      setStatusMsg({ type: 'success', text: 'Inventory catalog item created.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to create item.' });
    } finally {
      setCreating(false);
    }
  };

  const handleExport = async (format: 'csv' | 'xlsx') => {
    if (!activeWorkspaceId) return;
    try {
      const { blob, filename } = await resourcesApi.exportInventoryItems(activeWorkspaceId, format);
      triggerBrowserBlobDownload(blob, filename || `inventory-catalog.${format}`);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Export failed.' });
    }
  };

  const handleGenerateVariants = async (dryRun: boolean) => {
    if (!activeWorkspaceId || !variantItem) return;
    const vals = axisValuesCsv
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    if (!axisName.trim() || vals.length === 0) return;
    try {
      const res = await resourcesApi.generateVariants(activeWorkspaceId, variantItem.id, {
        axes: [{ name: axisName.trim(), values: vals }],
        dryRun,
        autoGenerateSkus: true,
      });
      if (dryRun) {
        setVariantPreview(res);
      } else {
        setVariantItem(null);
        setVariantPreview(null);
        await loadItems();
        setStatusMsg({ type: 'success', text: `Generated ${res.createdCount} variants with unique SKUs.` });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Variant generation failed.' });
    }
  };

  return (
    <PremiumPage>
        <PageHero
          icon={Package}
          tone="primary"
          title="Inventory Master Data Catalog"
          description="Items, variants, SKUs, barcodes and QR codes, categories and units. Quantities on hand are on the Stock tab."
          actions={
            <>
              <Link href="/inventory/categories">
                <Button variant="outline" size="sm">
                  <FolderTree className="h-3.5 w-3.5" />
                  <span>Categories</span>
                </Button>
              </Link>
              <Link href="/inventory/units">
                <Button variant="outline" size="sm">
                  <Scale className="h-3.5 w-3.5" />
                  <span>Units</span>
                </Button>
              </Link>
              <Link href="/inventory/locations">
                <Button variant="outline" size="sm">
                  <Warehouse className="h-3.5 w-3.5" />
                  <span>Locations</span>
                </Button>
              </Link>
              {canExport && (
                <Button variant="outline" size="sm" onClick={() => void handleExport('csv')}>
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </Button>
              )}
              {canCreate && (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Item</span>
                </Button>
              )}
            </>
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Catalog Items" value={total} icon={Package} tone="primary" />
          <StatCard label="Categories" value={categories.length} icon={FolderTree} tone="info" />
          <StatCard label="Units of Measure" value={uoms.length} icon={Scale} tone="neutral" />
        </div>

        <form onSubmit={handleScanLookup} className={`${premiumCard} p-4 flex flex-wrap items-center gap-3`}>
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <QrCode className="h-4 w-4 text-primary-ink" />
            <span>SKU / Barcode Scan Lookup</span>
          </div>
          <input
            aria-label="Scan or enter SKU or barcode"
            value={scanCode}
            onChange={(e) => setScanCode(e.target.value)}
            placeholder="Scan or type SKU / EAN / Barcode..."
            className="h-9 flex-1 min-w-[200px] rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
          />
          <Button type="submit" size="sm" variant="outline">Lookup</Button>
          {scanResult && (
            <Badge variant="success">
              Matched: {scanResult.item?.itemCode} — {scanResult.item?.name}
              {scanResult.variant ? ` (${scanResult.variant.variantCode})` : ''}
            </Badge>
          )}
        </form>

        <div className={`${premiumCard} p-4 space-y-4`}>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                aria-label="Search items"
                placeholder="Search item code, name, SKU..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 w-full rounded-lg border border-input-border bg-input pl-8 pr-3 text-xs text-foreground"
              />
            </div>
            <select
              aria-label="Filter category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="h-9 rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
            >
              <option value="">All Categories</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select
              aria-label="Filter classification"
              value={classification}
              onChange={(e) => setClassification(e.target.value)}
              className="h-9 rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
            >
              <option value="">All Classifications</option>
              <option value="STOCKABLE">Stockable</option>
              <option value="CONSUMABLE">Consumable</option>
              <option value="NON_STOCKABLE">Non-Stockable</option>
              <option value="SERVICE">Service</option>
              <option value="ASSET_TYPE">Asset Type</option>
            </select>
          </div>

          {loading ? (
            <Skeleton className="h-48 rounded-xl" />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No catalog items yet"
              description="Create master items with UOMs, SKUs, variants, and non-sensitive QR labels."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <caption className="sr-only">Inventory master data items</caption>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="py-2.5 pr-3 font-medium">Item Code</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Name</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Classification</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Base UOM</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">SKUs / Variants</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Master Tools</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {items.map((item) => (
                    <tr key={item.id} className="hover:bg-muted/30">
                      <td className="py-3 pr-3 font-mono text-[11px] text-muted-foreground">{item.itemCode}</td>
                      <td className="py-3 pr-3 font-medium text-foreground">
                        <div>{item.name}</div>
                        {item.category && <div className="text-[11px] text-muted-foreground">{item.category.name}</div>}
                      </td>
                      <td className="py-3 pr-3">
                        <StatusPill tone="info">{item.classification}</StatusPill>
                      </td>
                      <td className="py-3 pr-3">{item.baseUom?.symbol || item.baseUom?.code || '—'}</td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {(item.identifiers || []).slice(0, 2).map((ident) => (
                            <Badge key={ident.id} variant="outline">{ident.identifierType}: {ident.rawValue}</Badge>
                          ))}
                          {item.variants && item.variants.length > 0 && (
                            <Badge variant="secondary">{item.variants.length} variants</Badge>
                          )}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              if (!activeWorkspaceId) return;
                              const qr = await resourcesApi.getQrPayload(activeWorkspaceId, item.id);
                              setQrModalData(qr);
                            }}
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            <span>QR</span>
                          </Button>
                          {canVariants && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setVariantItem(item);
                                setVariantPreview(null);
                              }}
                            >
                              <Boxes className="h-3.5 w-3.5" />
                              <span>Variants</span>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="Create Inventory Item">
          <form onSubmit={handleCreateItem} className="space-y-3">
            <Input label="Item Name" required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Portland Cement 50kg" />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="item-class" className="block text-xs font-medium text-foreground">Classification</label>
                <select
                  id="item-class"
                  value={newClassification}
                  onChange={(e) => setNewClassification(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="STOCKABLE">Stockable</option>
                  <option value="CONSUMABLE">Consumable</option>
                  <option value="NON_STOCKABLE">Non-Stockable</option>
                  <option value="SERVICE">Service</option>
                  <option value="ASSET_TYPE">Asset Type</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="item-track" className="block text-xs font-medium text-foreground">Tracking Policy</label>
                <select
                  id="item-track"
                  value={newTrackingMode}
                  onChange={(e) => setNewTrackingMode(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="NONE">Standard</option>
                  <option value="BATCH">Batch Tracking (Master Prep)</option>
                  <option value="SERIAL">Serial Tracking (Master Prep)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="item-uom" className="block text-xs font-medium text-foreground">Base UOM *</label>
                <select
                  id="item-uom"
                  required
                  value={newBaseUomId}
                  onChange={(e) => setNewBaseUomId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="">Select unit...</option>
                  {uoms.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>)}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="item-cat" className="block text-xs font-medium text-foreground">Category</label>
                <select
                  id="item-cat"
                  value={newCategoryId}
                  onChange={(e) => setNewCategoryId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="">Uncategorized</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input label="SKU (optional)" value={newSku} onChange={(e) => setNewSku(e.target.value)} />
              <Input label="Barcode (optional)" value={newBarcode} onChange={(e) => setNewBarcode(e.target.value)} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Input label="Unit Cost" value={newUnitCost} onChange={(e) => setNewUnitCost(e.target.value)} placeholder="100.00" />
              <Input label="Selling Price" value={newSellingPrice} onChange={(e) => setNewSellingPrice(e.target.value)} placeholder="125.00" />
              <Input label="Reorder Point" value={newReorderPoint} onChange={(e) => setNewReorderPoint(e.target.value)} placeholder="10" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" loading={creating}>Create Item</Button>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={Boolean(variantItem)}
          onClose={() => setVariantItem(null)}
          title={`Variant Matrix — ${variantItem?.name || ''}`}
          description="Generate bounded SKU variants from attribute axes."
        >
          <div className="space-y-3">
            <Input label="Attribute Name" value={axisName} onChange={(e) => setAxisName(e.target.value)} placeholder="Size" />
            <Input label="Attribute Values (comma-separated)" value={axisValuesCsv} onChange={(e) => setAxisValuesCsv(e.target.value)} placeholder="S, M, L" />
            {variantPreview && (
              <div className="rounded-xl border border-border bg-background p-3 text-xs space-y-1">
                <div className="font-semibold text-foreground">
                  Preview: {variantPreview.newCount} new combination(s) of {variantPreview.totalCombinations}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(variantPreview.candidates || []).slice(0, 12).map((c: any) => (
                    <Badge key={c.attributeSignature} variant={c.alreadyExists ? 'secondary' : 'success'}>
                      {c.name}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => void handleGenerateVariants(true)}>Dry-Run Preview</Button>
              <Button size="sm" onClick={() => void handleGenerateVariants(false)}>Generate Variants</Button>
            </div>
          </div>
        </Dialog>

        <Dialog
          open={Boolean(qrModalData)}
          onClose={() => setQrModalData(null)}
          title="Non-Sensitive Item QR Payload"
          description="Compact payload omits PII, secrets, and commercial pricing."
        >
          <pre className="rounded-xl border border-border bg-muted/40 p-3 text-xs font-mono text-foreground overflow-x-auto">
            {JSON.stringify(qrModalData, null, 2)}
          </pre>
        </Dialog>
      </PremiumPage>
  );
}
