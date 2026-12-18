import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MODULES_KEY } from '../decorators/require-module.decorator';
import { AuthorizationService } from '../services/authorization.service';
import { OPT_IN_WORKSPACE_MODULES } from '../constants/permissions.constant';

@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authz: AuthorizationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredModules = this.reflector.getAllAndOverride<string[]>(MODULES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredModules || requiredModules.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user?.id) {
      throw new ForbiddenException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required before checking workspace modules.',
      });
    }

    const params = request.params || {};
    const headers = request.headers || {};
    const query = request.query || {};
    const body = request.body || {};

    const workspaceId =
      params.workspaceId || query.workspaceId || headers['x-workspace-id'] || body.workspaceId;

    if (!workspaceId) {
      throw new ForbiddenException({
        code: 'MISSING_TENANT_CONTEXT',
        message: 'A valid workspaceId must be provided to access this module.',
      });
    }

    const secCtx = await this.authz.getSecurityContext(user.id, workspaceId);
    const enabledSet = new Set((secCtx.enabledModules || []).map((m) => String(m).toLowerCase()));

    for (const rawMod of requiredModules) {
      const mod = String(rawMod).toLowerCase();
      const avail = secCtx.moduleAvailability?.[mod];
      const memberAllowed =
        secCtx.isOwner || secCtx.memberModuleAccess?.[mod] !== false;
      const isEnabled =
        avail !== undefined
          ? avail.available
          : enabledSet.has(mod) &&
            memberAllowed &&
            (!OPT_IN_WORKSPACE_MODULES.includes(mod as any) || enabledSet.has(mod));

      if (!isEnabled) {
        const reason = avail?.reasonCode || 'MODULE_DISABLED';
        throw new ForbiddenException({
          code: reason === 'MODULE_DISABLED' ? 'MODULE_DISABLED' : reason,
          message:
            reason === 'NOT_IN_PLAN' || reason === 'FEATURE_NOT_AVAILABLE'
              ? `The "${mod}" module is not included in the current subscription plan.`
              : `The "${mod}" module is not enabled for your account in this workspace.`,
          moduleKey: mod,
          workspaceId,
          reasonCode: reason,
        });
      }
    }

    return true;
  }
}
