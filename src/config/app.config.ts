import { registerAs } from '@nestjs/config';

export default registerAs('app', () => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const otpProvider = (process.env.OTP_PROVIDER ?? 'console') as
    | 'console'
    | 'semaphore'
    | 'twilio'
    | 'textbee';
  const rawExpose = process.env.OTP_DEV_MODE ?? process.env.OTP_EXPOSE_DEV_CODE;
  const otpExposeDevCode =
    otpProvider === 'console' &&
    (rawExpose !== undefined
      ? rawExpose === 'true'
      : nodeEnv !== 'production');

  return {
    nodeEnv,
    port: parseInt(process.env.PORT ?? '3000', 10),
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    mpinPepper: process.env.MPIN_PEPPER!,
    otp: {
      provider: otpProvider,
      ttlSeconds: parseInt(process.env.OTP_TTL_SECONDS ?? '300', 10),
      resendCooldownSeconds: parseInt(
        process.env.OTP_RESEND_COOLDOWN_SECONDS ?? '30',
        10,
      ),
      maxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS ?? '5', 10),
      lockoutSeconds: parseInt(process.env.OTP_LOCKOUT_SECONDS ?? '30', 10),
      hourlyLimit: parseInt(process.env.OTP_HOURLY_LIMIT ?? '10', 10),
      ipRateLimit: parseInt(process.env.OTP_IP_RATE_LIMIT ?? '30', 10),
      exposeDevCode: otpExposeDevCode,
      requireToken: process.env.OTP_REQUIRE_TOKEN === 'true',
      semaphoreApiKey: (process.env.SEMAPHORE_API_KEY ?? '').trim(),
      semaphoreSenderName: (process.env.SEMAPHORE_SENDER_NAME ?? '').trim(),
      twilioAccountSid: (process.env.TWILIO_ACCOUNT_SID ?? '').trim(),
      twilioAuthToken: (process.env.TWILIO_AUTH_TOKEN ?? '').trim(),
      twilioFromNumber: (process.env.TWILIO_FROM_NUMBER ?? '').trim(),
      twilioMessagingServiceSid: (
        process.env.TWILIO_MESSAGING_SERVICE_SID ?? ''
      ).trim(),
      textbeeApiKey: (process.env.TEXTBEE_API_KEY ?? '').trim(),
      textbeeDeviceId: (process.env.TEXTBEE_DEVICE_ID ?? '').trim(),
      textbeeSimSlotIndex:
        process.env.TEXTBEE_SIM_SLOT_INDEX !== undefined &&
        process.env.TEXTBEE_SIM_SLOT_INDEX.trim() !== ''
          ? parseInt(process.env.TEXTBEE_SIM_SLOT_INDEX.trim(), 10)
          : undefined,
    },
  };
});
