import { SetMetadata } from '@nestjs/common';

export const MODULES_KEY = 'required_workspace_modules';

/**
 * Requires every listed workspace module key (e.g., 'records', 'inventory')
 * to be actively enabled, entitled, and permitted for the authenticated actor.
 */
export const RequireModule = (...modules: string[]) => SetMetadata(MODULES_KEY, modules);
