'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Plus, Scale } from 'lucide-react';
import { InventoryNav } from '@/components/inventory/InventoryNav';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState, PageHero, PremiumPage, premiumCard } from '@/components/premium/kit';
import { resourcesApi, type UnitConversion, type UnitOfMeasure } from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const DIMENSIONS = ['COUNT', 'WEIGHT', 'VOLUME', 'LENGTH', 'AREA', 'TIME', 'PACKAGING'] as const;

export default function UnitsOfMeasurePage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canManage = Boolean(activeWorkspace?.isOwner) || hasPermission('inventory.uom.manage');

  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);
  const [conversions, setConversions] = useState<UnitConversion[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [uomModalOpen, setUomModalOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [dimension, setDimension] = useState<UnitOfMeasure['dimension']>('COUNT');

  const [fromUomId, setFromUomId] = useState('');
  const [toUomId, setToUomId] = useState('');
  const [factor, setFactor] = useState('12');

  const [calcFrom, setCalcFrom] = useState('');
  const [calcTo, setCalcTo] = useState('');
  const [calcQty, setCalcQty] = useState('1');
  const [calcResult, setCalcResult] = useState<string | null>(null);

  const loadUoms = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const data = await resourcesApi.listUoms(activeWorkspaceId);
      setUoms(data.uoms || []);
      setConversions(data.conversions || []);
      if (data.uoms?.length >= 2) {
        setFromUomId((p) => p || data.uoms[0].id);
        setToUomId((p) => p || data.uoms[1].id);
        setCalcFrom((p) => p || data.uoms[0].id);
        setCalcTo((p) => p || data.uoms[1].id);
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load units.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void loadUoms();
  }, [loadUoms]);

  const handleCreateUom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setStatusMsg(null);
    try {
      await resourcesApi.createUom(activeWorkspaceId, {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        symbol: symbol.trim(),
        dimension,
      });
      setUomModalOpen(false);
      setCode('');
      setName('');
      setSymbol('');
      await loadUoms();
      setStatusMsg({ type: 'success', text: 'Unit created.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to create unit.' });
    }
  };

  const handleAddConversion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !fromUomId || !toUomId) return;
    setStatusMsg(null);
    try {
      await resourcesApi.upsertUomConversion(activeWorkspaceId, { fromUomId, toUomId, factor });
      await loadUoms();
      setStatusMsg({ type: 'success', text: 'Decimal conversion rule saved.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Conversion rejected (check same-dimension rule).' });
    }
  };

  const handleConvertTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !calcFrom || !calcTo) return;
    setStatusMsg(null);
    setCalcResult(null);
    try {
      const res = await resourcesApi.convertUomQuantity(activeWorkspaceId, {
        fromUomId: calcFrom,
        toUomId: calcTo,
        quantity: calcQty,
      });
      setCalcResult(`${res.quantity} ${res.fromUomCode} = ${res.convertedQuantity} ${res.toUomCode} (factor ${res.factorUsed})`);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to convert quantity.' });
    }
  };

  return (
    <PremiumPage>
        <PageHero
          icon={Scale}
          tone="primary"
          crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Units of Measure' }]}
          title="Units of Measure &amp; Exact Decimal Conversions"
          description="Dimensional UOM registry with exact fixed-point arithmetic conversions (rejecting incompatible dimensions)."
          actions={
            canManage ? (
              <Button size="sm" onClick={() => setUomModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>New Unit</span>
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

        {loading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className={`${premiumCard} p-5 space-y-3 lg:col-span-6`}>
              <h2 className="text-sm font-semibold text-foreground">Workspace Units ({uoms.length})</h2>
              {uoms.length === 0 ? (
                <EmptyState icon={Scale} title="No units defined" description="Create units like PCS, BOX, KG, LTR." />
              ) : (
                <div className="space-y-2">
                  {uoms.map((u) => (
                    <div key={u.id} className="rounded-xl border border-border bg-background px-3.5 py-2.5 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-foreground">{u.code}</span>
                        <span className="text-foreground">{u.name}</span>
                        <Badge variant="outline">{u.symbol}</Badge>
                      </div>
                      <Badge variant="secondary">{u.dimension}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-6 lg:col-span-6">
              {canManage && uoms.length >= 2 && (
                <form onSubmit={handleAddConversion} className={`${premiumCard} p-5 space-y-3`}>
                  <h2 className="text-sm font-semibold text-foreground">Define Conversion (1 From = factor &times; To)</h2>
                  <div className="grid grid-cols-3 gap-2">
                    <select aria-label="From UOM" value={fromUomId} onChange={(e) => setFromUomId(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2 text-xs text-foreground">
                      {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                    </select>
                    <select aria-label="To UOM" value={toUomId} onChange={(e) => setToUomId(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2 text-xs text-foreground">
                      {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                    </select>
                    <Input aria-label="Conversion factor" value={factor} onChange={(e) => setFactor(e.target.value)} placeholder="12" />
                  </div>
                  <Button type="submit" size="sm">Save Conversion</Button>
                </form>
              )}

              <div className={`${premiumCard} p-5 space-y-3`}>
                <h2 className="text-sm font-semibold text-foreground">Active Conversion Rules ({conversions.length})</h2>
                <div className="space-y-2 text-xs">
                  {conversions.map((c) => (
                    <div key={c.id} className="rounded-xl border border-border bg-background px-3 py-2 flex items-center gap-2">
                      <span className="font-semibold text-foreground">1 {c.fromUom.code}</span>
                      <ArrowRight className="h-3 w-3 text-muted-foreground" />
                      <span className="font-semibold text-primary-ink">{c.factor} {c.toUom.code}</span>
                    </div>
                  ))}
                </div>

                {uoms.length >= 2 && (
                  <form onSubmit={handleConvertTest} className="border-t border-border/60 pt-3 space-y-2.5">
                    <div className="text-xs font-semibold text-foreground">Live Decimal Calculator</div>
                    <div className="grid grid-cols-3 gap-2">
                      <Input aria-label="Quantity" value={calcQty} onChange={(e) => setCalcQty(e.target.value)} />
                      <select aria-label="Convert from" value={calcFrom} onChange={(e) => setCalcFrom(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2 text-xs text-foreground">
                        {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                      </select>
                      <select aria-label="Convert to" value={calcTo} onChange={(e) => setCalcTo(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2 text-xs text-foreground">
                        {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                      </select>
                    </div>
                    <Button type="submit" size="sm" variant="outline">Convert</Button>
                    {calcResult && <div className="text-xs font-semibold text-success-ink">{calcResult}</div>}
                  </form>
                )}
              </div>
            </div>
          </div>
        )}

        <Dialog open={uomModalOpen} onClose={() => setUomModalOpen(false)} title="Create Unit of Measure">
          <form onSubmit={handleCreateUom} className="space-y-3">
            <Input label="Code" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="BOX" />
            <Input label="Name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Box" />
            <Input label="Symbol" required value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="box" />
            <div className="space-y-1.5">
              <label htmlFor="uom-dim" className="block text-xs font-medium text-foreground">Dimension</label>
              <select
                id="uom-dim"
                value={dimension}
                onChange={(e) => setDimension(e.target.value as any)}
                className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
              >
                {DIMENSIONS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setUomModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm">Create Unit</Button>
            </div>
          </form>
        </Dialog>
      </PremiumPage>
  );
}
