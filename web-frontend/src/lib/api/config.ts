export const API_CONFIG = {
  baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000/api/v1',
  timeoutMs: 15000,
  defaultHeaders: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
};
