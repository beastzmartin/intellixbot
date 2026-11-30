import { describe, it } from 'node:test';
import assert from 'node:assert';
import { ApiError } from '../../src/lib/api/errors.ts';

describe('API Error Handling & Normalization', () => {
  it('correctly constructs ApiError from RFC 7807 Problem Details', () => {
    const problem = {
      status: 400,
      title: 'Validation Failed',
      detail: 'Department name already exists in this workspace.',
      code: 'DEPARTMENT_NAME_EXISTS',
      errors: { name: ['Must be unique within workspace'] },
    };

    const error = new ApiError(problem);

    assert.strictEqual(error.name, 'ApiError');
    assert.strictEqual(error.status, 400);
    assert.strictEqual(error.code, 'DEPARTMENT_NAME_EXISTS');
    assert.strictEqual(error.message, 'Department name already exists in this workspace.');
    assert.deepStrictEqual(error.errors, { name: ['Must be unique within workspace'] });
  });

  it('provides sensible fallback code and detail when fields are omitted', () => {
    const problem = {
      status: 500,
      title: 'Internal Server Error',
    };

    const error = new ApiError(problem);

    assert.strictEqual(error.status, 500);
    assert.strictEqual(error.code, 'API_ERROR');
    assert.strictEqual(error.message, 'Internal Server Error');
  });

  it('handles client timeout error representation', () => {
    const timeoutProblem = {
      status: 408,
      title: 'Request Timeout',
      code: 'REQUEST_TIMEOUT',
      detail: 'The request took too long to complete. Please try again.',
    };

    const error = new ApiError(timeoutProblem);

    assert.strictEqual(error.status, 408);
    assert.strictEqual(error.code, 'REQUEST_TIMEOUT');
    assert.match(error.message, /took too long/);
  });
});
