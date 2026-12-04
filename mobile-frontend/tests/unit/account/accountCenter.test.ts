/** Account & Security Center: presentation rules, the on-device QR port and screen request bindings. */

import fs from 'fs';
import path from 'path';

import {SessionsSchema, type SessionRow} from '../../../src/api/responses';
import {describeSession, groupByDay, initials, maskPhone, nameError, passwordRequirements, profileDirty, searchOptions, timeZoneOptions} from '../../../src/features/account/logic';
import {qrMatrix} from '../../../src/features/account/qr';

const row = (over: Partial<SessionRow>): SessionRow => ({id: 's', isCurrent: false, createdAt: '2026-01-01T00:00:00Z', lastActivityAt: '2026-01-01T00:00:00Z', ...over});

describe('sessions', () => {
  it('names a native session by its platform and never invents a model', () => {
    expect(describeSession(row({clientPlatform: 'IOS', deviceName: 'Unknown device', os: 'Unknown OS', browser: 'Unknown browser'}))).toEqual({title: 'iOS app', detail: '', kind: 'phone'});
  });

  it('shows the web device, system and browser the server reported', () => {
    expect(describeSession(row({clientPlatform: 'WEB', deviceName: 'Mac', os: 'macOS', browser: 'Chrome'}))).toEqual({title: 'Mac', detail: 'macOS · Chrome', kind: 'computer'});
  });

  it('keeps identical-looking sessions separate (identity is the id)', () => {
    const parsed = SessionsSchema.parse([row({id: 'a', isCurrent: true}), row({id: 'b'})]);
    expect(parsed.map(s => [s.id, s.isCurrent])).toEqual([['a', true], ['b', false]]);
  });
});

describe('profile and identity rules', () => {
  const saved = {displayName: 'Asha Rao', timezone: 'Asia/Kolkata', locale: 'en'};

  it('is dirty only for a real change', () => {
    expect(profileDirty(saved, {...saved, displayName: 'Asha Rao '})).toBe(false);
    expect(profileDirty(saved, {...saved, locale: 'hi'})).toBe(true);
  });

  it('validates the name like UpdateProfileDto', () => {
    expect(nameError(' A ')).not.toBeNull();
    expect(nameError('x'.repeat(51))).not.toBeNull();
    expect(nameError('Al')).toBeNull();
  });

  it('masks numbers and builds initials', () => {
    expect(maskPhone('+12025550147')).toBe('+12 ••••• 0147');
    expect(maskPhone('+12025550147')).not.toContain('202555');
    expect(initials('asha rao menon')).toBe('AR');
    expect(initials(null)).toBe('');
  });

  it('searches time zones by spaced name and keeps an unlisted current value', () => {
    expect(searchOptions(timeZoneOptions('UTC'), 'new york').map(o => o.value)).toContain('America/New_York');
    expect(timeZoneOptions('Etc/Custom')[0]?.value).toBe('Etc/Custom');
  });

  it('lists only the password rules the server enforces', () => {
    const base = {minLength: 10, maxLength: 128, requireUppercase: false, requireNumber: false, requireSpecial: false};
    expect(passwordRequirements(base, 'short')).toEqual([{label: 'At least 10 characters', met: false}]);
    expect(passwordRequirements({...base, requireNumber: true}, 'long enough 1').every(r => r.met)).toBe(true);
  });
});

describe('security history', () => {
  it('groups newest-first events by day without reordering', () => {
    const now = new Date(2026, 5, 10, 12);
    const at = (d: number, h: number): {createdAt: string; id: string} => ({createdAt: new Date(2026, 5, d, h).toISOString(), id: `${d}-${h}`});
    const groups = groupByDay([at(10, 9), at(10, 8), at(9, 23), at(1, 1)], now);
    expect(groups.map(g => [g.title, g.data.length]).slice(0, 2)).toEqual([['Today', 2], ['Yesterday', 1]]);
    expect(groups).toHaveLength(3);
  });
});

describe('authenticator QR code', () => {
  const url = 'otpauth://totp/IntellixBot%3A%2B12025550147?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=IntellixBot&algorithm=SHA1&digits=6&period=30';

  it('matches the web encoder module for module', () => {
    const ts = jest.requireActual('typescript') as typeof import('typescript');
    const source = fs.readFileSync(path.resolve(__dirname, '../../../../web-frontend/src/lib/auth/qr.ts'), 'utf8');
    const js = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020}}).outputText;
    const web: {qrMatrix?: (t: string) => boolean[][]} = {};
    // eslint-disable-next-line no-new-func
    new Function('exports', 'TextEncoder', js)(web, jest.requireActual<typeof import('util')>('util').TextEncoder);
    expect(qrMatrix(url)).toEqual(web.qrMatrix?.(url));
  });
});
