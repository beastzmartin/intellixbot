/**
 * Tells every mounted approval surface (inbox, tab badge, task section) that
 * server state moved, and drops the cached reads that depend on it.
 */

import {useEffect} from 'react';

import {invalidateScoped} from '../../api/scoped';
import type {ConfirmedScope} from '../workspaces/types';

const listeners = new Set<() => void>();

/** Reads a decision can change, including the linked task's. */
const AFFECTED = ['approvals', 'approval-detail', 'task-approval-summary', 'task-detail', 'task-readiness', 'tasks-query', 'inbox-tasks'];

export function approvalsChanged(scope: ConfirmedScope): void {
  for (const key of AFFECTED) {
    invalidateScoped([key], scope);
  }
  listeners.forEach(l => l());
}

export function useApprovalsChanged(listener: () => void): void {
  useEffect(() => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listener]);
}
