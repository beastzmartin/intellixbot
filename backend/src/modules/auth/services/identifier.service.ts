import { BadRequestException, Injectable } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { ChallengeChannel } from '../auth.constants';
import { PhoneService } from './phone.service';

export function normalizeEmail(raw: string): string {
  const value = (raw || '').normalize('NFKC').trim().toLowerCase();
  if (value.length > 254 || !isEmail(value)) {
    throw new BadRequestException({
      code: 'INVALID_EMAIL',
      message: 'Enter a valid email address.',
    });
  }
  return value;
}

/** Turns what a person typed into a canonical e-mail or E.164 number. */
@Injectable()
export class IdentifierService {
  constructor(private readonly phones: PhoneService) {}

  parse(raw: string, defaultCountryCode?: string): { channel: ChallengeChannel; value: string } {
    const text = (raw || '').trim();
    if (text.includes('@')) return { channel: 'EMAIL', value: normalizeEmail(text) };
    if (!/^[+\d][\d\s\-().]{5,}$/.test(text)) {
      throw new BadRequestException({
        code: 'INVALID_IDENTIFIER',
        message: 'Enter a valid email address or mobile number.',
      });
    }
    return { channel: 'WHATSAPP', value: this.phones.normalizeToE164(text, defaultCountryCode) };
  }
}
