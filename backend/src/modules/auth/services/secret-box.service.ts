import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { isLocalRuntime } from '../../../config/runtime-mode';

/** AES-256-GCM encryption for secrets that must be recoverable server-side (TOTP seeds). */
@Injectable()
export class SecretBoxService {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    const dedicated = config.get<string>('auth.encryptionKey', '');
    if (!dedicated && !isLocalRuntime()) {
      throw new Error('AUTH_ENCRYPTION_KEY is required outside local development.');
    }
    const secret =
      dedicated ||
      config.get<string>(
        'auth.otp.hashSecret',
        'dev_test_otp_hash_secret_strictly_32_characters_long',
      );
    this.key = Buffer.from(crypto.hkdfSync('sha256', secret, 'atmp-auth', 'secret-box-v1', 32));
  }

  seal(plain: string, context: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv, cipher.getAuthTag(), body]
      .map((x) => (typeof x === 'string' ? x : x.toString('base64url')))
      .join('.');
  }

  open(sealed: string, context: string): string {
    const [, iv, tag, body] = sealed.split('.').map((x) => Buffer.from(x, 'base64url'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  }
}
