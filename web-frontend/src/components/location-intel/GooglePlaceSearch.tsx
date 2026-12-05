'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { locationApi } from '@/lib/location-intel/api';
import { inputCls } from './LocationShell';

export interface PickedPlace {
  placeId: string;
  name: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
}

const newSession = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}${Math.random().toString(36).slice(2)}`;

/**
 * Google place search for the places editor. Server-proxied (the server key never reaches the browser;
 * calls are counted and capped), one session token per search so suggestions + details bill as one
 * session. Offered only when Google is the workspace map, as the Google Maps Platform terms require.
 */
export function GooglePlaceSearch({ workspaceId, near, onPick }: { workspaceId: string; near?: { latitude: number; longitude: number } | null; onPick: (p: PickedPlace) => void }) {
  const [text, setText] = useState('');
  const [items, setItems] = useState<Array<{ placeId: string; primary: string; secondary: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef(newSession());
  const seq = useRef(0);

  useEffect(() => {
    const q = text.trim();
    if (q.length < 3) {
      setItems([]);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await locationApi.googleAutocomplete(workspaceId, q, session.current, near);
        if (n === seq.current) {
          setItems(r.suggestions);
          setError(null);
        }
      } catch (e: any) {
        if (n === seq.current) setError(e?.detail || e?.message || 'Search failed.');
      } finally {
        if (n === seq.current) setBusy(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [text, workspaceId, near]);

  const pick = async (placeId: string) => {
    setBusy(true);
    try {
      const d = await locationApi.googleDetails(workspaceId, placeId, session.current);
      onPick({ placeId: d.placeId, name: d.name, address: d.address, latitude: d.latitude, longitude: d.longitude });
      setItems([]);
      setText('');
      session.current = newSession();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Google did not return this place.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search Google Maps" aria-label="Search Google Maps for a place" className={cn(inputCls, 'w-full pl-8')} />
        {busy && <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" strokeWidth={1.5} />}
      </div>
      {items.length > 0 && (
        <ul className="rounded-lg border border-border bg-surface divide-y divide-border overflow-hidden" role="listbox" aria-label="Google suggestions">
          {items.map((s) => (
            <li key={s.placeId}>
              <button type="button" role="option" aria-selected={false} onClick={() => pick(s.placeId)} className="w-full text-left px-3 py-2 hover:bg-surface-hover transition-colors">
                <span className="block text-[13px] text-foreground truncate">{s.primary}</span>
                {s.secondary && <span className="block text-xs text-muted-foreground truncate">{s.secondary}</span>}
              </button>
            </li>
          ))}
          <li className="px-3 py-1.5 text-[11px] text-muted-foreground text-right">Powered by Google</li>
        </ul>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
