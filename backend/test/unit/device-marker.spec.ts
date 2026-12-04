import type { Request, Response } from 'express';
import { ensureDeviceCookie, requestMeta } from '../../src/modules/auth/auth-cookies';

const request = (cookies: Record<string, string>, headers: Record<string, string>) =>
  ({ cookies, headers, socket: {} }) as unknown as Request;

describe('device marker (ACC-009)', () => {
  const cookieId = 'c'.repeat(32);
  const headerId = 'h'.repeat(32);

  it('uses the X-Device-Id header from a client without cookies', () => {
    const res = { cookie: jest.fn() };
    const req = request({}, { 'x-device-id': headerId });
    expect(ensureDeviceCookie(req, res as unknown as Response)).toBe(headerId);
    expect(requestMeta(req).deviceToken).toBe(headerId);
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it('prefers the browser cookie over the header', () => {
    const req = request({ device_id: cookieId }, { 'x-device-id': headerId });
    expect(ensureDeviceCookie(req, { cookie: jest.fn() } as unknown as Response)).toBe(cookieId);
    expect(requestMeta(req).deviceToken).toBe(cookieId);
  });

  it('ignores a malformed header and issues a cookie', () => {
    const res = { cookie: jest.fn() };
    const req = request({}, { 'x-device-id': 'short' });
    const id = ensureDeviceCookie(req, res as unknown as Response);
    expect(id).not.toBe('short');
    expect(res.cookie).toHaveBeenCalledWith('device_id', id, expect.any(Object));
    expect(requestMeta(req).deviceToken).toBeUndefined();
  });
});
