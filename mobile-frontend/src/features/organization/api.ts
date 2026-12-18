/**
 * Organization hub (Mobile Part 6, B2/B3) over the existing organizations controller.
 * Reads: profile + counts (organization.read), workspaces (organization.read; the server hides private
 * workspaces the person is not in), members (organization.members.read). Member actions: suspend /
 * reactivate (organization.members.suspend), remove (organization.members.remove). Every action is
 * checked again by the server; owners are protected there. Phone numbers are never read into the app.
 */

import {z} from 'zod';

import {scopedRead, scopedWrite} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

type Signal = AbortSignal;

export const OrganizationProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  logoUrl: z.string().nullable().optional(),
  status: z.string(),
  owner: z.object({id: z.string(), displayName: z.string().nullable().optional()}).nullable().optional(),
  _count: z.object({members: z.number(), workspaces: z.number(), teams: z.number()}).partial().optional(),
});
export type OrganizationProfile = z.infer<typeof OrganizationProfileSchema>;

export const OrganizationWorkspacesSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    visibility: z.string().nullable().optional(),
    _count: z.object({members: z.number()}).partial().optional(),
  }),
);
export type OrganizationWorkspace = z.infer<typeof OrganizationWorkspacesSchema>[number];

/** Only the fields the app shows; phone numbers in the server answer are dropped by the schema. */
export const OrganizationMembersSchema = z.array(
  z.object({
    id: z.string(),
    userId: z.string(),
    joinedAt: z.string().nullable().optional(),
    suspendedAt: z.string().nullable().optional(),
    user: z.object({id: z.string(), displayName: z.string().nullable().optional(), avatarUrl: z.string().nullable().optional(), status: z.string().nullable().optional()}),
    role: z.object({id: z.string(), name: z.string(), key: z.string().nullable().optional()}).nullable().optional(),
  }),
);
export type OrganizationMember = z.infer<typeof OrganizationMembersSchema>[number];

const orgId = (scope: ConfirmedScope): string => {
  if (scope.organizationId == null) {
    throw new Error('This workspace is not part of an organization.');
  }
  return scope.organizationId;
};

export function fetchOrganization(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.organization(orgId(scope)), OrganizationProfileSchema, {signal});
}

export function fetchOrganizationWorkspaces(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.organizationWorkspaces(orgId(scope)), OrganizationWorkspacesSchema, {signal});
}

export function fetchOrganizationMembers(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.organizationMembers(orgId(scope)), OrganizationMembersSchema, {signal});
}

/** POST …/members/{membershipId}/suspend | reactivate (no body; the server protects the owner). */
export function setOrganizationMemberSuspended(scope: ConfirmedScope, membershipId: string, suspended: boolean) {
  return scopedWrite(scope, apiPaths.organizationMemberAction(orgId(scope), membershipId, suspended ? 'suspend' : 'reactivate'), z.unknown(), {
    method: 'POST',
  });
}

/** DELETE …/members/{membershipId}: ends organization membership; history and records are kept by the server. */
export function removeOrganizationMember(scope: ConfirmedScope, membershipId: string) {
  return scopedWrite(scope, apiPaths.organizationMember(orgId(scope), membershipId), z.unknown(), {method: 'DELETE'});
}
