import { apiClient } from './client';

export interface UserProfile {
  id: string;
  phoneNumber: string | null;
  email?: string | null;
  emailVerified?: boolean;
  displayName: string;
  avatarUrl?: string | null;
  locale?: string;
  timezone?: string;
  timeFormat?: '12H' | '24H';
  status: string;
  phoneVerified: boolean;
  onboardingCompleted: boolean;
  departmentMemberships?: Array<{
    id: string;
    departmentId: string;
    departmentRole: string;
    joinedAt: string;
    department: {
      id: string;
      name: string;
      code: string;
      color?: string;
      manager?: { id: string; displayName: string; avatarUrl?: string };
    };
  }>;
}

export interface OnboardingPayload {
  displayName: string;
  email?: string;
  avatarUrl?: string;
  locale?: string;
  timezone?: string;
  timeFormat?: '12H' | '24H';
  workspaceName?: string;
  businessName?: string;
  industryType?: string;
  workspaceType?: 'BUSINESS' | 'ORGANIZATION' | 'TEAM';
  country?: string;
  workspaceSize?: string;
  currency?: string;
  enabledModules?: string[];
  skipWorkspaceCreation?: boolean;
}

export const usersApi = {
  getProfile: async (): Promise<UserProfile> => {
    return apiClient<UserProfile>('/users/me');
  },

  updateProfile: async (payload: Partial<OnboardingPayload>): Promise<UserProfile> => {
    return apiClient<UserProfile>('/users/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  completeOnboarding: async (payload: OnboardingPayload): Promise<UserProfile> => {
    return apiClient<UserProfile>('/users/me/onboarding', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
