'use client';

import { useEffect, useState } from 'react';
import { hrApi } from '@/lib/api/hr.api';

/** The timezone the server uses for attendance days. Null until it is known; callers must not submit times before that. */
export function useAttendanceTimezone(workspaceId: string | null | undefined): string | null {
  const [state, setState] = useState<{ workspaceId: string; timezone: string } | null>(null);
  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    hrApi
      .getAttendanceSettings(workspaceId)
      .then((s) => active && s.timezone && setState({ workspaceId, timezone: s.timezone }))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [workspaceId]);
  return state && state.workspaceId === workspaceId ? state.timezone : null;
}

export const TIMEZONE_NOT_LOADED = 'The workspace timezone is not loaded yet. Try again in a moment.';
