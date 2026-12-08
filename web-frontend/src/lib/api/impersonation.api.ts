import { apiClient, setAccessToken } from './client';

export interface ImpersonationStatus {
  active: boolean;
  id?: string;
  adminName?: string;
  reason?: string;
  expiresAt?: string;
}

/**
 * "Log in as": the admin console gets a one-time code, this browser redeems it, and the server swaps the
 * HttpOnly cookies (the admin's own refresh token is parked and handed back on exit). The in-memory access
 * token is dropped and the page reloads, so the app restarts cleanly as the other account.
 */
export const impersonationApi = {
  status: () => apiClient<ImpersonationStatus>('/auth/impersonation/status', { method: 'GET' }),

  async start(code: string): Promise<void> {
    await apiClient('/auth/refresh/impersonation/start', { method: 'POST', body: JSON.stringify({ code }) });
    setAccessToken(null);
    window.location.assign('/');
  },

  async exit(returnTo = '/super-admin/accounts'): Promise<void> {
    try {
      await apiClient('/auth/refresh/impersonation/exit', { method: 'POST', body: '{}' });
    } finally {
      setAccessToken(null);
      window.location.assign(returnTo);
    }
  },
};
