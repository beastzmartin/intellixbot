import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/require-permissions.decorator';
import { AuthorizationService } from '../services/authorization.service';
import { PermissionKey } from '../constants/permissions.constant';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<(PermissionKey | string)[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true; // No permission restrictions on this endpoint
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user || !user.id) {
      throw new ForbiddenException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required before checking permissions.',
      });
    }

    // Resolve tenant context from params, query, headers, or body
    const params = request.params || {};
    const headers = request.headers || {};
    const query = request.query || {};
    const body = request.body || {};

    const organizationId =
      params.organizationId ||
      query.organizationId ||
      headers['x-organization-id'] ||
      body.organizationId;

    const workspaceId =
      params.workspaceId || query.workspaceId || headers['x-workspace-id'] || body.workspaceId;

    if (!organizationId && !workspaceId) {
      throw new ForbiddenException({
        code: 'MISSING_TENANT_CONTEXT',
        message:
          'A valid organizationId or workspaceId must be provided in URL parameters or headers.',
      });
    }

    for (const permission of requiredPermissions) {
      await this.authorizationService.assertPermission(user.id, permission, {
        organizationId,
        workspaceId,
      });
    }

    return true;
  }
}
