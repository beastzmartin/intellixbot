import { ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { requestAuthContext } from './request-auth-context';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Opens the per-request auth context and applies CSRF origin checks to cookie-authenticated writes. */
@Injectable()
export class AuthRequestMiddleware implements NestMiddleware {
  private readonly allowedOrigins: string[];

  constructor(config: ConfigService) {
    this.allowedOrigins = config.get<string[]>('app.cors.allowedOrigins', []);
  }

  use(req: Request, _res: Response, next: NextFunction): void {
    const usesCookies = Boolean(
      !req.headers.authorization && (req.cookies?.access_token || req.cookies?.refresh_token),
    );
    if (usesCookies && !SAFE.has(req.method)) {
      const origin = req.headers.origin || this.originOf(req.headers.referer);
      const self = `${req.protocol}://${req.get('host')}`;
      if (!origin || (origin !== self && !this.allowedOrigins.includes(origin))) {
        throw new ForbiddenException({
          code: 'CSRF_ORIGIN_REJECTED',
          message: 'This request did not come from a trusted application origin.',
        });
      }
    }
    requestAuthContext.run({}, () => next());
  }

  private originOf(referer?: string): string | null {
    try {
      return referer ? new URL(referer).origin : null;
    } catch {
      return null;
    }
  }
}
