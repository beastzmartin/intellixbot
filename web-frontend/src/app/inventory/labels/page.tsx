'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Printer, QrCode } from 'lucide-react';
import { InventoryNav } from '@/components/inventory/InventoryNav';
import { EmptyState, PageHero, PremiumPage, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { resourcesApi, type InventoryItem, type ResourceLocation } from '@/lib/api/resources.api';
import { buildQrSvgMarkup } from '@/lib/qr/renderQrSvg';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

/**
 * Master Prompt 05 — printable QR labels for items and locations. The QR holds only the label format
 * version, the workspace id, the resource id and its code: no names, prices, people or links.
 * Reprinting produces the same code because the ids never change. Codes are internal identifiers,
 * not registered commercial barcodes (GS1); existing manufacturer barcodes are left untouched.
 */

type Size = { key: string; label: string; widthMm: number; heightMm: number; qrMm: number };
const SIZES: Size[] = [
  { key: 'small', label: 'Small item label · 50 × 25 mm', widthMm: 50, heightMm: 25, qrMm: 21 },
  { key: 'asset', label: 'Tag · 70 × 35 mm', widthMm: 70, heightMm: 35, qrMm: 29 },
  { key: 'shelf', label: 'Shelf or bin · 100 × 50 mm', widthMm: 100, heightMm: 50, qrMm: 42 },
];

interface Label {
  key: string;
  title: string;
  code: string;
  payload: string;
  sub?: string;
}

export default function LabelsRoute() {
  return <LabelsPage />;
}

function LabelsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const params = useSearchParams();
  const [size, setSize] = useState<Size>(SIZES[0]);
  const [copies, setCopies] = useState(1);
  const [labels, setLabels] = useState<Label[]>([]);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<InventoryItem[]>([]);
  const [locations, setLocations] = useState<ResourceLocation[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLabels([]);
    if (!activeWorkspaceId) return;
    resourcesApi.listLocations(activeWorkspaceId).then(setLocations).catch(() => setLocations([]));
  }, [activeWorkspaceId]);

  const addItem = async (item: Pick<InventoryItem, 'id' | 'name' | 'itemCode'>) => {
    if (!activeWorkspaceId || labels.some((l) => l.key === `item:${item.id}`)) return;
    setError(null);
    try {
      const payload = await resourcesApi.getQrPayload(activeWorkspaceId, item.id);
      setLabels((ls) => [...ls, { key: `item:${item.id}`, title: item.name, code: item.itemCode, payload: JSON.stringify(payload) }]);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'This item cannot be labelled.');
    }
  };
  const addLocation = (l: ResourceLocation) => {
    if (!activeWorkspaceId || labels.some((x) => x.key === `loc:${l.id}`)) return;
    const payload = JSON.stringify({ v: 1, t: 'LOC', ws: activeWorkspaceId, locationId: l.id, code: l.code });
    setLabels((ls) => [...ls, { key: `loc:${l.id}`, title: l.name, code: l.code, payload, sub: l.locationType?.toLowerCase() }]);
  };

  // Deep links from the scanner: ?item= or ?location=
  useEffect(() => {
    if (!activeWorkspaceId) return;
    const itemId = params?.get('item');
    if (itemId) resourcesApi.getItem(activeWorkspaceId, itemId).then((i: any) => i && addItem(i)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceId, params]);
  useEffect(() => {
    const locId = params?.get('location');
    const l = locId ? locations.find((x) => x.id === locId) : null;
    if (l) addLocation(l);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locations, params]);

  useEffect(() => {
    if (!activeWorkspaceId || search.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      resourcesApi.listItems(activeWorkspaceId, { search: search.trim(), limit: 8 }).then((r) => setFound(r.items || [])).catch(() => setFound([]));
    }, 250);
    return () => clearTimeout(t);
  }, [activeWorkspaceId, search]);

  const printable = useMemo(() => labels.flatMap((l) => Array.from({ length: copies }, (_, i) => ({ ...l, copy: i }))), [labels, copies]);

  return (
    <PremiumPage width="max-w-6xl">
      <style>{`
        @media print {
          @page { margin: 6mm; }
          body * { visibility: hidden !important; }
          #label-sheet, #label-sheet * { visibility: visible !important; }
          #label-sheet { position: absolute; left: 0; top: 0; }
        }
      `}</style>
      <PageHero
        icon={QrCode}
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Labels' }]}
        title="Labels"
        description="Print QR labels for items, shelves, bins and warehouses. A label never carries prices or personal details, and reprinting gives the same code."
        actions={
          <Button onClick={() => window.print()} disabled={labels.length === 0}>
            <Printer className="mr-1.5 h-4 w-4" aria-hidden /> Print
          </Button>
        }
      />
      <InventoryNav />

      <section className={cn(premiumCard, 'grid gap-4 p-4 md:grid-cols-3')}>
        <div className="md:col-span-1">
          <label htmlFor="label-item-search" className="mb-1 block text-xs font-medium text-muted-foreground">Add items</label>
          <Input id="label-item-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Item name or code" />
          {found.length > 0 && (
            <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-border">
              {found.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                    onClick={() => {
                      void addItem(i);
                      setSearch('');
                      setFound([]);
                    }}
                  >
                    {i.name} <span className="text-xs text-muted-foreground">{i.itemCode}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Add a location</span>
          <select
            value=""
            onChange={(e) => {
              const l = locations.find((x) => x.id === e.target.value);
              if (l) addLocation(l);
            }}
            className="h-10 w-full rounded-lg border border-border bg-background px-3"
          >
            <option value="">Choose…</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
          </select>
        </label>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Label size</span>
            <select value={size.key} onChange={(e) => setSize(SIZES.find((s) => s.key === e.target.value) || SIZES[0])} className="h-10 w-full rounded-lg border border-border bg-background px-3">
              {SIZES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Copies</span>
            <Input type="number" min={1} max={50} value={copies} onChange={(e) => setCopies(Math.min(50, Math.max(1, Number(e.target.value) || 1)))} className="w-20" />
          </label>
        </div>
      </section>
      {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}

      {labels.length === 0 ? (
        <EmptyState icon={QrCode} title="No labels yet" description="Add items or locations above. The sheet prints at true size; use 100% scale in the print dialog." />
      ) : (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            {labels.map((l) => (
              <button key={l.key} type="button" onClick={() => setLabels((ls) => ls.filter((x) => x.key !== l.key))} className="rounded-full border border-border px-2.5 py-1 hover:bg-muted" aria-label={`Remove ${l.title}`}>
                {l.title} ×
              </button>
            ))}
          </div>
          <div className="overflow-auto rounded-xl border border-dashed border-border bg-white p-3">
            <div id="label-sheet" className="flex flex-wrap gap-[2mm]">
              {printable.map((l) => (
                <LabelCard key={`${l.key}:${l.copy}`} label={l} size={size} />
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Before printing a batch, print one label and scan it with the Scan page to check it reads. Direct printing to Bluetooth label printers is not supported.
          </p>
        </>
      )}
    </PremiumPage>
  );
}

function LabelCard({ label, size }: { label: Label; size: Size }) {
  // The SVG comes from our own encoder (numbers only); text is rendered by React.
  const svg = useMemo(
    () => buildQrSvgMarkup(label.payload, { quietZone: 4 }).replace(/ width="\d+" height="\d+"/, ' width="100%" height="100%"').replace('aria-label="Attendance QR Code"', `aria-label="QR code for ${label.code.replace(/"/g, '')}"`),
    [label.payload, label.code],
  );
  return (
    <div
      className="flex items-center gap-[2mm] overflow-hidden rounded-[1.5mm] border border-black/30 bg-white p-[1.5mm] text-black"
      style={{ width: `${size.widthMm}mm`, height: `${size.heightMm}mm`, breakInside: 'avoid' }}
    >
      <div style={{ width: `${size.qrMm}mm`, height: `${size.qrMm}mm` }} className="shrink-0" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="min-w-0 leading-tight">
        <p className="line-clamp-2 font-semibold" style={{ fontSize: `${Math.max(2.6, size.heightMm / 9)}mm` }}>{label.title}</p>
        <p className="mt-[0.8mm] font-mono" style={{ fontSize: `${Math.max(2.4, size.heightMm / 10)}mm` }}>{label.code}</p>
        {label.sub && <p className="text-black/60" style={{ fontSize: `${Math.max(2.2, size.heightMm / 12)}mm` }}>{label.sub}</p>}
      </div>
    </div>
  );
}
