import { API_CONFIG, getAccessToken, refreshAccessToken } from '@/lib/api/client';

/** Downloads a protected file with the session token, which never appears in the address. */
export async function apiDownload(path: string, fileName: string): Promise<void> {
  const go = () => fetch(`${API_CONFIG.baseUrl}${path}`, { credentials: 'include', headers: { Authorization: `Bearer ${getAccessToken() || ''}` } });
  let res = await go();
  if (res.status === 401 && (await refreshAccessToken())) res = await go();
  if (!res.ok) throw new Error('The file could not be downloaded.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
