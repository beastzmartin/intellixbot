import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { safeLogUrl } from '../utils/safe-log-url.util';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    const { method } = request;
    const url = safeLogUrl(request.url);
    const requestId = request.headers['x-request-id'] || request.id || 'anonymous';
    const now = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const response = context.switchToHttp().getResponse();
          const statusCode = response.statusCode;
          const duration = Date.now() - now;
          this.logger.log(`[${requestId}] ${method} ${url} ${statusCode} +${duration}ms`);
        },
        error: (error) => {
          const duration = Date.now() - now;
          const status = error?.status || 500;
          this.logger.warn(
            `[${requestId}] ${method} ${url} ${status} +${duration}ms - ${error?.message}`,
          );
        },
      }),
    );
  }
}
