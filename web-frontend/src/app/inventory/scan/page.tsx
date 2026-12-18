'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Camera, CameraOff, ExternalLink, HelpCircle, Keyboard, Package, ScanLine, Warehouse } from 'lucide-react';
import { InventoryNav } from '@/components/inventory/InventoryNav';
import { PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { formatQty, inventoryOpsApi, type ScanCandidate, type ScanContext, type ScanResult } from '@/lib/api/inventory-ops.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

/**
 * Master Prompt 05 — universal scanner (web). Capture → server resolution → person chooses an action.
 * A scan never posts anything. Camera scanning uses the browser's own BarcodeDetector where it exists
 * (no extra library); everywhere else the field accepts typing and keyboard-wedge scanners.
 */

const CONTEXTS: Array<{ key: ScanContext; label: string }> = [
  { key: 'IDENTIFY', label: 'Identify' },
  { key: 'RECEIVE', label: 'Receiving' },
  { key: 'ISSUE', label: 'Issuing' },
  { key: 'MATERIAL_REQUEST', label: 'Requesting' },
  { key: 'COUNT', label: 'Counting' },
  { key: 'LOCATION_SELECT', label: 'Pick location' },
];

const ACTION_LABEL: Record<string, string> = {
  OPEN_ITEM: 'Open item',
  VIEW_STOCK: 'View stock',
  ADD_TO_RECEIPT: 'Add to receipt',
  ADD_TO_ISSUE: 'Add to issue',
  REQUEST_MATERIAL: 'Request material',
  PRINT_LABEL: 'Print label',
  OPEN_LOCATION: 'Open location',
  VIEW_LOCATION_STOCK: 'Stock here',
  SELECT_LOCATION: 'Use this location',
  OPEN_MATERIAL_REQUEST: 'Open request',
  OPEN_TRANSFER: 'Open transfer',
  RECEIVE_TRANSFER: 'Receive transfer',
  OPEN_TRANSACTION: 'Open transaction',
  OPEN_RESERVATION: 'Open reservation',
};

/** Where an action leads. Actions that would post stock open a form; nothing is posted from here. */
function actionHref(a: string, c: ScanCandidate): string | null {
  const itemKey = c.itemId || c.id;
  const preferredLoc = c.availability?.locations?.[0]?.locationId;
  const locParam = preferredLoc ? `&location=${encodeURIComponent(preferredLoc)}` : '';
  switch (a) {
    case 'OPEN_ITEM':
    case 'VIEW_STOCK':
      return `/inventory/stock?tab=overview&item=${encodeURIComponent(itemKey)}`;
    case 'ADD_TO_RECEIPT':
      return `/inventory/stock?tab=overview&op=receipt&item=${encodeURIComponent(itemKey)}${locParam}`;
    case 'ADD_TO_ISSUE':
      return `/inventory/stock?tab=overview&op=issue&item=${encodeURIComponent(itemKey)}${locParam}`;
    case 'OPEN_TRANSFER':
      return c.kind === 'TRANSFER'
        ? `/inventory/stock?tab=transfers&transferId=${encodeURIComponent(c.id)}`
        : `/inventory/stock?tab=transfers&newTransfer=1&item=${encodeURIComponent(itemKey)}`;
    case 'RECEIVE_TRANSFER':
      return `/inventory/stock?tab=transfers&transferId=${encodeURIComponent(c.id)}`;
    case 'OPEN_TRANSACTION':
      return `/inventory/stock?tab=ledger&tx=${encodeURIComponent(c.id)}`;
    case 'OPEN_RESERVATION':
      return `/inventory/stock?tab=reservations&reservationId=${encodeURIComponent(c.id)}`;
    case 'PRINT_LABEL':
      return c.kind === 'LOCATION' ? `/inventory/labels?location=${encodeURIComponent(c.id)}` : `/inventory/labels?item=${encodeURIComponent(itemKey)}`;
    case 'REQUEST_MATERIAL':
      return `/inventory/requests?new=1&item=${encodeURIComponent(itemKey)}`;
    case 'OPEN_MATERIAL_REQUEST':
      return `/inventory/requests?id=${encodeURIComponent(c.id)}`;
    case 'OPEN_LOCATION':
      return '/inventory/locations';
    case 'VIEW_LOCATION_STOCK':
    case 'SELECT_LOCATION':
      return `/inventory/stock?tab=overview&location=${encodeURIComponent(c.id)}`;
    default:
      return null;
  }
}

const KIND_ICON = { ITEM: Package, VARIANT: Package, LOCATION: Warehouse } as Record<string, typeof Package>;
/** The same code read again within this window is treated as one camera detection, not a new scan. */
const CAMERA_REPEAT_MS = 2500;

interface HistoryEntry {
  code: string;
  at: number;
  result: ScanResult | null;
  error?: string;
}

export default function ScanRoute() {
  return <ScanPage />;
}

function ScanPage() {
  const { activeWorkspaceId } = useWorkspace();
  const [context, setContext] = useState<ScanContext>('IDENTIFY');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastCamera = useRef<{ code: string; at: number } | null>(null);

  // History and selections belong to one workspace: clear them when it changes.
  useEffect(() => {
    abortRef.current?.abort();
    setHistory([]);
    setChosen(null);
    setCode('');
  }, [activeWorkspaceId]);

  const resolve = useCallback(
    async (raw: string, source: 'typed' | 'camera') => {
      const value = raw.trim();
      if (!value || !activeWorkspaceId) return;
      if (source === 'camera') {
        const last = lastCamera.current;
        if (last && last.code === value && Date.now() - last.at < CAMERA_REPEAT_MS) return; // same frame burst
        lastCamera.current = { code: value, at: Date.now() };
      }
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setBusy(true);
      setChosen(null);
      try {
        const result = await inventoryOpsApi.resolveScan(activeWorkspaceId, value, context, ac.signal);
        setHistory((h) => [{ code: value, at: Date.now(), result }, ...h].slice(0, 15));
        setAnnounce(summaryText(result));
        if (result.candidates.length === 1) setChosen(result.candidates[0].id);
      } catch (e: any) {
        if (ac.signal.aborted) return;
        const msg = e?.detail || e?.message || 'The server could not look this code up.';
        setHistory((h) => [{ code: value, at: Date.now(), result: null, error: msg }, ...h].slice(0, 15));
        setAnnounce(msg);
      } finally {
        if (!ac.signal.aborted) setBusy(false);
        setCode('');
        inputRef.current?.focus();
      }
    },
    [activeWorkspaceId, context],
  );

  const current = history[0];

  return (
    <PremiumPage width="max-w-5xl">
      <PageHero
        icon={ScanLine}
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Scan' }]}
        title="Scan"
        description="Scan or type a barcode, SKU, label, location code or document number. Scanning only finds things; you choose what happens next."
      />
      <InventoryNav />
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>

      <section className={cn(premiumCard, 'space-y-4 p-4 sm:p-5')}>
        <div role="radiogroup" aria-label="What are you scanning for?" className="flex flex-wrap gap-1.5">
          {CONTEXTS.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={context === c.key}
              onClick={() => setContext(c.key)}
              className={cn(
                'h-9 rounded-lg border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                context === c.key ? 'border-primary/30 bg-primary/10 text-primary-ink' : 'border-border text-muted-foreground hover:bg-muted',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        {context === 'COUNT' && <p className="text-xs text-muted-foreground">Counting mode never shows stock quantities, so counts stay blind.</p>}

        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void resolve(code, 'typed');
          }}
        >
          <label htmlFor="scan-code" className="sr-only">Code</label>
          <div className="relative flex-1">
            <Keyboard className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="scan-code"
              ref={inputRef}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              maxLength={256}
              inputMode="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Scan with a handheld scanner or type a code, then Enter"
              className="h-12 pl-9 text-base"
            />
          </div>
          <Button type="submit" size="lg" disabled={!code.trim() || busy} loading={busy}>
            Look up
          </Button>
        </form>

        <CameraScanner onCode={(c) => void resolve(c, 'camera')} />
      </section>

      {current && (
        <section aria-label="Scan result" className={cn(premiumCard, 'space-y-3 p-4 sm:p-5')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Scanned <span className="font-mono text-foreground">{current.code.length > 60 ? `${current.code.slice(0, 60)}…` : current.code}</span>
            </p>
            {current.result && <StatusPill tone={statusTone(current.result.status)}>{STATUS_TEXT[current.result.status]}</StatusPill>}
          </div>
          {current.error ? (
            <p role="alert" className="flex items-center gap-2 text-sm text-destructive-ink"><AlertCircle className="h-4 w-4" aria-hidden />{current.error}</p>
          ) : current.result ? (
            <ResultBody result={current.result} chosen={chosen} onChoose={setChosen} />
          ) : null}
        </section>
      )}

      {history.length > 1 && (
        <section aria-label="Recent scans" className={cn(premiumCard, 'p-4')}>
          <h2 className="mb-2 text-sm font-medium text-foreground">Recent scans in this workspace</h2>
          <ul className="divide-y divide-border text-sm">
            {history.slice(1).map((h) => (
              <li key={`${h.at}-${h.code}`} className="flex items-center justify-between gap-3 py-2">
                <span className="truncate font-mono text-xs">{h.code}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {h.error ? 'Error' : h.result ? `${STATUS_TEXT[h.result.status]}${h.result.candidates[0] ? ` · ${h.result.candidates[0].name}` : ''}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PremiumPage>
  );
}

const STATUS_TEXT: Record<ScanResult['status'], string> = {
  RESOLVED: 'Found',
  AMBIGUOUS: 'Several matches',
  UNKNOWN: 'Not found',
  INVALID: 'Not a valid code',
  EXTERNAL_URL: 'Web link',
};
const statusTone = (s: ScanResult['status']) => (s === 'RESOLVED' ? 'success' : s === 'AMBIGUOUS' || s === 'EXTERNAL_URL' ? 'warning' : 'neutral');

function summaryText(r: ScanResult) {
  if (r.status === 'RESOLVED') return `Found ${r.candidates[0].name}`;
  if (r.status === 'AMBIGUOUS') return `${r.candidates.length} matches. Choose one.`;
  return STATUS_TEXT[r.status];
}

function ResultBody({ result, chosen, onChoose }: { result: ScanResult; chosen: string | null; onChoose: (id: string) => void }) {
  if (result.status === 'EXTERNAL_URL') {
    return (
      <div className="flex items-start gap-2 text-sm">
        <ExternalLink className="mt-0.5 h-4 w-4 text-warning-ink" aria-hidden />
        <p>
          This code is a link{result.host ? ` to ${result.host}` : ''}, not an Intellix.Bot code. It was not opened or looked up. Open it yourself only if you trust where it came from.
        </p>
      </div>
    );
  }
  if (result.status === 'INVALID') return <p className="text-sm text-muted-foreground">This text is not a code the app can read ({(result.reason || '').toLowerCase().replace(/_/g, ' ')}).</p>;
  if (result.status === 'UNKNOWN') {
    return (
      <div className="flex items-start gap-2 text-sm">
        <HelpCircle className="mt-0.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <p>
          Nothing in this workspace that you can see uses this code. Nothing was created. You can{' '}
          <Link href="/inventory" className="text-primary-ink underline-offset-2 hover:underline">search the item catalog</Link> or add the code to an item there.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {result.status === 'AMBIGUOUS' && <p className="text-sm text-warning-ink">This code matches more than one thing. Choose the right one before doing anything with it.</p>}
      <ul className="space-y-2">
        {result.candidates.map((c) => (
          <CandidateCard key={`${c.kind}:${c.id}`} c={c} selected={chosen === c.id} selectable={result.candidates.length > 1} onSelect={() => onChoose(c.id)} />
        ))}
      </ul>
    </div>
  );
}

function CandidateCard({ c, selected, selectable, onSelect }: { c: ScanCandidate; selected: boolean; selectable: boolean; onSelect: () => void }) {
  const Icon = KIND_ICON[c.kind] || ScanLine;
  const archived = c.restrictions.includes('ARCHIVED');
  return (
    <li className={cn('rounded-xl border p-3', selected ? 'border-primary/40 bg-primary/[0.04]' : 'border-border')}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">{c.name}</p>
          <p className="text-xs text-muted-foreground">
            {c.kind.replace(/_/g, ' ').toLowerCase()} · <span className="font-mono">{c.code}</span> · matched by {c.matchedBy.replace(/_/g, ' ').toLowerCase()}
          </p>
          {archived && <p className="mt-1 text-xs font-medium text-warning-ink">Archived: it can be viewed but not used.</p>}
          {c.availability && (
            <p className="mt-1.5 text-sm">
              Available now: <span className="font-semibold tabular-nums">{formatQty(c.availability.available)} {c.availability.uom}</span>
              {c.availability.locations.length > 0 && (
                <span className="text-muted-foreground"> — {c.availability.locations.slice(0, 3).map((l) => `${formatQty(l.available)} at ${l.name}`).join(', ')}</span>
              )}
            </p>
          )}
        </div>
        {selectable && (
          <Button variant={selected ? 'primary' : 'outline'} size="sm" onClick={onSelect} aria-pressed={selected}>
            {selected ? 'Chosen' : 'Choose'}
          </Button>
        )}
      </div>
      {(!selectable || selected) && c.actions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {c.actions.map((a) => {
            const href = actionHref(a, c);
            return href ? (
              <Link key={a} href={href}>
                <Button variant="outline" size="sm">{ACTION_LABEL[a] || a}</Button>
              </Link>
            ) : (
              <Button key={a} variant="outline" size="sm" disabled title="Action requires mobile or is not supported for this record">
                {ACTION_LABEL[a] || a}
              </Button>
            );
          })}
        </div>
      )}
    </li>
  );
}

// ------------------------------------------------------------------ camera

type Detector = { detect: (src: CanvasImageSource) => Promise<Array<{ rawValue: string }>> };

/**
 * Camera scanning through the browser's built-in BarcodeDetector. Formats are those the browser
 * reports it supports, not a fixed promise. The camera starts only when the person asks.
 */
function CameraScanner({ onCode }: { onCode: (code: string) => void }) {
  const [supported, setSupported] = useState<string[] | null>(null);
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const BD = (globalThis as any).BarcodeDetector;
    if (!BD || !navigator.mediaDevices?.getUserMedia) {
      setSupported([]);
      return;
    }
    BD.getSupportedFormats()
      .then((f: string[]) => setSupported(f))
      .catch(() => setSupported([]));
  }, []);

  const stop = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setOn(false);
  }, []);

  useEffect(() => stop, [stop]);

  const start = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      setOn(true);
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();
      const detector: Detector = new (globalThis as any).BarcodeDetector({ formats: supported || undefined });
      timerRef.current = window.setInterval(async () => {
        if (video.readyState < 2) return;
        try {
          const found = await detector.detect(video);
          if (found[0]?.rawValue) onCode(found[0].rawValue);
        } catch {
          /* a frame that cannot be read is skipped */
        }
      }, 350);
    } catch (e: any) {
      stop();
      setError(e?.name === 'NotAllowedError' ? 'Camera access was refused. You can still type or use a handheld scanner.' : 'The camera could not be started on this device.');
    }
  };

  if (supported === null) return null;
  if (supported.length === 0) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <CameraOff className="h-4 w-4" aria-hidden />
        This browser cannot read barcodes from the camera. Type the code or use a handheld scanner; the Intellix.Bot mobile app will add camera scanning.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {!on ? (
        <Button variant="outline" onClick={start}>
          <Camera className="mr-1.5 h-4 w-4" aria-hidden /> Use camera
        </Button>
      ) : (
        <Button variant="outline" onClick={stop}>
          <CameraOff className="mr-1.5 h-4 w-4" aria-hidden /> Stop camera
        </Button>
      )}
      <div className={cn('relative overflow-hidden rounded-xl border border-border bg-black', on ? 'block' : 'hidden')}>
        <video ref={videoRef} muted playsInline className="mx-auto max-h-72 w-full object-contain" aria-label="Camera preview" />
        <div aria-hidden className="pointer-events-none absolute inset-x-[15%] inset-y-[25%] rounded-lg border-2 border-white/80" />
      </div>
      {error && <p role="alert" className="text-xs text-destructive-ink">{error}</p>}
      <p className="text-[11px] text-muted-foreground">Formats this browser reads: {supported.join(', ').replace(/_/g, ' ')}. Nothing is recorded or kept.</p>
    </div>
  );
}
