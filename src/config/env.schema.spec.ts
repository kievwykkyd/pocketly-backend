import { envValidationSchema } from './env.schema';

describe('envValidationSchema', () => {
  const validEnv = {
    NODE_ENV: 'development',
    PORT: 3000,
    DATABASE_URL: 'postgresql://pocketly:secret@localhost:5432/pocketly',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    MPIN_PEPPER: 'c'.repeat(16),
    ALLOWED_ORIGINS: 'http://localhost:3000',
  };

  it('accepts valid environment configuration', () => {
    const { error, value } = envValidationSchema.validate(validEnv);
    expect(error).toBeUndefined();
    expect(value.PORT).toBe(3000);
  });

  it('rejects JWT secrets shorter than 32 characters', () => {
    const { error } = envValidationSchema.validate({
      ...validEnv,
      JWT_ACCESS_SECRET: 'too-short',
    });
    expect(error).toBeDefined();
    expect(error?.message).toContain('JWT_ACCESS_SECRET');
  });

  it('rejects MPIN_PEPPER shorter than 16 characters', () => {
    const { error } = envValidationSchema.validate({
      ...validEnv,
      MPIN_PEPPER: 'short-pepper',
    });
    expect(error).toBeDefined();
    expect(error?.message).toContain('MPIN_PEPPER');
  });

  it('rejects missing ALLOWED_ORIGINS or DATABASE_URL', () => {
    const { error } = envValidationSchema.validate({
      ...validEnv,
      ALLOWED_ORIGINS: undefined,
      DATABASE_URL: undefined,
    });
    expect(error).toBeDefined();
  });

  it('requires valid Twilio credentials when OTP_PROVIDER is twilio', () => {
    const missingCreds = envValidationSchema.validate({
      ...validEnv,
      OTP_PROVIDER: 'twilio',
    });
    expect(missingCreds.error).toBeDefined();

    const validTwilio = envValidationSchema.validate({
      ...validEnv,
      OTP_PROVIDER: 'twilio',
      TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32),
      TWILIO_AUTH_TOKEN: 't'.repeat(32),
      TWILIO_FROM_NUMBER: '+15005550006',
    });
    expect(validTwilio.error).toBeUndefined();
  });

  it('requires TEXTBEE_API_KEY when OTP_PROVIDER is textbee', () => {
    const missingKey = envValidationSchema.validate({
      ...validEnv,
      OTP_PROVIDER: 'textbee',
    });
    expect(missingKey.error).toBeDefined();

    const validTextbee = envValidationSchema.validate({
      ...validEnv,
      OTP_PROVIDER: 'textbee',
      TEXTBEE_API_KEY: 'tb_live_123456',
      TEXTBEE_DEVICE_ID: 'device-abc-123',
      TEXTBEE_SIM_SLOT_INDEX: 0,
    });
    expect(validTextbee.error).toBeUndefined();
  });
});
