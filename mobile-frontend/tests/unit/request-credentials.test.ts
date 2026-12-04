/**
 * ACC-008: native requests must neither send nor store cookies, or the server's
 * CSRF origin check rejects refresh and OTP send after a sign-in.
 */
import {rawRequest} from '../../src/api/client';
import {fetchSecureText} from '../../src/infrastructure/downloads/secureAttachment';
import {fetchReportCsv} from '../../src/infrastructure/downloads/secureDownload';
import {refreshCoordinator} from '../../src/session/RefreshCoordinator';

const reply = () => ({ok: true, status: 204, headers: {get: () => null}, text: async () => ''});

describe('request credentials', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it.each(['/auth/refresh', '/auth/otp/send'])('omits cookies on POST %s', async path => {
    const mock = jest.fn().mockResolvedValue(reply());
    global.fetch = mock as unknown as typeof fetch;
    await rawRequest(path, {method: 'POST', body: {}});
    expect(mock.mock.calls[0][1].credentials).toBe('omit');
  });

  it('sends the same install id on every write, and none on reads', async () => {
    const mock = jest.fn().mockResolvedValue(reply());
    global.fetch = mock as unknown as typeof fetch;
    await rawRequest('/auth/otp/send', {method: 'POST', body: {}});
    await rawRequest('/auth/otp/verify', {method: 'POST', body: {}});
    await rawRequest('/auth/me');
    const ids = mock.mock.calls.map(call => call[1].headers['X-Device-Id']);
    expect(ids[0]).toMatch(/^[\w-]{20,64}$/);
    expect(ids.slice(1)).toEqual([ids[0], undefined]);
  });

  it('omits cookies on downloads and previews', async () => {
    jest.spyOn(refreshCoordinator, 'getAccessToken').mockReturnValue('test-token');
    const mock = jest.fn().mockResolvedValue(reply());
    await fetchReportCsv('/reports/x', mock as unknown as typeof fetch);
    await fetchSecureText('/attachments/x', 'text/plain', mock as unknown as typeof fetch);
    expect(mock.mock.calls.map(call => call[1].credentials)).toEqual(['omit', 'omit']);
  });

  // React Native's fetch is whatwg-fetch over XHR, whose withCredentials defaults to true.
  it('turns off XHR withCredentials in the fetch React Native uses', () => {
    const originalXhr = global.XMLHttpRequest;
    const sent: boolean[] = [];
    class FakeXhr {
      withCredentials = true;
      open() {}
      setRequestHeader() {}
      send() {
        sent.push(this.withCredentials);
      }
    }
    global.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
    jest.useFakeTimers();
    const {fetch: nativeFetch} = require('whatwg-fetch');
    nativeFetch('http://api.test/x', {method: 'POST'});
    nativeFetch('http://api.test/x', {method: 'POST', credentials: 'omit'});
    jest.runAllTimers();
    jest.useRealTimers();
    global.XMLHttpRequest = originalXhr;
    expect(sent).toEqual([true, false]);
  });
});
