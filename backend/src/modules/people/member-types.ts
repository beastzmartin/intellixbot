/**
 * Workspace member types whose access is limited to what was selected for them (PHX-014).
 * One definition, so a type cannot be restricted in one check and treated as an employee in another.
 */

/** Guests and collaborators: work inside the app, on selected projects and tasks only. */
export const SCOPED_MEMBER_TYPES: readonly string[] = ['GUEST', 'PROJECT_COLLABORATOR'];

/** External clients: use the client portal, which applies its own visibility rules. Legacy spellings included. */
export const CLIENT_MEMBER_TYPES: readonly string[] = [
  'EXTERNAL_CLIENT',
  'CLIENT',
  'CLIENT_EXTERNAL',
];

export const RESTRICTED_MEMBER_TYPES: readonly string[] = [
  ...SCOPED_MEMBER_TYPES,
  ...CLIENT_MEMBER_TYPES,
];

export const isClientMemberType = (t?: string | null): boolean =>
  CLIENT_MEMBER_TYPES.includes((t || '').toUpperCase());

export const isScopedMemberType = (t?: string | null): boolean =>
  SCOPED_MEMBER_TYPES.includes((t || '').toUpperCase());

export const isRestrictedMemberType = (t?: string | null): boolean =>
  RESTRICTED_MEMBER_TYPES.includes((t || '').toUpperCase());
