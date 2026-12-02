import { apiClient, apiUploadWithProgress } from './client';

export type OnboardingStep = 'WELCOME' | 'WORKSPACE' | 'BUSINESS' | 'PROFILE' | 'TEAM' | 'FIRST_ACTION' | 'SUCCESS';
export type OnboardingTrack = 'OWNER' | 'MEMBER' | 'PERSONAL';

export interface OnboardingInvitation {
  id: string;
  workspace: { id: string; name: string; logoUrl: string | null };
  role: { key: string; name: string };
  inviter: string | null;
  message: string | null;
  expiresAt: string;
}

export interface OnboardingWorkspace {
  id: string;
  name: string;
  type: string;
  logoUrl: string | null;
  businessName: string | null;
  industry: string | null;
  teamSize: string | null;
  timezone: string;
}

export interface FirstAction {
  type: 'TASK' | 'PROJECT';
  id: string;
  title: string;
}

export interface ActiveOnboarding {
  required: true;
  status: 'IN_PROGRESS';
  track: OnboardingTrack;
  steps: OnboardingStep[];
  currentStep: OnboardingStep;
  completedSteps: OnboardingStep[];
  skippedSteps: OnboardingStep[];
  draft: Partial<Record<OnboardingStep, any>>;
  profile: { displayName: string | null; avatarUrl: string | null; timezone: string; termsAccepted: boolean };
  workspace: OnboardingWorkspace | null;
  membership: {
    role: { key: string; name: string };
    memberType: string;
    designation: string | null;
    inviter: string | null;
    departments: string[];
    accessExpiresAt: string | null;
    capabilities: string[];
  } | null;
  invitations: OnboardingInvitation[];
  firstAction: FirstAction | null;
  permissions: {
    invite: boolean;
    createDepartment: boolean;
    createTask: boolean;
    createProject: boolean;
    createWorkspace: boolean;
    updateWorkspace: boolean;
  };
}

export interface FinishedOnboarding {
  required: false;
  status: 'COMPLETED' | 'NOT_APPLICABLE';
  redirectTo: string;
  track?: OnboardingTrack | null;
  workspaceId?: string | null;
  firstAction?: FirstAction | null;
}

export type OnboardingState = ActiveOnboarding | FinishedOnboarding;

export interface ChecklistItem {
  key: string;
  label: string;
  description: string;
  href: string;
  done: boolean;
}

export interface GettingStartedChecklist {
  visible: boolean;
  items: ChecklistItem[];
  completed: number;
  total: number;
}

const post = (path: string, body: object = {}) =>
  apiClient<OnboardingState>(`/me/onboarding/${path}`, { method: 'POST', body: JSON.stringify(body) });

export const onboardingApi = {
  get: () => apiClient<OnboardingState>('/me/onboarding'),
  saveDraft: (draftStep: OnboardingStep, draft: object) =>
    apiClient<OnboardingState>('/me/onboarding', { method: 'PATCH', body: JSON.stringify({ draftStep, draft }) }),
  goTo: (currentStep: OnboardingStep) =>
    apiClient<OnboardingState>('/me/onboarding', { method: 'PATCH', body: JSON.stringify({ currentStep }) }),
  welcome: (b: { displayName?: string; timezone?: string; startOwn?: boolean }) => post('welcome', b),
  workspace: (name: string) => post('workspace', { name }),
  join: (b: { invitationId?: string; link?: string; displayName?: string; timezone?: string }) => post('join', b),
  business: (b: { businessName: string; industry?: string; teamSize?: string; timezone: string }) => post('business', b),
  profile: (b: { displayName: string; timezone: string }) => post('profile', b),
  team: () => post('team'),
  firstAction: (b: { type: 'TASK' | 'PROJECT'; title: string; dueDate?: string }) => post('first-action', b),
  skip: (step: OnboardingStep) => post('skip', { step }),
  checklist: (workspaceId: string) =>
    apiClient<GettingStartedChecklist>(`/me/onboarding/checklist?workspaceId=${encodeURIComponent(workspaceId)}`),
  dismissChecklist: (workspaceId: string) =>
    apiClient<{ dismissed: boolean }>('/me/onboarding/checklist/dismiss', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),
  uploadAvatar: (file: File, onProgress?: (percent: number) => void) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return apiUploadWithProgress<{ avatarUrl: string }>('/users/me/avatar/upload', form, onProgress);
  },
};
