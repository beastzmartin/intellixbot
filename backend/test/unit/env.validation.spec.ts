import { validateEnvironment } from '../../src/config/env.validation';

describe('Environment Validation Unit Tests', () => {
  it('should successfully validate complete environment configuration', () => {
    const config = {
      NODE_ENV: 'development',
      APP_NAME: 'test-backend',
      APP_HOST: '0.0.0.0',
      APP_PORT: 4000,
      API_PREFIX: 'api',
      API_VERSION: 'v1',
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/test_db',
      REDIS_HOST: 'localhost',
      REDIS_PORT: 6379,
    };

    const validated = validateEnvironment(config);
    expect(validated.APP_PORT).toBe(4000);
    expect(validated.DATABASE_URL).toBe('postgresql://user:pass@localhost:5432/test_db');
  });

  it('should throw an informative error when DATABASE_URL is missing', () => {
    const invalidConfig = {
      NODE_ENV: 'development',
      APP_PORT: 4000,
    };

    expect(() => validateEnvironment(invalidConfig)).toThrow(/CONFIG VALIDATION ERROR/);
  });

  it('should throw error when port is out of range', () => {
    const invalidConfig = {
      APP_PORT: 99999,
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/test_db',
    };

    expect(() => validateEnvironment(invalidConfig)).toThrow(/APP_PORT/);
  });
});
