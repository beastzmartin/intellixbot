import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiErrorResponse } from '../interfaces/api-response.interface';
import { ExtendedRequest } from '../middleware/request-id.middleware';
import { safeLogUrl } from '../utils/safe-log-url.util';

function isDatabaseUnavailable(err: unknown): boolean {
  const e = err as { errorCode?: string; code?: string; message?: string };
  return (
    ['P1001', 'P1002'].includes(e?.errorCode || e?.code || '') ||
    Boolean(e?.message?.includes("Can't reach database server"))
  );
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<ExtendedRequest>();

    const requestId = (request.headers['x-request-id'] || request.id) as string | undefined;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected internal error occurred.';
    let details: Array<{ field?: string; message: string }> | undefined;
    const structuredFields: Record<string, unknown> = {};

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const resObj = exceptionResponse as Record<string, unknown>;
        message = (resObj.message as string) || exception.message;
        code = (resObj.code as string) || (resObj.error as string) || this.mapStatusToErrorCode(status);

        // Preserve safe structured domain metadata (blockers, readiness actions, missing proof types)
        for (const allowedKey of [
          'actionRequired',
          'canSubmitForApproval',
          'requiresApprovalFlow',
          'blockers',
          'missingTypes',
          'retryAfterSeconds',
          'attemptsRemaining',
          'reauthOptions',
          'requirements',
          'workspaceId',
          'resolutionToken',
          'requiresMfa',
          'otherAccount',
          'memberId',
          'feature',
          'limit',
          'used',
          'metric',
          'period',
          'resetsAt',
          'planCode',
          'upgradeRequired',
          'fieldIssues',
          'approvalRequestId',
          'checkpoint',
          'changed',
          'distanceMeters',
          'radiusMeters',
          'maxAccuracyMeters',
          'accuracyMeters',
          'workMode',
          'currentState',
          'openSessionType',
          'reasonCode',
          'placeName',
          'stock',
        ]) {
          if (resObj[allowedKey] !== undefined) {
            structuredFields[allowedKey] = resObj[allowedKey];
          }
        }

        if (Array.isArray(resObj.details)) {
          details = resObj.details as Array<{ field?: string; message: string; code?: string }>;
        }

        // Validation error array from class-validator
        if (Array.isArray(resObj.message)) {
          code = 'VALIDATION_FAILED';
          message = 'Request payload validation failed.';
          details = (resObj.message as string[]).map((msg) => ({
            message: msg,
          }));
        }
      }
    } else if (isDatabaseUnavailable(exception)) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'DATABASE_UNAVAILABLE';
      message = 'The database is not reachable right now. Nothing was changed. Please try again shortly.';
      this.logger.error(`[${requestId || 'no-id'}] Database unavailable for ${request.method} ${safeLogUrl(request.path)}`);
    } else if (exception instanceof Error) {
      // Unhandled runtime error
      this.logger.error(
        `[${requestId || 'no-id'}] Unhandled Exception: ${exception.message}`,
        exception.stack,
      );
      // In production, do not expose raw error details
      message = 'An internal server error occurred. Please contact support.';
    }

    const errorPayload: ApiErrorResponse = {
      success: false,
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        ...structuredFields,
      },
      meta: {
        requestId,
        timestamp: new Date().toISOString(),
      },
    };

    response.status(status).json(errorPayload);
  }

  private mapStatusToErrorCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'UNPROCESSABLE_ENTITY';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'TOO_MANY_REQUESTS';
      default:
        return 'INTERNAL_SERVER_ERROR';
    }
  }
}
