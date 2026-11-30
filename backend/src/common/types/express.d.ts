import 'express';

declare global {
  namespace Express {
    interface Request {
      id?: string;
      'x-request-id'?: string;
    }
  }
}
