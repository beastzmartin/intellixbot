/**
 * Runtime response schemas.
 *
 * openapi.json declares no response body for these operations, so each
 * schema below mirrors what the backend actually returns. The source file
 * for each shape is named next to it, and the README inventory lists them.
 * Parsing does three things:
 *  1. Rejects a response that does not match (it is treated as a failed request).
 *  2. Strips unknown fields (zod's default), so extra server fields such as an
 *     invitation's `tokenHash` never reach app state, caches or logs.
 *  3. Gives the rest of the app precise static types.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();
const date = z.string(); // ISO-8601 from JSON

// ---------------------------------------------------------------- shared

export const RoleRefSchema = z.object({id: str, name: str, key: nstr});
export type RoleRef = z.infer<typeof RoleRefSchema>;

export const UserRefSchema = z.object({
  id: str,
  displayName: nstr,
  avatarUrl: nstr,
});

export const MessageSchema = z.object({message: nstr}).passthrough();

// ---------------------------------------------------------------- public / auth
// backend/src/modules/saas/customer/portal.service.ts site()
export const PublicSiteSchema = z.object({
  appName: nstr,
  logoUrl: nstr,
  tagline: nstr,
  faviconUrl: nstr,
  primaryColor: nstr,
});
export type PublicSite = z.infer<typeof PublicSiteSchema>;

// backend/src/modules/auth/services/account-security.service.ts providers()
export const ProvidersSchema = z.object({
  password: z.boolean(),
  whatsappOtp: z.boolean(),
  emailOtp: z.boolean(),
  google: z.boolean(),
  registration: z.boolean().optional(),
  registrationEnabled: z.boolean().optional(),
});
export type Providers = z.infer<typeof ProvidersSchema>;

// backend/src/modules/auth/services/challenge.service.ts issue()
export const ChallengeSchema = z.object({
  challengeId: str,
  expiresIn: z.number(),
  resendAvailableIn: z.number(),
  deliveryChannel: z.enum(['email', 'whatsapp']).optional(),
  maskedIdentifier: nstr,
  maskedPhoneNumber: nstr,
  maskedEmail: nstr,
});
export type Challenge = z.infer<typeof ChallengeSchema>;

// backend/src/modules/auth/services/session.service.ts TokenPair
export const TokenPairSchema = z.object({
  accessToken: str,
  refreshToken: z.string().optional(),
  expiresInSeconds: z.number(),
});

// backend/src/modules/auth/controllers/google.controller.ts startNative()
export const GoogleNativeStartSchema = z.object({
  challengeToken: str,
  nonce: str,
  expiresIn: z.number(),
});
export type GoogleNativeStart = z.infer<typeof GoogleNativeStartSchema>;

// backend/src/modules/auth/controllers/auth.controller.ts refresh()
export const RefreshSchema = z.object({
  session: z.object({id: str}),
  user: z
    .object({
      id: str,
      phoneNumber: nstr.optional(),
      email: nstr.optional(),
      displayName: nstr.optional(),
    })
    .optional(),
  tokens: TokenPairSchema,
});
export type RefreshResponse = z.infer<typeof RefreshSchema>;

// backend/src/modules/auth/services/login.service.ts LoginSuccess / presentUser
export const LoginSuccessSchema = z.object({
  mfaRequired: z.literal(false).optional(),
  user: z.object({
    id: str,
    phoneNumber: nstr,
    email: nstr,
    displayName: nstr,
    onboardingCompleted: z.boolean().optional(),
  }),
  isNewUser: z.boolean().optional(),
  onboardingRequired: z.boolean().optional(),
  session: z.object({id: str}),
  tokens: TokenPairSchema,
});

export const LoginMfaSchema = z.object({
  mfaRequired: z.literal(true),
  mfaToken: str,
  mfaMethods: z.array(z.enum(['TOTP', 'RECOVERY_CODE'])),
  expiresIn: z.number(),
});

export const LoginPhoneGateSchema = z.object({
  phoneVerificationRequired: z.literal(true),
  phoneVerificationToken: str,
  maskedPhoneNumber: nstr,
  hasPhoneOnFile: z.boolean(),
  expiresIn: z.number(),
});

// backend/src/modules/auth/services/auth.service.ts RegistrationRequired
export const RegistrationRequiredSchema = z.object({
  registrationRequired: z.literal(true),
  maskedIdentifier: nstr,
});

// backend/src/modules/auth/services/google-oauth.service.ts GoogleLinkRequired
export const GoogleLinkRequiredSchema = z.object({
  kind: z.literal('LINK_REQUIRED'),
  linkToken: str,
  maskedEmail: str,
  maskedPhoneNumber: nstr,
  displayName: nstr,
  availableMethods: z.array(z.enum(['PASSWORD', 'WHATSAPP_OTP', 'EMAIL_OTP'])),
  hasMfa: z.boolean(),
});

export const GoogleRegisterSchema = z.object({kind: z.literal('REGISTER')});

// backend/src/modules/onboarding/services/onboarding.service.ts present()/finished()
export const OnboardingStateSchema = z.object({
  required: z.boolean(),
  status: z.enum(['IN_PROGRESS', 'COMPLETED', 'NOT_APPLICABLE']),
  track: nstr,
  steps: z.array(str).optional(),
  currentStep: nstr,
  completedSteps: z.array(str).optional(),
  skippedSteps: z.array(str).optional(),
  redirectTo: nstr,
  workspaceId: nstr,
});
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;

// ---------------------------------------------------------------- context
// backend/src/modules/user-context/services/user-context.service.ts getContext()

export const ContextOrganizationSchema = z.object({
  id: str,
  name: str,
  slug: nstr,
  logoUrl: nstr,
  isOwner: z.boolean(),
  role: RoleRefSchema.nullable().optional(),
});
export type ContextOrganization = z.infer<typeof ContextOrganizationSchema>;

const NavMetaSchema = z
  .object({
    attendanceAvailable: z.boolean().optional(),
    hrmsAvailable: z.boolean().optional(),
    workplaceAvailable: z.boolean().optional(),
    workplaceFeatures: z.record(z.string(), z.boolean()).optional(),
    items: z.array(z.object({id: str})).optional(),
    groups: z
      .array(z.object({key: str, items: z.array(z.object({id: str}))}))
      .optional(),
  })
  .nullable()
  .optional();

export const ContextWorkspaceSchema = z.object({
  id: str,
  name: str,
  slug: nstr,
  type: str,
  status: str,
  isOwner: z.boolean(),
  isPersonal: z.boolean(),
  memberType: nstr,
  memberCount: nnum,
  color: nstr,
  brandColor: nstr,
  logoUrl: nstr,
  enabledModules: z.array(str).optional(),
  memberModuleAccess: z.record(z.string(), z.boolean()).nullable().optional(),
  timezone: nstr,
  access: nstr,
  signInRequirements: z.array(z.unknown()).optional(),
  expiresAt: nstr,
  isPinned: z.boolean().optional(),
  organization: z.object({id: str, name: str, slug: nstr}).nullable().optional(),
  role: RoleRefSchema.nullable().optional(),
});
export type ContextWorkspace = z.infer<typeof ContextWorkspaceSchema>;

export const PendingInvitationSchema = z.object({
  id: str,
  status: str,
  invitationType: nstr,
  expiresAt: date,
  createdAt: nstr,
  recipientEmail: nstr,
  recipientPhoneNumber: nstr,
  isReusableLink: z.boolean().optional(),
  organization: z.object({id: str, name: str, logoUrl: nstr}).nullable().optional(),
  workspace: z
    .object({id: str, name: str, color: nstr, logoUrl: nstr})
    .nullable()
    .optional(),
  role: RoleRefSchema.nullable().optional(),
  inviter: UserRefSchema.nullable().optional(),
});
export type PendingInvitation = z.infer<typeof PendingInvitationSchema>;

export const ModuleAvailabilitySchema = z.object({
  available: z.boolean(),
  workspaceEnabled: z.boolean(),
  planEntitled: z.boolean(),
  seatAssigned: z.boolean(),
  memberAllowed: z.boolean(),
  reasonCode: nstr,
});

export const AccessContractSchema = z.object({
  permissionRevision: z.number(),
  effectivePermissions: z.array(str),
  workplacePermissions: z.array(str).optional(),
  permissionScopes: z.record(z.string(), str).optional(),
  moduleAvailability: z.record(z.string(), ModuleAvailabilitySchema).optional(),
  myWorkplace: z
    .object({
      available: z.boolean(),
      features: z.record(z.string(), z.boolean()),
    })
    .nullable()
    .optional(),
  accessRestrictions: z
    .object({
      workspaceStatus: str.optional(),
      subscriptionAccess: str.optional(),
      isPersonal: z.boolean().optional(),
      isGuest: z.boolean().optional(),
      isClient: z.boolean().optional(),
      isArchived: z.boolean().optional(),
      scopedProjectIds: z.array(str).optional(),
      scopedTaskIds: z.array(str).optional(),
      unmetSignInRequirements: z.array(str).optional(),
      reasonCodes: z.array(str).optional(),
    })
    .nullable()
    .optional(),
  capabilityDenialReasons: z.record(z.string(), str).optional(),
});
export type AccessContract = z.infer<typeof AccessContractSchema>;

export const MeContextSchema = z.object({
  user: z
    .object({
      id: str,
      displayName: nstr,
      phoneNumber: nstr,
      email: nstr,
      avatarUrl: nstr,
      accountType: nstr,
      locale: nstr,
      timezone: nstr,
      timeFormat: z.enum(['12H', '24H']).nullable().optional(),
    })
    .nullable(),
  accountType: nstr,
  isExternalClientOnly: z.boolean().optional(),
  workspaceSystem: z.boolean().optional(),
  activeContext: z.object({
    activeWorkspaceId: nstr,
    lastActiveRestored: z.boolean().optional(),
    personalWorkspaceId: nstr,
    defaultWorkspaceId: nstr,
    lastActiveModule: nstr,
    permissionRevision: nnum,
  }),
  activePermissions: z.array(str),
  accessContract: AccessContractSchema.nullable().optional(),
  navigation: NavMetaSchema,
  organizations: z.array(ContextOrganizationSchema),
  workspaces: z.array(ContextWorkspaceSchema),
  pendingInvitationsCount: z.number().optional(),
  pendingInvitations: z.array(PendingInvitationSchema),
});
export type MeContext = z.infer<typeof MeContextSchema>;

// user-context.service.ts switchWorkspace()
export const SwitchWorkspaceSchema = z.object({
  success: z.literal(true),
  activeWorkspaceId: str,
  activeModule: nstr,
  workspace: z.object({
    id: str,
    name: str,
    type: str,
    status: str,
    isOwner: z.boolean(),
    isPersonal: z.boolean(),
    memberType: nstr,
    enabledModules: z.array(str).optional(),
    memberModuleAccess: z.record(z.string(), z.boolean()).nullable().optional(),
    role: RoleRefSchema.nullable().optional(),
    organization: z.object({id: str, name: str, slug: nstr}).nullable().optional(),
  }),
  effectivePermissions: z.array(str),
  accessContract: AccessContractSchema.nullable().optional(),
  navigation: NavMetaSchema,
});
export type SwitchWorkspaceResponse = z.infer<typeof SwitchWorkspaceSchema>;

// ---------------------------------------------------------------- directory
// backend/src/modules/people/services/people-directory.service.ts list()/detail()
export const PersonRowSchema = z.object({
  kind: z.enum(['MEMBER', 'CLIENT', 'INVITATION']),
  id: str,
  userId: nstr,
  name: str,
  avatarUrl: nstr,
  email: nstr,
  phoneNumber: nstr,
  memberType: nstr,
  state: str,
  designation: nstr,
  role: RoleRefSchema.nullable().optional(),
  isOwner: z.boolean().optional(),
});
export type PersonRow = z.infer<typeof PersonRowSchema>;

export const PeopleListSchema = z.object({
  items: z.array(PersonRowSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});
export type PeopleList = z.infer<typeof PeopleListSchema>;

export const PersonDetailSchema = PersonRowSchema.extend({
  employeeCode: nstr,
  joinedAt: nstr,
  reportingManager: UserRefSchema.nullable().optional(),
  departments: z
    .array(z.object({id: str, name: str, color: nstr, role: nstr}))
    .optional(),
  projects: z.array(z.object({id: str, name: str, role: nstr})).optional(),
  tasks: z.object({total: z.number()}).optional(),
});
export type PersonDetail = z.infer<typeof PersonDetailSchema>;

// backend/src/modules/departments/services/departments.service.ts
/** Task counts the departments API returns with each department (list and detail). */
export const DepartmentTaskStatsSchema = z
  .object({
    totalTasks: z.number().optional(),
    pendingTasks: z.number().optional(),
    completedTasks: z.number().optional(),
    overdueTasks: z.number().optional(),
    progressPercentage: z.number().optional(),
  })
  .passthrough();
