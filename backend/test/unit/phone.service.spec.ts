import { PhoneService } from '../../src/modules/auth/services/phone.service';
import { BadRequestException } from '@nestjs/common';

describe('PhoneService Unit Tests', () => {
  let service: PhoneService;

  beforeEach(() => {
    service = new PhoneService();
  });

  describe('normalizeToE164', () => {
    it('should normalize 10-digit Indian numbers to E.164 with +91', () => {
      expect(service.normalizeToE164('9876543210')).toBe('+919876543210');
      expect(service.normalizeToE164('98765 43210')).toBe('+919876543210');
      expect(service.normalizeToE164('9876-543-210')).toBe('+919876543210');
    });

    it('should strip trunk zero for 11-digit Indian numbers', () => {
      expect(service.normalizeToE164('09876543210')).toBe('+919876543210');
    });

    it('should preserve international numbers with leading plus', () => {
      expect(service.normalizeToE164('+1 (555) 234-5678')).toBe('+15552345678');
      expect(service.normalizeToE164('+44 7911 123456')).toBe('+447911123456');
    });

    it('should convert 00 European prefix to leading plus', () => {
      expect(service.normalizeToE164('00447911123456')).toBe('+447911123456');
    });

    it('should throw BadRequestException for short or invalid phone strings', () => {
      expect(() => service.normalizeToE164('123')).toThrow(BadRequestException);
      expect(() => service.normalizeToE164('')).toThrow(BadRequestException);
      expect(() => service.normalizeToE164('abc')).toThrow(BadRequestException);
    });
  });

  describe('formatForIntellix', () => {
    it('should strip leading plus and non-digits for IntellixAPI recipient', () => {
      expect(service.formatForIntellix('+919876543210')).toBe('919876543210');
      expect(service.formatForIntellix('+15552345678')).toBe('15552345678');
    });
  });

  describe('maskPhoneNumber', () => {
    it('should mask middle digits for privacy', () => {
      expect(service.maskPhoneNumber('+919876543210')).toBe('+91******3210');
      expect(service.maskPhoneNumber('+15552345678')).toBe('+15******5678');
    });
  });
});
