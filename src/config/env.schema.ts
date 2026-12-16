import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  DATABASE_URL: Joi.string().uri().required(),
  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_REFRESH_SECRET: Joi.string().min(32).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('7d'),
  MPIN_PEPPER: Joi.string().min(16).required(),
  ALLOWED_ORIGINS: Joi.string().required(),

  // Full OTP verification settings (all optional with safe defaults)
  OTP_PROVIDER: Joi.string()
    .valid('console', 'semaphore', 'twilio', 'textbee')
    .default('console'),
  OTP_TTL_SECONDS: Joi.number().integer().min(60).max(900).default(300),
  OTP_RESEND_COOLDOWN_SECONDS: Joi.number()
    .integer()
    .min(5)
    .max(300)
    .default(30),
  OTP_MAX_ATTEMPTS: Joi.number().integer().min(3).max(10).default(5),
  OTP_LOCKOUT_SECONDS: Joi.number().integer().min(15).max(900).default(30),
  OTP_HOURLY_LIMIT: Joi.number().integer().min(3).max(50).default(10),
  OTP_IP_RATE_LIMIT: Joi.number().integer().min(10).max(500).default(30),
  OTP_DEV_MODE: Joi.boolean().optional(),
  OTP_EXPOSE_DEV_CODE: Joi.boolean().optional(),
  OTP_REQUIRE_TOKEN: Joi.boolean().default(false),

  // Optional SMS gateway credentials (required when OTP_PROVIDER is 'semaphore' or 'twilio')
  SEMAPHORE_API_KEY: Joi.string().trim().when('OTP_PROVIDER', {
    is: 'semaphore',
    then: Joi.string().trim().min(1).required(),
    otherwise: Joi.string().allow('').optional(),
  }),
  SEMAPHORE_SENDER_NAME: Joi.string().trim().max(11).allow('').optional(),
  TWILIO_ACCOUNT_SID: Joi.string().trim().when('OTP_PROVIDER', {
    is: 'twilio',
    then: Joi.string()
      .trim()
      .pattern(/^AC[a-fA-F0-9]{32}$/, 'Twilio Account SID (AC...)')
      .required(),
    otherwise: Joi.string().allow('').optional(),
  }),
  TWILIO_AUTH_TOKEN: Joi.string().trim().when('OTP_PROVIDER', {
    is: 'twilio',
    then: Joi.string().trim().min(16).required(),
    otherwise: Joi.string().allow('').optional(),
  }),
  TWILIO_FROM_NUMBER: Joi.string().trim().when('OTP_PROVIDER', {
    is: 'twilio',
    then: Joi.string()
      .trim()
      .when('TWILIO_MESSAGING_SERVICE_SID', {
        is: Joi.string().trim().min(1),
        then: Joi.string().allow('').optional(),
        otherwise: Joi.string()
          .trim()
          .pattern(/^\+\d{7,15}$/, 'E.164 phone number (+1...)')
          .required(),
      }),
    otherwise: Joi.string().allow('').optional(),
  }),
  TWILIO_MESSAGING_SERVICE_SID: Joi.string().trim().allow('').optional(),

  // TextBee Android SMS Gateway credentials (required when OTP_PROVIDER is 'textbee')
  TEXTBEE_API_KEY: Joi.string().trim().when('OTP_PROVIDER', {
    is: 'textbee',
    then: Joi.string().trim().min(1).required(),
    otherwise: Joi.string().allow('').optional(),
  }),
  TEXTBEE_DEVICE_ID: Joi.string().trim().allow('').optional(),
  TEXTBEE_SIM_SLOT_INDEX: Joi.number().integer().min(0).max(1).optional(),
});