export type DepartmentTaskStats = z.infer<typeof DepartmentTaskStatsSchema>;

export const DepartmentCardSchema = z.object({
  id: str,
  name: str,
  code: nstr,
  description: nstr,
  color: nstr,
  status: str,
  manager: UserRefSchema.nullable().optional(),
  parentDepartment: z.object({id: str, name: str}).nullable().optional(),
  totalMembers: z.number().optional(),
  taskStats: DepartmentTaskStatsSchema.optional(),
});
export type DepartmentCard = z.infer<typeof DepartmentCardSchema>;

export const DepartmentsListSchema = z.object({
  data: z.array(DepartmentCardSchema),
  meta: z.object({total: z.number(), limit: z.number(), offset: z.number()}),
});

export const DepartmentDetailSchema = z.object({
  id: str,
  name: str,
  code: nstr,
  description: nstr,
  status: str,
  workspaceId: str,
  manager: UserRefSchema.nullable().optional(),
  parentDepartment: z.object({id: str, name: str}).nullable().optional(),
  childDepartments: z.array(z.object({id: str, name: str})).optional(),
  _count: z.object({members: z.number()}).optional(),
  taskStats: DepartmentTaskStatsSchema.optional(),
});
export type DepartmentDetail = z.infer<typeof DepartmentDetailSchema>;

