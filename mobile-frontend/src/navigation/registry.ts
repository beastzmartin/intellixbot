/**
 * Typed tenant tab registration — the pattern Part 4 extends for Tasks/Projects.
 *
 * A tab is registered with the capabilities that make it available. The tab
 * bar, the route table and request eligibility all derive from the same
 * capability state (access/capabilities.ts), so a hidden tab can never be
 * navigated to and its screens never prefetch.
 *
 * Part 4: add a stack param list + `TasksTab` to TenantTabParamList, then add
 *   {name: 'TasksTab', title: 'Tasks', glyph: 'tasks', anyOf: ['tasks.read'], component: TasksStack}
 * here (and the capability to CAPABILITIES) when the real screens ship.
 */

import type React from 'react';

import type {CapabilityId, CapabilityState} from '../access/capabilities';
import type {GlyphName} from '../design/components/Glyph';

import type {TenantTabParamList} from './types';

export interface TenantTabDefinition {
  readonly name: keyof TenantTabParamList;
  readonly title: string;
  readonly glyph: GlyphName;
  /** null = always available inside a confirmed scope. Otherwise any one allowed capability. */
  readonly anyOf: ReadonlyArray<CapabilityId> | null;
  readonly component: React.ComponentType;
}

export function isTabAvailable(
  tab: Pick<TenantTabDefinition, 'anyOf'>,
  state: (id: CapabilityId) => CapabilityState,
): boolean {
  return tab.anyOf == null || tab.anyOf.some(id => state(id) === 'allowed');
}
