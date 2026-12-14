'use client';

import React from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import type { UnresolvedPunches } from '@/lib/api/hr.api';
import { wallTimeOf } from '@/lib/attendance/wallTime';
import { Button } from '@/components/ui/Button';

/** Days on which the signed-in person still misses a punch. They state the real time; nothing is filled in for them. */
export function MissingPunchBanner({ data, onFix }: { data: UnresolvedPunches | null; onFix: (item: UnresolvedPunches['items'][number]) => void }) {
  if (!data || data.items.length === 0) return null;
  return (
    <ul className="space-y-2" aria-label="Missing punches">
      {data.items.map((item) => {
        const pending = Boolean(item.pendingRequestId);
        const since = wallTimeOf(item.checkInAt, data.timezone);
        return (
          <li
            key={item.recordId}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-sm ${
              pending ? 'border-border bg-surface' : 'border-warning/30 bg-warning/10'
            }`}
          >
            <span className="flex items-center gap-2 text-foreground">
              {pending ? <Clock className="h-4 w-4 text-muted-foreground" /> : <AlertTriangle className="h-4 w-4 text-warning" />}
              <span>
                <strong className="font-medium tabular-nums">{item.dateKey}</strong>:{' '}
                {pending
                  ? 'your correction is waiting for a decision.'
                  : item.missing === 'CHECK_IN'
                    ? 'the check-in is missing.'
                    : since
                      ? `checked in at ${since}, no check-out.`
                      : 'the check-out is missing.'}
                {!pending && item.blocksCheckIn && ' You can check in again after you send the correct time.'}
              </span>
            </span>
            {!pending && (
              <Button type="button" size="sm" variant="outline" onClick={() => onFix(item)}>
                Enter the time
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
