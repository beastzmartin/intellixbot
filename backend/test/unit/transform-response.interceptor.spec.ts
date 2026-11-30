import { ExecutionContext, CallHandler } from '@nestjs/common';
import { of } from 'rxjs';
import { TransformResponseInterceptor } from '../../src/common/interceptors/transform-response.interceptor';

describe('TransformResponseInterceptor Unit Tests', () => {
  let interceptor: TransformResponseInterceptor<unknown>;

  beforeEach(() => {
    interceptor = new TransformResponseInterceptor();
  });

  it('should wrap raw data into standard API envelope with requestId', (done) => {
    const mockRequest = {
      headers: { 'x-request-id': 'req_test_1234' },
      id: 'req_test_1234',
    };

    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => mockRequest,
      }),
    } as unknown as ExecutionContext;

    const mockCallHandler: CallHandler = {
      handle: () => of({ message: 'Hello World' }),
    };

    interceptor.intercept(mockContext, mockCallHandler).subscribe((result) => {
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ message: 'Hello World' });
      expect(result.meta.requestId).toBe('req_test_1234');
      expect(result.meta.timestamp).toBeDefined();
      done();
    });
  });

  it('should not double-wrap already structured responses', (done) => {
    const alreadyStructured = {
      success: true,
      data: { id: 1 },
      meta: { timestamp: '2026-01-01', requestId: 'existing' },
    };

    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: {}, id: 'new_id' }),
      }),
    } as unknown as ExecutionContext;

    const mockCallHandler: CallHandler = {
      handle: () => of(alreadyStructured),
    };

    interceptor.intercept(mockContext, mockCallHandler).subscribe((result) => {
      expect(result).toBe(alreadyStructured);
      done();
    });
  });
});
