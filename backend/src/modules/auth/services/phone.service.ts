import { Injectable, BadRequestException } from '@nestjs/common';

@Injectable()
export class PhoneService {
  /**
   * Normalizes an international phone number into standard canonical E.164 format.
   * Example: "98765 43210", selectedCountry "IN" (+91) -> "+919876543210"
   * Example: "+1 (555) 234-5678" -> "+15552345678"
   */
  normalizeToE164(rawPhone: string, defaultCountryCode = '+91'): string {
    if (!rawPhone || typeof rawPhone !== 'string') {
      throw new BadRequestException('Phone number must be a valid non-empty string.');
    }

    // Strip whitespace, hyphens, parentheses, and dots
    const cleaned = rawPhone.trim().replace(/[\s\-\(\)\.]/g, '');

    let normalized: string;

    if (cleaned.startsWith('+')) {
      // Already has international prefix
      const digitsOnly = cleaned.slice(1).replace(/\D/g, '');
      if (digitsOnly.length < 7 || digitsOnly.length > 15) {
        throw new BadRequestException(
          `Invalid international phone number length (${digitsOnly.length} digits). Must be 7-15 digits.`,
        );
      }
      normalized = `+${digitsOnly}`;
    } else if (cleaned.startsWith('00')) {
      // European/International 00 prefix
      const digitsOnly = cleaned.slice(2).replace(/\D/g, '');
      normalized = `+${digitsOnly}`;
    } else {
      // National format without leading plus
      const digitsOnly = cleaned.replace(/\D/g, '');

      // Special handling for Indian numbers (10 digits starting with 6, 7, 8, or 9)
      if (defaultCountryCode === '+91' && digitsOnly.length === 10) {
        normalized = `+91${digitsOnly}`;
      } else if (
        defaultCountryCode === '+91' &&
        digitsOnly.length === 11 &&
        digitsOnly.startsWith('0')
      ) {
        // Leading trunk zero in India: 09876543210 -> +919876543210
        normalized = `+91${digitsOnly.slice(1)}`;
      } else {
        const prefix = defaultCountryCode.startsWith('+')
          ? defaultCountryCode
          : `+${defaultCountryCode}`;
        // Drop the national trunk zero (07911... -> +447911...). Italy keeps its leading zero.
        const national =
          prefix !== '+39' && digitsOnly.startsWith('0') ? digitsOnly.slice(1) : digitsOnly;
        normalized = `${prefix}${national}`;
      }
    }

    const digitsOnly = normalized.slice(1);
    if (digitsOnly.length < 7 || digitsOnly.length > 15) {
      throw new BadRequestException(
        `Normalized phone number ${normalized} violates E.164 length constraints (7-15 digits).`,
      );
    }

    return normalized;
  }

  /**
   * Formats a canonical E.164 phone number into the recipient format required by IntellixAPI.
   * IntellixAPI WhatsApp / Meta template endpoint expects digits only without leading plus.
   * Example: "+919876543210" -> "919876543210"
   */
  formatForIntellix(canonicalE164: string): string {
    return canonicalE164.replace(/\D/g, '');
  }

  /**
   * Formats a phone number for safe display in logs and UI without exposing full PII.
   * Example: "+919876543210" -> "+91******3210"
   */
  maskPhoneNumber(phone: string): string {
    if (!phone || phone.length < 6) return '******';
    const countryPrefix = phone.slice(0, 3);
    const lastDigits = phone.slice(-4);
    return `${countryPrefix}******${lastDigits}`;
  }
}
