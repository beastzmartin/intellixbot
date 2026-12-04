/**
 * Repo unit 15 — onboarding wizard state (onboarding.service.ts present() /
 * finished()) and the getting-started checklist (checklist.service.ts get()).
 * Confirmed against an isolated live API before writing.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();

export const ONBOARDING_STEPS = ['WELCOME', 'WORKSPACE', 'BUSINESS', 'PROFILE', 'TEAM', 'FIRST_ACTION', 'SUCCESS'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export const TEAM_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'] as const;

const StepSchema = z.enum(ONBOARDING_STEPS);

export const WizardStateSchema = z.object({
  required: z.boolean(),
  status: z.enum(['IN_PROGRESS', 'COMPLETED', 'NOT_APPLICABLE']),
  track: z.enum(['OWNER', 'MEMBER', 'PERSONAL']).nullable().optional(),
  steps: z.array(StepSchema).optional(),
  currentStep: StepSchema.nullable().optional(),
  completedSteps: z.array(str).optional(),
  skippedSteps: z.array(str).optional(),
  draft: z.record(z.unknown()).optional(),
  profile: z.object({displayName: nstr, avatarUrl: nstr, timezone: nstr, termsAccepted: z.boolean().optional()}).optional(),
  workspace: z
    .object({id: str, name: str, type: nstr, businessName: nstr, industry: nstr, teamSize: nstr, timezone: nstr})
    .nullable()
    .optional(),
  invitations: z
    .array(
      z.object({
        id: str,
        workspace: z.object({id: str, name: str}).nullable().optional(),
        role: z.object({name: str}).nullable().optional(),
        inviter: z.object({displayName: nstr}).nullable().optional(),
        expiresAt: nstr,
      }).passthrough(),
    )
    .optional(),
  firstAction: z.object({type: str, id: str, title: nstr}).nullable().optional(),
  permissions: z
    .object({
      invite: z.boolean(),
      createDepartment: z.boolean(),
      createTask: z.boolean(),
      createProject: z.boolean(),
      createWorkspace: z.boolean(),
      updateWorkspace: z.boolean(),
    })
    .optional(),
  redirectTo: nstr,
  workspaceId: nstr,
});
export type WizardState = z.infer<typeof WizardStateSchema>;

export const ChecklistSchema = z.object({
  visible: z.boolean(),
  items: z.array(z.object({key: str, label: str, description: nstr, href: nstr, done: z.boolean()})),
  completed: z.number(),
  total: z.number(),
});
export type Checklist = z.infer<typeof ChecklistSchema>;
