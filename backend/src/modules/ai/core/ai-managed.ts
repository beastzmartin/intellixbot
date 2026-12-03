import { ForbiddenException } from '@nestjs/common';

/**
 * AI configuration, keys, routing, pricing and limits belong to platform administrators. Workspaces see their
 * AI usage and billing read-only and can only ask for more credits or a higher limit.
 */
export function managedByPlatform() {
  return new ForbiddenException({
    code: 'AI_MANAGED_BY_PLATFORM',
    message:
      'AI settings, keys and limits are managed by the platform. You can request more AI credits or a higher limit in AI Usage & Billing.',
  });
}
