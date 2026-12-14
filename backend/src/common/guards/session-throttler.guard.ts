import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  ThrottlerModuleOptions,
  ThrottlerStorage,
} from '@nestjs/throttler';

/**
 * PHX-012: counts signed-in traffic per session and everything else per client address.
 *
 * The web app reaches the API through a Cloudflare Worker, so many people share a few addresses. Counting them
 * together would let one busy office use up everybody's allowance. Only a token with a valid signature selects the
 * session bucket; a made-up token falls back to the address, so it cannot be used to get fresh allowances.
 * Session revocation and permissions are still decided by JwtAuthGuard.
 */
@Injectable()
export class SessionThrottlerGuard extends ThrottlerGuard {
  private readonly jwt = new JwtService({});

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    @Optional() private readonly configService?: ConfigService,
  ) {
    super(options, storage, reflector);
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    const header = req.headers?.authorization;
    const token =
      typeof header === 'string' && header.startsWith('Bearer ')
        ? header.slice(7)
        : req.cookies?.access_token;
    const secret = this.configService?.get<string>('auth.jwtSecret');
    if (typeof token === 'string' && token && secret) {
      try {
        const payload = this.jwt.verify<{ sessionId?: string }>(token, { secret });
        if (payload.sessionId) return `session:${payload.sessionId}`;
      } catch {
        // Not a valid session token: count the caller by address
      }
    }
    return `ip:${req.ip}`;
  }
}