export const DepartmentMembersSchema = z.array(
  z.object({
    userId: str,
    departmentRole: nstr,
    designation: nstr,
    user: z.object({id: str, displayName: nstr, avatarUrl: nstr}),
  }),
);
export type DepartmentMember = z.infer<typeof DepartmentMembersSchema>[number];

// backend/src/modules/teams/services/teams.service.ts
export const TeamSchema = z.object({
  id: str,
  name: str,
  description: nstr,
  status: str,
  organizationId: str,
  color: nstr,
  _count: z.object({members: z.number()}).optional(),
});
export type Team = z.infer<typeof TeamSchema>;
export const TeamsListSchema = z.array(TeamSchema);

export const TeamDetailSchema = TeamSchema.extend({
  members: z
    .array(
      z.object({
        id: str,
        role: nstr,
        user: z.object({id: str, displayName: nstr, avatarUrl: nstr}),
      }),
    )
    .optional(),
});
export type TeamDetail = z.infer<typeof TeamDetailSchema>;

// backend/src/modules/invitations/services/invitations.service.ts (workspace list)
export const SentInvitationSchema = z.object({
  id: str,
  status: str,
  invitationType: nstr,
  fullName: nstr,
  recipientEmail: nstr,
  recipientPhoneNumber: nstr,
  expiresAt: date,
  createdAt: nstr,
  isReusableLink: z.boolean().optional(),
  deliveryStatus: nstr,
  role: RoleRefSchema.nullable().optional(),
});
export type SentInvitation = z.infer<typeof SentInvitationSchema>;
export const SentInvitationsSchema = z.array(SentInvitationSchema);
export const PendingInvitationsSchema = z.array(PendingInvitationSchema);

