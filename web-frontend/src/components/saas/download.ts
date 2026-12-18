import { apiDownloadBlob, triggerBrowserBlobDownload } from '@/lib/api/client';

/** Downloads a protected file via the centralized auth transport so credentials never appear in an address. */
export async function apiDownload(path: string, fileName: string): Promise<void> {
  const { blob, filename } = await apiDownloadBlob(path, { timeoutMs: 60_000 });
  triggerBrowserBlobDownload(blob, filename || fileName);
}
