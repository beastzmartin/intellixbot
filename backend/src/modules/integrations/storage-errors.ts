import { ServiceUnavailableException } from '@nestjs/common';

export const STORAGE_PROVIDER_UNAVAILABLE = 'STORAGE_PROVIDER_UNAVAILABLE';

/**
 * Raised when a file must be stored but no upload target is allowed: the default provider (Cloudflare R2)
 * is missing, disabled or incomplete and local-disk uploads are switched off. Uploads fail loudly instead
 * of landing on the server disk.
 */
export function storageProviderUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: STORAGE_PROVIDER_UNAVAILABLE,
    message: 'File uploads are temporarily unavailable. Please try again later.',
  });
}
