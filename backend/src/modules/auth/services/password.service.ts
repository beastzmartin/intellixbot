import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { COMMON_PASSWORDS } from '../common-passwords.constant';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';

const LOG_N = 17;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const DEFAULT_MIN_LENGTH = 10;
const MAX_LENGTH = 128;

export interface PasswordPolicy {
  minLength: number;
  maxLength: number;
  requireUppercase: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
  breachCheckEnabled: boolean;
}

/**
 * Password hashing and policy.
 *
 * Uses scrypt (memory-hard, OWASP-recommended N=2^17, r=8, p=1) from Node's crypto module: Node 22
 * ships neither Argon2id nor bcrypt, and repository rules forbid unapproved native dependencies.
 * Hashes are self-describing so the algorithm can be upgraded transparently at login.
 */
@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);
  private readonly breachCheckEnabled: boolean;
  private dummyHash?: Promise<string>;

  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
  ) {
    this.breachCheckEnabled = this.config.get<boolean>('auth.password.breachCheckEnabled', false);
  }

  async getPolicy(): Promise<PasswordPolicy> {
    const all = await this.settings?.all().catch(() => null);
    const minLen = Number(all?.['auth.password.minLength'] ?? DEFAULT_MIN_LENGTH);
    return {
      minLength: Number.isFinite(minLen) ? Math.max(8, Math.min(64, minLen)) : DEFAULT_MIN_LENGTH,
      maxLength: MAX_LENGTH,
      requireUppercase: Boolean(all?.['auth.password.requireUppercase']),
      requireNumber: Boolean(all?.['auth.password.requireNumber']),
      requireSpecial: Boolean(all?.['auth.password.requireSpecial']),
      breachCheckEnabled:
        typeof all?.['auth.password.breachCheckEnabled'] === 'boolean'
          ? all['auth.password.breachCheckEnabled'] || this.breachCheckEnabled
          : this.breachCheckEnabled,
    };
  }

  private derive(
    password: string,
    salt: Buffer,
    logN: number,
    r: number,
    p: number,
  ): Promise<Buffer> {
    const N = 2 ** logN;
    return new Promise((resolve, reject) =>
      crypto.scrypt(
        password.normalize('NFKC'),
        salt,
        KEY_LEN,
        { N, r, p, maxmem: 256 * N * r },
        (err, key) => (err ? reject(err) : resolve(key)),
      ),
    );
  }

  async hash(password: string): Promise<string> {
    const salt = crypto.randomBytes(16);
    const key = await this.derive(password, salt, LOG_N, R, P);
    return ['scrypt', LOG_N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
  }

  async verify(password: string, stored: string): Promise<boolean> {
    const [algo, logN, r, p, salt, key] = stored.split('$');
    if (algo !== 'scrypt' || !salt || !key) return false;
    const expected = Buffer.from(key, 'base64url');
    const actual = await this.derive(
      password,
      Buffer.from(salt, 'base64url'),
      Number(logN),
      Number(r),
      Number(p),
    );
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  needsRehash(stored: string): boolean {
    return !stored.startsWith(`scrypt$${LOG_N}$${R}$${P}$`);
  }

  /** Spends the same time as a real verification so missing accounts are indistinguishable. */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash = this.dummyHash || this.hash(crypto.randomBytes(16).toString('hex'));
    await this.verify(password, await this.dummyHash);
    return false;
  }

  /**
   * Length-first policy: long passphrases welcome, no composition rules, no forced rotation.
   */
  async assertAcceptable(
    password: string,
    personal: Array<string | null | undefined> = [],
  ): Promise<void> {
    const policy = await this.getPolicy();
    const reject = (message: string) => {
      throw new BadRequestException({ code: 'PASSWORD_NOT_ACCEPTABLE', message });
    };
    const length = [...password].length;
    if (length < policy.minLength)
      reject(`Use at least ${policy.minLength} characters. A short phrase works well.`);
    if (length > policy.maxLength) reject(`Use at most ${policy.maxLength} characters.`);
    if (policy.requireUppercase && !/[A-Z]/.test(password)) {
      reject('Include at least one uppercase letter.');
    }
    if (policy.requireNumber && !/\d/.test(password)) {
      reject('Include at least one number.');
    }
    if (policy.requireSpecial && !/[^A-Za-z0-9\s]/.test(password)) {
      reject('Include at least one symbol (such as ! @ # $ %).');
    }

    const lower = password.normalize('NFKC').toLowerCase();
    if (new Set(lower).size < 5) reject('This password repeats too few characters.');
    const stripped = lower.replace(/[\d\W_]+$/g, '');
    if (COMMON_PASSWORDS.has(lower) || (stripped.length > 0 && COMMON_PASSWORDS.has(stripped))) {
      reject('This password is too common. Choose something harder to guess.');
    }
    if (/^(?:0123456789|1234567890|9876543210|qwertyuiop|asdfghjkl|abcdefghij)/.test(lower)) {
      reject('This password follows a keyboard or number sequence.');
    }
    for (const raw of personal) {
      const value = (raw || '').toLowerCase().trim();
      for (const part of [
        value,
        value.split('@')[0],
        value.replace(/\D/g, ''),
        ...value.split(/\s+/),
      ]) {
        if (part.length >= 5 && lower.includes(part) && lower.length - part.length < 6) {
          reject('Do not base your password on your name, email, or phone number.');
        }
      }
    }
    if (policy.breachCheckEnabled && (await this.isBreached(password))) {
      reject('This password appeared in a known data breach. Choose a different one.');
    }
  }

  /** k-anonymity lookup: only the first five characters of the SHA-1 digest leave the server. */
  private async isBreached(password: string): Promise<boolean> {
    const sha1 = crypto.createHash('sha1').update(password).digest('hex').toUpperCase();
    try {
      const res = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
        headers: { 'Add-Padding': 'true' },
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) return false;
      const suffix = sha1.slice(5);
      return (await res.text())
        .split('\n')
        .some((line) => line.startsWith(suffix) && Number(line.split(':')[1]) > 0);
    } catch (err) {
      this.logger.warn(`Breach check unavailable: ${(err as Error).message}`);
      return false;
    }
  }
}
