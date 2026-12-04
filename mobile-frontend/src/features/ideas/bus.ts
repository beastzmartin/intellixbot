/** Mounted idea lists refetch after a change made on this device. */

import {useEffect} from 'react';

import {invalidateScoped} from '../../api/scoped';
import type {ConfirmedScope} from '../workspaces/types';

const listeners = new Set<() => void>();

export function ideasChanged(scope: ConfirmedScope): void {
  invalidateScoped(['ideas'], scope);
  listeners.forEach(l => l());
}

export function useIdeasChanged(listener: () => void): void {
  useEffect(() => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listener]);
}
