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
    otpCode: { findFirst: jest.Mock; count: jest.Mock; findUnique: jest.Mock };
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
});
