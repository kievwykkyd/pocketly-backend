import { BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OtpService } from './otp.service';
import { PrismaService } from '../prisma/prisma.service';

describe('OtpService', () => {
  const appCfg = {
    nodeEnv: 'test',
    port: 3000,
    allowedOrigins: ['http://localhost:3000'],
    mpinPepper: 'test-pepper-16-chars',
    otp: {
      provider: 'console' as const,
      ttlSeconds: 300,
      resendCooldownSeconds: 30,
      maxAttempts: 5,
      lockoutSeconds: 30,
      hourlyLimit: 10,
      ipRateLimit: 30,
      exposeDevCode: true,
      requireToken: false,
      semaphoreApiKey: '',
      semaphoreSenderName: 'Pocketly',
      twilioAccountSid: '',
      twilioAuthToken: '',
      twilioFromNumber: '',
      twilioMessagingServiceSid: '',
      textbeeApiKey: '',
      textbeeDeviceId: '',
      textbeeSimSlotIndex: undefined as number | undefined,
    },
  };

  const jwtCfg = {
    accessSecret: 'a'.repeat(32),
    refreshSecret: 'b'.repeat(32),
    accessExpiresIn: '15m',
    refreshExpiresIn: '7d',
  };

  let prisma: {
    user: { findUnique: jest.Mock };
    otpCode: {
      findFirst: jest.Mock;
      count: jest.Mock;
      findUnique: jest.Mock;
      delete: jest.Mock;
      deleteMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let jwtService: JwtService;
  let service: OtpService;

  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn() },
      otpCode: {
        findFirst: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        delete: jest.fn().mockResolvedValue(undefined),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: jest.fn(),
    };
    jwtService = new JwtService();
    service = new OtpService(
      prisma as unknown as PrismaService,
      jwtService,
      appCfg,
      jwtCfg,
    );
  });

  it('rejects sendOtp for register when phone is already registered (409)', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    await expect(
      service.sendOtp(
        { phone_number: '+639171111111', purpose: 'register' },
        null,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('prevents account enumeration on forgot_mpin for unknown phone numbers', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const res = await service.sendOtp(
      { phone_number: '+639179999999', purpose: 'forgot_mpin' },
      null,
    );
    expect(res).toEqual({
      sent: true,
      cooldown_seconds: 30,
      expires_in_seconds: 300,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('enforces resend cooldown with 429 and retryAfterSeconds', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.otpCode.findFirst.mockResolvedValue({
      created_at: new Date(Date.now() - 5_000),
    });

    await expect(
      service.sendOtp(
        { phone_number: '+639178888888', purpose: 'register' },
        null,
      ),
    ).rejects.toMatchObject({
      status: 429,
    });
  });

  it('rejects verification_token with mismatched purpose', async () => {
    const token = await jwtService.signAsync(
      {
        otpId: 'otp-1',
        phone: '+639171111111',
        purpose: 'register',
        kind: 'otp_verification',
      },
      { secret: jwtCfg.accessSecret, expiresIn: '10m', algorithm: 'HS256' },
    );

    await expect(
      service.validateVerificationToken(token, '+639171111111', 'cash_out'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects already-consumed verification_token', async () => {
    const token = await jwtService.signAsync(
      {
        otpId: 'otp-1',
        phone: '+639171111111',
        purpose: 'cash_out',
        kind: 'otp_verification',
      },
      { secret: jwtCfg.accessSecret, expiresIn: '10m', algorithm: 'HS256' },
    );
    prisma.otpCode.findUnique.mockResolvedValue({
      id: 'otp-1',
      phone_number: '+639171111111',
      purpose: 'cash_out',
      verified_at: new Date(),
      consumed_at: new Date(),
    });

    await expect(
      service.validateVerificationToken(token, '+639171111111', 'cash_out'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws 400 when OTP_REQUIRE_TOKEN is true and token is omitted', async () => {
    const strictService = new OtpService(
      prisma as unknown as PrismaService,
      jwtService,
      { ...appCfg, otp: { ...appCfg.otp, requireToken: true } },
      jwtCfg,
    );

    await expect(
      strictService.resolveTokenForAction(undefined, '+639171111111', 'cash_out'),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('rejects sendOtp for cash_out without a Bearer JWT (401)', async () => {
    await expect(
      service.sendOtp(
        { phone_number: '+639171111111', purpose: 'cash_out' },
        null,
        undefined,
      ),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('rejects cash_out verification_token bound to a different user_id', async () => {
    const token = await jwtService.signAsync(
      {
        otpId: 'otp-1',
        phone: '+639171111111',
        purpose: 'cash_out',
        userId: 'user-owner',
        kind: 'otp_verification',
      },
      { secret: jwtCfg.accessSecret, expiresIn: '10m', algorithm: 'HS256' },
    );

    await expect(
      service.validateVerificationToken(
        token,
        '+639171111111',
        'cash_out',
        'user-attacker',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('dispatches SMS via Twilio Messages API with Basic Auth and never exposes dev_code', async () => {
    const twilioSid = 'AC' + '1'.repeat(32);
    const twilioToken = 'secret-twilio-auth-token';
    const twilioService = new OtpService(
      prisma as unknown as PrismaService,
      jwtService,
      {
        ...appCfg,
        otp: {
          ...appCfg.otp,
          provider: 'twilio',
          exposeDevCode: false,
          twilioAccountSid: twilioSid,
          twilioAuthToken: twilioToken,
          twilioFromNumber: '+15005550006',
        },
      },
      jwtCfg,
    );

    prisma.user.findUnique.mockResolvedValue(null);
    prisma.otpCode.findFirst.mockResolvedValue(null);
    prisma.otpCode.count.mockResolvedValue(0);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        otpCode: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          create: jest.fn().mockResolvedValue({ id: 'otp-twilio-1' }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      }),
    );

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 201,
      text: jest.fn().mockResolvedValue('{"sid":"SM123"}'),
    } as unknown as Response);

    try {
      const result = await twilioService.sendOtp(
        { phone_number: '+639171234567', purpose: 'register' },
        '127.0.0.1',
      );

      expect(result).toEqual({
        sent: true,
        cooldown_seconds: 30,
        expires_in_seconds: 300,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0]!;
      expect(url).toBe(
        `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
      );
      expect(init?.method).toBe('POST');
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(
        `Basic ${Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64')}`,
      );
      const form = new URLSearchParams(String(init?.body));
      expect(form.get('To')).toBe('+639171234567');
      expect(form.get('From')).toBe('+15005550006');
      expect(form.get('Body')).toMatch(
        /^Your Pocketly code is \d{6}\. It expires in 5 minutes\. Never share it\.$/,
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('rolls back otp_codes row and returns 400 when Twilio trial rejects an unverified number (21608)', async () => {
    const twilioSid = 'AC' + '2'.repeat(32);
    const twilioService = new OtpService(
      prisma as unknown as PrismaService,
      jwtService,
      {
        ...appCfg,
        otp: {
          ...appCfg.otp,
          provider: 'twilio',
          exposeDevCode: false,
          twilioAccountSid: twilioSid,
          twilioAuthToken: 'secret-twilio-auth-token',
          twilioFromNumber: '+15005550006',
        },
      },
      jwtCfg,
    );

    prisma.user.findUnique.mockResolvedValue(null);
    prisma.otpCode.findFirst.mockResolvedValue(null);
    prisma.otpCode.count.mockResolvedValue(0);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        otpCode: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          create: jest.fn().mockResolvedValue({ id: 'otp-failed-1' }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      }),
    );

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 400,
      text: jest
        .fn()
        .mockResolvedValue(
          JSON.stringify({
            code: 21608,
            message: 'The number +639171234567 is unverified.',
          }),
        ),
    } as unknown as Response);

    try {
      await expect(
        twilioService.sendOtp(
          { phone_number: '+639171234567', purpose: 'register' },
          '127.0.0.1',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.otpCode.delete).toHaveBeenCalledWith({
        where: { id: 'otp-failed-1' },
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('dispatches SMS via TextBee gateway API with x-api-key header and never exposes dev_code', async () => {
    const textbeeService = new OtpService(
      prisma as unknown as PrismaService,
      jwtService,
      {
        ...appCfg,
        otp: {
          ...appCfg.otp,
          provider: 'textbee',
          exposeDevCode: false,
          textbeeApiKey: 'tb_api_key_secret',
          textbeeDeviceId: 'dev_android_01',
          textbeeSimSlotIndex: 0,
        },
      },
      jwtCfg,
    );

    prisma.user.findUnique.mockResolvedValue(null);
    prisma.otpCode.findFirst.mockResolvedValue(null);
    prisma.otpCode.count.mockResolvedValue(0);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        otpCode: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          create: jest.fn().mockResolvedValue({ id: 'otp-textbee-1' }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      }),
    );

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 201,
      text: jest.fn().mockResolvedValue('{"data":{"success":true}}'),
    } as unknown as Response);

    try {
      const result = await textbeeService.sendOtp(
        { phone_number: '+639171234567', purpose: 'register' },
        '127.0.0.1',
      );

      expect(result).toEqual({
        sent: true,
        cooldown_seconds: 30,
        expires_in_seconds: 300,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0]!;
      expect(url).toBe('https://api.textbee.dev/api/v1/gateway/send-sms');
      expect(init?.method).toBe('POST');
      const headers = init?.headers as Record<string, string>;
      expect(headers['x-api-key']).toBe('tb_api_key_secret');
      expect(headers['Content-Type']).toBe('application/json');
      const parsed = JSON.parse(String(init?.body)) as {
        recipients: string[];
        message: string;
        deviceId: string;
        simSlotIndex: number;
      };
      expect(parsed.recipients).toEqual(['+639171234567']);
      expect(parsed.deviceId).toBe('dev_android_01');
      expect(parsed.simSlotIndex).toBe(0);
      expect(parsed.message).toMatch(
        /^Your Pocketly code is \d{6}\. It expires in 5 minutes\. Never share it\.$/,
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
