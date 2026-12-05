/**
 * Read-only billing bindings. Mobile never quotes, checks out, pays or
 * submits payment proof: app-store billing rules restrict buying digital
 * subscriptions in the app, so purchases stay on the web until the owner
 * records a different decision (NEXT_PARTS_MASTER_PROMPTS.md, Part 22).
 * `scopedRead` drops answers that arrive after a workspace switch.
 */

import type {ApiResult} from '../../api/client';
import {scopedRead} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

import {ModularBillingSchema, PlanBillingSchema, type ModularBilling, type PlanBilling} from './schemas';

export function loadPlanBilling(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<PlanBilling> | null> {
  return scopedRead(scope, apiPaths.workspaceBilling(scope.workspaceId), PlanBillingSchema, {signal});
}

export function loadModularBilling(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<ModularBilling> | null> {
  return scopedRead(scope, apiPaths.workspaceModularBilling(scope.workspaceId), ModularBillingSchema, {signal});
}
