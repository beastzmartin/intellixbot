/**
 * Remembers the person's Tasks view and unfinished new-task text on this device.
 * Keys carry account + workspace, so one workspace never shows another's choices.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type {ConfirmedScope} from '../../workspaces/types';
import type {AdvancedCreateState} from '../editor/advanced/advancedCreate';

import {EMPTY_FILTERS, type GroupKey, type SortKey, type TaskFilters, type TaskLayout, type TaskScopeTab} from './logic';

export interface ViewPrefs {
  tab: TaskScopeTab;
  layout: TaskLayout;
  group: GroupKey;
  sort: SortKey;
  filters: TaskFilters;
}

export const DEFAULT_PREFS: ViewPrefs = {tab: 'mine', layout: 'list', group: 'status', sort: 'OVERDUE_FIRST', filters: EMPTY_FILTERS};

export interface NewTaskDraft {
  title: string;
  description: string;
  priority: string | null;
  dueDate: string | null;
  isAllDay: boolean;
  dueTimezone: string | null;
  projectId: string | null;
  taskListId: string | null;
  statusId: string | null;
  assigneeIds: string[];
  labelIds: string[];
  /** Full Create settings. The location site is never stored on the device. */
  advanced?: Partial<AdvancedCreateState>;
}

const key = (kind: 'view' | 'draft', scope: ConfirmedScope): string => `atmp.tasks.${kind}.${scope.accountId}.${scope.workspaceId}`;

async function read<T extends object>(k: string): Promise<Partial<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(k);
    const parsed: unknown = raw == null ? null : JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

async function write(k: string, value: object | null): Promise<void> {
  try {
    if (value == null) {
      await AsyncStorage.removeItem(k);
    } else {
      await AsyncStorage.setItem(k, JSON.stringify(value));
    }
  } catch {
    // A convenience only: losing it never blocks work.
  }
}

export async function loadViewPrefs(scope: ConfirmedScope): Promise<ViewPrefs> {
  const saved = await read<ViewPrefs>(key('view', scope));
  return {...DEFAULT_PREFS, ...saved, filters: {...EMPTY_FILTERS, ...saved?.filters}};
}

export function saveViewPrefs(scope: ConfirmedScope, prefs: ViewPrefs): Promise<void> {
  return write(key('view', scope), prefs);
}

export function loadDraft(scope: ConfirmedScope): Promise<Partial<NewTaskDraft> | null> {
  return read<NewTaskDraft>(key('draft', scope));
}

export function saveDraft(scope: ConfirmedScope, draft: NewTaskDraft | null): Promise<void> {
  return write(key('draft', scope), draft);
}
