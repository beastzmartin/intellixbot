import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ApiSuccessResponse } from '../interfaces/api-response.interface';

@Injectable()
export class TransformResponseInterceptor<T> implements NestInterceptor<T, ApiSuccessResponse<T>> {
  intercept(context: ExecutionContext, next: CallHandler): Observable<ApiSuccessResponse<T>> {
    const request = context.switchToHttp().getRequest();
    const requestId = request.headers['x-request-id'] || request.id;

    return next.handle().pipe(
      map((data) => {
        // Avoid double-wrapping if response is already structured
        if (data && typeof data === 'object' && 'success' in data && 'meta' in data) {
          return data;
        }

        return {
          success: true,
          data: data !== undefined ? data : null,
          meta: {
            requestId: requestId as string | undefined,
            timestamp: new Date().toISOString(),
          },
        };
      }),
    );
  }
}