// invitations.service.ts createInvitation() — shareToken / inviteUrl are deliberately not parsed (stripped).
export const CreatedInvitationSchema = z.object({
  invitation: z.object({
    id: str,
    status: str,
    deliveryStatus: nstr,
    expiresAt: date,
  }),
  deliveryNote: nstr,
});
export type CreatedInvitation = z.infer<typeof CreatedInvitationSchema>;

export const InvitationActionSchema = z.object({}).passthrough();

// backend/src/modules/rbac (workspace roles)
export const WorkspaceRolesSchema = z.array(RoleRefSchema.extend({isSystemRole: z.boolean().optional()}));

// ---------------------------------------------------------------- account
// backend/src/modules/auth/services/account-security.service.ts overview()/recentAuth()
export const ReauthOptionSchema = z.object({
  type: z.enum(['TOTP', 'PASSWORD', 'OTP']),
  channel: z.enum(['WHATSAPP', 'EMAIL']).optional(),
  masked: nstr,
});
export type ReauthOption = z.infer<typeof ReauthOptionSchema>;

export const RecentAuthSchema = z.object({
  satisfied: z.boolean(),
  expiresAt: nstr,
  options: z.array(ReauthOptionSchema),
});
export type RecentAuth = z.infer<typeof RecentAuthSchema>;

export const AccountSecuritySchema = z.object({
  identities: z.object({
    email: z.object({value: nstr, verified: z.boolean()}),
    phone: z.object({value: nstr, verified: z.boolean(), required: z.boolean().optional()}),
  }),
  methods: z.array(
    z.object({
      method: str,
      configured: z.boolean(),
      availableOnServer: z.boolean(),
      enabled: z.boolean().optional(),
      usable: z.boolean().optional(),
    }),
  ),
  password: z.object({set: z.boolean(), changedAt: nstr}),
  providers: z
    .object({
      whatsappOtp: z.boolean().optional(),
      emailOtp: z.boolean().optional(),
      passwordPolicy: z
        .object({minLength: z.number(), maxLength: z.number(), requireUppercase: z.boolean(), requireNumber: z.boolean(), requireSpecial: z.boolean()})
        .optional(),
    })
    .optional(),
  google: z.object({connected: z.boolean(), email: nstr, configuredOnServer: z.boolean()}),
  mfa: z.object({
    enabled: z.boolean(),
    enabledAt: nstr,
    recoveryCodesRemaining: z.number(),
  }),
  recentAuth: RecentAuthSchema,
});
export type AccountSecurity = z.infer<typeof AccountSecuritySchema>;

// backend/src/modules/auth/services/session.service.ts listUserSessions()
export const SessionRowSchema = z.object({
  id: str,
  clientPlatform: nstr,
  browser: nstr,
  os: nstr,
  deviceName: nstr,
  ipAddress: nstr,
  createdAt: date,
  lastActivityAt: date,
  isCurrent: z.boolean(),
  authMethods: z.array(str).optional(),
  mfaVerified: z.boolean().optional(),
});
export type SessionRow = z.infer<typeof SessionRowSchema>;
export const SessionsSchema = z.array(SessionRowSchema);
