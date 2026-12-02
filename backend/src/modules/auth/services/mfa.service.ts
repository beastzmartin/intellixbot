import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { AuthRepository } from './auth-repository.service';
import { SecretBoxService } from './secret-box.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export function base32Encode(buf: Buffer): string {
  let bits = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) || []).map((c) => B32[parseInt(c.padEnd(5, '0'), 2)]).join('');
}

export function base32Decode(text: string): Buffer {
  let bits = '';
  for (const c of text.replace(/=+$/, '').toUpperCase()) {
    const v = B32.indexOf(c);
    if (v >= 0) bits += v.toString(2).padStart(5, '0');
  }
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — the profile every authenticator app supports. */
export function totpAt(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

@Injectable()
export class MfaService {
  private readonly issuer: string;

  constructor(
    private readonly repo: AuthRepository,
    private readonly box: SecretBoxService,
    config: ConfigService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
  ) {
    this.issuer = config.get<string>('auth.mfaIssuer', 'IntellixBot');
  }

  private async currentIssuer(): Promise<string> {
    if (process.env.AUTH_MFA_ISSUER?.trim()) return this.issuer;
    const raw = await this.settings?.get('branding.appName').catch(() => null);
    return typeof raw === 'string' && raw.trim() ? raw.trim() : this.issuer || 'IntellixBot';
  }

  async isEnabled(userId: string): Promise<boolean> {
    return Boolean((await this.repo.getMfa(userId))?.confirmedAt);
  }

  async beginSetup(userId: string, accountLabel: string) {
    if (await this.isEnabled(userId)) {
      throw new BadRequestException({
        code: 'MFA_ALREADY_ENABLED',
        message:
          'Two-factor authentication is already on. Turn it off before setting up a new app.',
      });
    }
    const secret = base32Encode(crypto.randomBytes(20));
    await this.repo.savePendingMfa(userId, this.box.seal(secret, `mfa:${userId}`));
    const issuer = await this.currentIssuer();
    const label = encodeURIComponent(`${issuer}:${accountLabel}`);
    return {
      secret,
      otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`,
    };
  }

  private async matchTotp(userId: string, code: string, confirm: boolean): Promise<boolean> {
    const cred = await this.repo.getMfa(userId);
    if (!cred || (!confirm && !cred.confirmedAt)) return false;
    const candidate = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(candidate)) return false;
    const secret = this.box.open(cred.secretEncrypted, `mfa:${userId}`);
    const now = Math.floor(Date.now() / 1000 / STEP_SECONDS);
    for (const step of [now, now - 1, now + 1]) {
      const expected = totpAt(secret, step);
      if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(candidate))) {
        return this.repo.claimMfaStep(userId, step, confirm);
      }
    }
    return false;
  }

  async confirmSetup(userId: string, code: string): Promise<string[]> {
    const cred = await this.repo.getMfa(userId);
    if (!cred || cred.confirmedAt || !(await this.matchTotp(userId, code, true))) {
      throw new BadRequestException({
        code: 'MFA_CODE_INVALID',
        message: 'That code is not valid. Check the time on your phone and try the newest code.',
      });
    }
    return this.regenerateRecoveryCodes(userId);
  }

  async regenerateRecoveryCodes(userId: string): Promise<string[]> {
    const codes = Array.from({ length: 10 }, () => {
      const raw = base32Encode(crypto.randomBytes(10)); // 80 bits of entropy
      return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
    });
    await this.repo.replaceRecoveryCodes(
      userId,
      codes.map((c) => this.hashRecovery(userId, c)),
    );
    return codes;
  }

  private hashRecovery(userId: string, code: string): string {
    const normalized = code.toUpperCase().replace(/[^A-Z2-7]/g, '');
    return crypto.createHash('sha256').update(`${userId}:${normalized}`).digest('hex');
  }

  /** Verifies an authenticator code or a single-use recovery code. */
  async verify(
    userId: string,
    proof: { code?: string; recoveryCode?: string },
  ): Promise<'TOTP' | 'RECOVERY_CODE' | null> {
    if (!(await this.isEnabled(userId))) return null;
    if (proof.code && (await this.matchTotp(userId, proof.code, false))) return 'TOTP';
    if (
      proof.recoveryCode &&
      (await this.repo.consumeRecoveryCode(userId, this.hashRecovery(userId, proof.recoveryCode)))
    ) {
      return 'RECOVERY_CODE';
    }
    return null;
  }
}
