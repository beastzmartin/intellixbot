import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';

export const REQUEST_ID_HEADER = 'x-request-id';

export interface ExtendedRequest extends Request {
  id?: string;
  'x-request-id'?: string;
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: ExtendedRequest, res: Response, next: NextFunction): void {
    const existingId = req.headers[REQUEST_ID_HEADER] as string | undefined;
    const requestId = existingId || uuidv4();

    req[REQUEST_ID_HEADER] = requestId;
    req.id = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    next();
  }
}
