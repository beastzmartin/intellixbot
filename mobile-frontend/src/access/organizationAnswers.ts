/**
 * Records the server's answer to an organization-scoped read so the same
 * capability state drives the UI everywhere. Cleared on sign-out and
 * whenever the workspace context resets (grants may have changed).
 */

import type {CapabilityId, OrganizationAnswers} from './capabilities';
import {organizationAnswerKey} from './capabilities';

type Listener = () => void;

class OrganizationAnswerStore {
  private _answers = new Map<string, 'allowed' | 'denied'>();
  private _listeners = new Set<Listener>();

  get = (): OrganizationAnswers => this._answers;

  subscribe = (listener: Listener): (() => void) => {
    this._listeners.add(listener);
    return () => void this._listeners.delete(listener);
  };

  record(accountId: string, organizationId: string, id: CapabilityId, answer: 'allowed' | 'denied'): void {
    const key = organizationAnswerKey(accountId, organizationId, id);
    if (this._answers.get(key) === answer) {
      return;
    }
    this._answers = new Map(this._answers).set(key, answer);
    this._notify();
  }

  clear(): void {
    if (this._answers.size === 0) {
      return;
    }
    this._answers = new Map();
    this._notify();
  }

  private _notify(): void {
    for (const l of this._listeners) {
      l();
    }
  }
}

export const organizationAnswers = new OrganizationAnswerStore();
