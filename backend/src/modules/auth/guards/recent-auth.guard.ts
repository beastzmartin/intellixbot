import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import { AccountSecurityService } from '../services/account-security.service';

/** Requires a credential proven in the last few minutes (and MFA, when the account uses it). */
@Injectable()
export class RecentAuthGuard implements CanActivate {
  constructor(private readonly account: AccountSecurityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user, session } = context.switchToHttp().getRequest();
    const recent = await this.account.recentAuth(user, session);
    if (recent.satisfied) return true;
    throw new ForbiddenException({
      code: 'REAUTH_REQUIRED',
      message: 'Confirm it is you to continue.',
      reauthOptions: recent.options,
    });
  }
}

/** Apply after JwtAuthGuard. */
export const RequireRecentAuth = () =>
  applyDecorators(
    UseGuards(RecentAuthGuard),
    ApiForbiddenResponse({ description: 'REAUTH_REQUIRED: step-up verification needed.' }),
  );
