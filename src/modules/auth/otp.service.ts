import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomInt } from 'crypto';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import appConfig from '../../config/app.config';
import jwtConfig from '../../config/jwt.config';
import { PrismaService } from '../prisma/prisma.service';
import { SendOtpDto } from './dto/send-otp.dto';
import { OtpPurpose, VerifyOtpDto } from './dto/verify-otp.dto';

interface LockedOtpRow {
  id: string;
  phone_number: string;
  user_id: string | null;
  code_hash: string;
  purpose: string;
  attempts: number;
  max_attempts: number;
  expires_at: Date;
  verified_at: Date | null;
  consumed_at: Date | null;
}

interface OtpTokenClaims {
  otpId?: string;
  phone?: string;
  purpose?: OtpPurpose;
  userId?: string | null;
  kind?: string;
}

const IP_WINDOW_MS = 15 * 60 * 1000;
const EXPIRED_OTP_RETENTION_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private readonly ipHits = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    @Inject(appConfig.KEY)
    private readonly appCfg: ConfigType<typeof appConfig>,
    @Inject(jwtConfig.KEY)
    private readonly jwtCfg: ConfigType<typeof jwtConfig>,
  ) {}

  async sendOtp(
    dto: SendOtpDto,
    ipAddress: string | null,
    authHeader?: string,
  ) {
    const now = new Date();
    const otpCfg = this.appCfg.otp;

    this.enforceIpRateLimit(ipAddress, now.getTime());

    let boundUserId: string | null = null;

    if (dto.purpose === 'register') {
      const existing = await this.prisma.user.findUnique({
        where: { phone_number: dto.phone_number },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          error: 'PHONE_ALREADY_REGISTERED',
          message: 'Phone number already registered.',
        });
      }
    } else if (dto.purpose === 'forgot_mpin') {
      const user = await this.prisma.user.findUnique({
        where: { phone_number: dto.phone_number },
        select: { id: true, status: true },
      });
      // Anti-enumeration: return 200 without sending SMS or storing a row when unknown
      if (!user || user.status !== 'active') {
        return {
          sent: true,
          cooldown_seconds: otpCfg.resendCooldownSeconds,
          expires_in_seconds: otpCfg.ttlSeconds,
        };
      }
      boundUserId = user.id;
    } else if (dto.purpose === 'cash_out') {
      const authenticated = await this.verifyCashOutCaller(
        authHeader,
        dto.phone_number,
      );
      boundUserId = authenticated.userId;
    }

    // 1. Enforce resend cooldown per (phone_number, purpose)
    const latest = await this.prisma.otpCode.findFirst({
      where: {
        phone_number: dto.phone_number,
        purpose: dto.purpose,
      },
      orderBy: { created_at: 'desc' },
      select: { created_at: true },
    });

    if (latest) {
      const elapsedSeconds = (now.getTime() - latest.created_at.getTime()) / 1000;
      if (elapsedSeconds < otpCfg.resendCooldownSeconds) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(otpCfg.resendCooldownSeconds - elapsedSeconds),
        );
        throw new HttpException(
          {
            error: 'OTP_COOLDOWN',
            message: `Please wait ${retryAfterSeconds} seconds before requesting a new code.`,
            retryAfterSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    // 2. Enforce rolling 1-hour rate limit per (phone_number, purpose)
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const recentCount = await this.prisma.otpCode.count({
      where: {
        phone_number: dto.phone_number,
        purpose: dto.purpose,
        created_at: { gte: oneHourAgo },
      },
    });
    if (recentCount >= otpCfg.hourlyLimit) {
      throw new HttpException(
        {
          error: 'OTP_RATE_LIMITED',
          message:
            'Too many verification codes requested. Please try again later.',
          retryAfterSeconds: 300,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 3. Generate zero-padded cryptographic 6-digit OTP and hash with Argon2id + MPIN_PEPPER
    const rawCode = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = await this.hashOtpCode(rawCode);
    const expiresAt = new Date(now.getTime() + otpCfg.ttlSeconds * 1000);

    // 4. Atomically invalidate prior unverified codes, persist the new row, and write audit log
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.otpCode.updateMany({
        where: {
          phone_number: dto.phone_number,
          purpose: dto.purpose,
          verified_at: null,
          expires_at: { gt: now },
        },
        data: { expires_at: now },
      });

      const otpRow = await tx.otpCode.create({
        data: {
          phone_number: dto.phone_number,
          user_id: boundUserId,
          code_hash: codeHash,
          purpose: dto.purpose,
          attempts: 0,
          max_attempts: otpCfg.maxAttempts,
          expires_at: expiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: boundUserId,
          action: 'OTP_SENT',
          entity: 'otp_code',
          entity_id: otpRow.id,
          ip_address: ipAddress,
        },
      });

      return otpRow;
    });

    // Opportunistically prune old expired OTP rows (> 24h old)
    const pruneCutoff = new Date(now.getTime() - EXPIRED_OTP_RETENTION_MS);
    void this.prisma.otpCode
      .deleteMany({
        where: { expires_at: { lt: pruneCutoff } },
      })
      .catch(() => undefined);

    // 5. Dispatch OTP via configured provider (console | semaphore | twilio).
    // If SMS delivery fails, delete the newly created otp_codes row so the user is not
    // stuck behind a 30s cooldown for a code that was never delivered.
    try {
      await this.deliverOtp(dto.phone_number, rawCode, dto.purpose, created.id);
    } catch (err) {
      await this.prisma.otpCode
        .delete({ where: { id: created.id } })
        .catch(() => undefined);
      throw err;
    }

    return {
      sent: true,
      cooldown_seconds: otpCfg.resendCooldownSeconds,
      expires_in_seconds: otpCfg.ttlSeconds,
      ...(otpCfg.exposeDevCode ? { dev_code: rawCode } : {}),
    };
  }

  async verifyOtp(
    dto: VerifyOtpDto,
    ipAddress: string | null,
    authHeader?: string,
  ) {
    const now = new Date();
    const otpCfg = this.appCfg.otp;

    this.enforceIpRateLimit(ipAddress, now.getTime());

    let expectedUserId: string | null = null;
    if (dto.purpose === 'cash_out') {
      const authenticated = await this.verifyCashOutCaller(
        authHeader,
        dto.phone_number,
      );
      expectedUserId = authenticated.userId;
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedOtpRow[]>`
        SELECT id, phone_number, user_id, code_hash, purpose, attempts, max_attempts, expires_at, verified_at, consumed_at
        FROM otp_codes
        WHERE phone_number = ${dto.phone_number}
          AND purpose = ${dto.purpose}
          AND verified_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE
      `;

      const row = rows[0];
      if (!row || row.expires_at <= now) {
        return { status: 'expired' as const };
      }

      if (expectedUserId && row.user_id && row.user_id !== expectedUserId) {
        return { status: 'expired' as const };
      }

      if (Number(row.attempts) >= Number(row.max_attempts)) {
        return { status: 'locked' as const };
      }

      const valid = await this.verifyOtpHash(row.code_hash, dto.code);
      if (!valid) {
        const nextAttempts = Number(row.attempts) + 1;
        const lockedNow = nextAttempts >= Number(row.max_attempts);

        await tx.otpCode.update({
          where: { id: row.id },
          data: {
            attempts: nextAttempts,
            ...(lockedNow ? { expires_at: now } : {}),
          },
        });

        if (lockedNow) {
          const user = expectedUserId
            ? { id: expectedUserId }
            : await tx.user.findUnique({
                where: { phone_number: dto.phone_number },
                select: { id: true },
              });
          await tx.auditLog.create({
            data: {
              user_id: user?.id ?? null,
              action: 'OTP_LOCKOUT',
              entity: 'otp_code',
              entity_id: row.id,
              ip_address: ipAddress,
            },
          });
          return { status: 'locked' as const };
        }

        return {
          status: 'invalid' as const,
          remainingAttempts: Number(row.max_attempts) - nextAttempts,
        };
      }

      await tx.otpCode.update({
        where: { id: row.id },
        data: {
          verified_at: now,
          ...(expectedUserId && !row.user_id ? { user_id: expectedUserId } : {}),
        },
      });

      const user = expectedUserId
        ? { id: expectedUserId }
        : await tx.user.findUnique({
            where: { phone_number: dto.phone_number },
            select: { id: true },
          });
      await tx.auditLog.create({
        data: {
          user_id: user?.id ?? null,
          action: 'OTP_VERIFIED',
          entity: 'otp_code',
          entity_id: row.id,
          ip_address: ipAddress,
        },
      });

      return {
        status: 'verified' as const,
        otpId: row.id,
        userId: expectedUserId ?? row.user_id ?? null,
      };
    });

    if (outcome.status === 'expired') {
      throw new BadRequestException({
        error: 'OTP_EXPIRED',
        message: 'Verification code expired or not requested.',
      });
    }

    if (outcome.status === 'locked') {
      throw new HttpException(
        {
          error: 'OTP_LOCKED',
          message:
            'Too many incorrect verification codes. Request a new code and try again.',
          retryAfterSeconds: otpCfg.lockoutSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (outcome.status === 'invalid') {
      throw new BadRequestException({
        error: 'INVALID_OTP',
        message: 'Invalid verification code.',
      });
    }

    const verificationToken = await this.jwtService.signAsync(
      {
        otpId: outcome.otpId,
        phone: dto.phone_number,
        purpose: dto.purpose,
        userId: outcome.userId,
        kind: 'otp_verification',
      },
      {
        secret: this.jwtCfg.accessSecret,
        expiresIn: '10m',
        algorithm: 'HS256',
      },
    );

    return {
      verified: true,
      verification_token: verificationToken,
    };
  }

  /**
   * Validates a single-use verification token against PostgreSQL without
   * consuming it yet (so callers can verify MPIN first and consume atomically
   * inside the committing transaction).
   * NOTE: Error text intentionally omits the underscore identifier
   * `verification_token` so legacy frontend fallback logic is never triggered.
   */
  async validateVerificationToken(
    token: string,
    expectedPhone: string,
    expectedPurpose: OtpPurpose,
    expectedUserId?: string,
  ): Promise<string> {
    let claims: OtpTokenClaims;
    try {
      claims = await this.jwtService.verifyAsync<OtpTokenClaims>(token, {
        secret: this.jwtCfg.accessSecret,
        algorithms: ['HS256'],
      });
    } catch {
      throw new BadRequestException({
        error: 'INVALID_VERIFICATION_TOKEN',
        message: 'Invalid or expired verification token.',
      });
    }

    if (
      claims.kind !== 'otp_verification' ||
      claims.purpose !== expectedPurpose ||
      claims.phone !== expectedPhone ||
      !claims.otpId ||
      (expectedPurpose === 'cash_out' &&
        expectedUserId &&
        claims.userId !== expectedUserId)
    ) {
      throw new BadRequestException({
        error: 'INVALID_VERIFICATION_TOKEN',
        message: 'Invalid or expired verification token.',
      });
    }

    const otpRow = await this.prisma.otpCode.findUnique({
      where: { id: claims.otpId },
      select: {
        id: true,
        phone_number: true,
        user_id: true,
        purpose: true,
        verified_at: true,
        consumed_at: true,
      },
    });

    if (
      !otpRow ||
      otpRow.phone_number !== expectedPhone ||
      otpRow.purpose !== expectedPurpose ||
      !otpRow.verified_at ||
      otpRow.consumed_at !== null ||
      (expectedPurpose === 'cash_out' &&
        expectedUserId &&
        otpRow.user_id !== expectedUserId)
    ) {
      throw new BadRequestException({
        error: 'INVALID_VERIFICATION_TOKEN',
        message: 'Invalid or expired verification token.',
      });
    }

    return otpRow.id;
  }

  /**
   * Validates verification_token when provided, or enforces its presence when
   * OTP_REQUIRE_TOKEN=true. Returns otp_codes.id to consume inside the commit tx.
   */
  async resolveTokenForAction(
    token: string | undefined,
    expectedPhone: string,
    expectedPurpose: OtpPurpose,
    expectedUserId?: string,
  ): Promise<string | null> {
    if (token) {
      return this.validateVerificationToken(
        token,
        expectedPhone,
        expectedPurpose,
        expectedUserId,
      );
    }
    if (this.appCfg.otp.requireToken) {
      throw new BadRequestException({
        error: 'OTP_VERIFICATION_REQUIRED',
        message:
          'One-time code verification is required before completing this action.',
      });
    }
    return null;
  }

  /**
   * Atomically marks a verified otp_codes row as consumed inside an active
   * Prisma transaction and writes an OTP_TOKEN_CONSUMED audit log.
   */
  async consumeOtpInTx(
    tx: Prisma.TransactionClient,
    otpId: string,
    userId: string | null = null,
    ipAddress: string | null = null,
  ): Promise<void> {
    const updated = await tx.otpCode.updateMany({
      where: {
        id: otpId,
        verified_at: { not: null },
        consumed_at: null,
      },
      data: { consumed_at: new Date() },
    });

    if (updated.count !== 1) {
      throw new BadRequestException({
        error: 'INVALID_VERIFICATION_TOKEN',
        message: 'Invalid or expired verification token.',
      });
    }

    await tx.auditLog.create({
      data: {
        user_id: userId,
        action: 'OTP_TOKEN_CONSUMED',
        entity: 'otp_code',
        entity_id: otpId,
        ip_address: ipAddress,
      },
    });
  }

  private async verifyCashOutCaller(
    authHeader: string | undefined,
    requestedPhone: string,
  ): Promise<{ userId: string }> {
    const match = authHeader?.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) {
      throw new UnauthorizedException(
        'Authentication required for cash-out verification.',
      );
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(match[1].trim(), {
        secret: this.jwtCfg.accessSecret,
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        phone_number: true,
        status: true,
        account: { select: { status: true } },
      },
    });

    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('User account is unavailable.');
    }

    if (user.phone_number !== requestedPhone) {
      throw new ForbiddenException({
        error: 'PHONE_MISMATCH',
        message: 'Phone number does not match the authenticated user.',
      });
    }

    if (user.account && user.account.status !== 'active') {
      const statusLabel =
        user.account.status === 'frozen'
          ? 'Account is frozen.'
          : 'Account is closed.';
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message: statusLabel,
      });
    }

    return { userId: user.id };
  }

  private enforceIpRateLimit(ipAddress: string | null, nowMs: number): void {
    if (!ipAddress) return;
    const limit = this.appCfg.otp.ipRateLimit;
    const cutoff = nowMs - IP_WINDOW_MS;
    const existing = (this.ipHits.get(ipAddress) ?? []).filter(
      (ts) => ts > cutoff,
    );

    if (existing.length >= limit) {
      const oldest = existing[0] ?? nowMs;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + IP_WINDOW_MS - nowMs) / 1000),
      );
      this.ipHits.set(ipAddress, existing);
      throw new HttpException(
        {
          error: 'OTP_IP_RATE_LIMITED',
          message: 'Too many OTP requests from this network. Try again later.',
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    existing.push(nowMs);
    this.ipHits.set(ipAddress, existing);

    // Prevent unbounded growth of the map
    if (this.ipHits.size > 5000) {
      for (const [key, timestamps] of this.ipHits.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.ipHits.delete(key);
        }
      }
    }
  }

  private async hashOtpCode(rawCode: string): Promise<string> {
    return argon2.hash(rawCode + this.appCfg.mpinPepper, {
      type: argon2.argon2id,
    });
  }

  private async verifyOtpHash(
    codeHash: string,
    rawCode: string,
  ): Promise<boolean> {
    try {
      return await argon2.verify(codeHash, rawCode + this.appCfg.mpinPepper);
    } catch {
      return false;
    }
  }

  private maskPhone(phone: string): string {
    return `${phone.slice(0, 6)}****${phone.slice(-3)}`;
  }

  private async deliverOtp(
    phoneNumber: string,
    code: string,
    purpose: OtpPurpose,
    otpId: string,
  ): Promise<void> {
    const otpCfg = this.appCfg.otp;
    const ttlMins = Math.max(1, Math.round(otpCfg.ttlSeconds / 60));
    const smsText = `Your Pocketly code is ${code}. It expires in ${ttlMins} minutes. Never share it.`;

    if (otpCfg.provider === 'semaphore') {
      if (!otpCfg.semaphoreApiKey) {
        throw new InternalServerErrorException(
          'OTP_PROVIDER is set to semaphore but SEMAPHORE_API_KEY is missing.',
        );
      }

      const semaphoreMessage = `Your Pocketly code is {otp}. It expires in ${ttlMins} minutes. Never share it.`;
      const payload = new URLSearchParams({
        apikey: otpCfg.semaphoreApiKey,
        number: phoneNumber.replace(/^\+/, ''),
        message: semaphoreMessage,
        code,
        ...(otpCfg.semaphoreSenderName
          ? { sendername: otpCfg.semaphoreSenderName }
          : {}),
      });

      const response = await fetch('https://api.semaphore.co/api/v4/otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: payload.toString(),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        this.logger.error(
          `Semaphore SMS delivery failed (status ${response.status}) for otpId=${otpId}: ${errBody.slice(0, 300)}`,
        );
        throw new InternalServerErrorException(
          'Unable to send verification code via SMS right now. Please try again.',
        );
      }

      this.logger.log(
        `OTP dispatched via Semaphore to ${this.maskPhone(phoneNumber)} (${purpose})`,
      );
      return;
    }

    if (otpCfg.provider === 'twilio') {
      if (
        !otpCfg.twilioAccountSid ||
        !otpCfg.twilioAuthToken ||
        (!otpCfg.twilioFromNumber && !otpCfg.twilioMessagingServiceSid)
      ) {
        throw new InternalServerErrorException(
          'OTP_PROVIDER is set to twilio but Twilio credentials are incomplete.',
        );
      }

      const authHeader = Buffer.from(
        `${otpCfg.twilioAccountSid}:${otpCfg.twilioAuthToken}`,
      ).toString('base64');

      const payload = new URLSearchParams({
        To: phoneNumber,
        Body: smsText,
        ...(otpCfg.twilioMessagingServiceSid
          ? { MessagingServiceSid: otpCfg.twilioMessagingServiceSid }
          : { From: otpCfg.twilioFromNumber }),
      });

      let response: Response;
      try {
        response = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(otpCfg.twilioAccountSid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${authHeader}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: payload.toString(),
            signal: AbortSignal.timeout(10_000),
          },
        );
      } catch (networkErr) {
        this.logger.error(
          `Twilio SMS network/timeout error for otpId=${otpId}: ${networkErr instanceof Error ? networkErr.message : 'unknown'}`,
        );
        throw new InternalServerErrorException(
          'Unable to reach SMS gateway right now. Please try again.',
        );
      }

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        let twilioCode: number | undefined;
        try {
          const parsed = JSON.parse(errBody) as { code?: number };
          twilioCode = parsed.code;
        } catch {
          // non-JSON response
        }

        if (twilioCode === 21408) {
          this.logger.error(
            `Twilio SMS blocked by Geo Permissions (code 21408) for otpId=${otpId}. Enable Philippines (+63) in Twilio Console -> Messaging -> Settings -> Geo Permissions.`,
          );
        } else {
          this.logger.error(
            `Twilio SMS delivery failed (status ${response.status}, code=${twilioCode ?? 'unknown'}) for otpId=${otpId}: ${errBody.slice(0, 300)}`,
          );
        }

        if (twilioCode === 21608) {
          throw new BadRequestException({
            error: 'TWILIO_TRIAL_UNVERIFIED_NUMBER',
            message:
              'This mobile number is not verified for SMS on the trial account. Please use a verified number.',
          });
        }
        if (twilioCode === 21211) {
          throw new BadRequestException({
            error: 'INVALID_PHONE_NUMBER',
            message: 'This mobile number cannot receive SMS messages.',
          });
        }

        throw new InternalServerErrorException(
          'Unable to send verification code via SMS right now. Please try again.',
        );
      }

      this.logger.log(
        `OTP dispatched via Twilio to ${this.maskPhone(phoneNumber)} (${purpose})`,
      );
      return;
    }

    if (otpCfg.provider === 'textbee') {
      if (!otpCfg.textbeeApiKey) {
        throw new InternalServerErrorException(
          'OTP_PROVIDER is set to textbee but TEXTBEE_API_KEY is missing.',
        );
      }

      const bodyPayload: Record<string, unknown> = {
        recipients: [phoneNumber],
        message: smsText,
        ...(otpCfg.textbeeDeviceId ? { deviceId: otpCfg.textbeeDeviceId } : {}),
        ...(otpCfg.textbeeSimSlotIndex !== undefined
          ? { simSlotIndex: otpCfg.textbeeSimSlotIndex }
          : {}),
      };

      const sendToTextbee = async (url: string, body: Record<string, unknown>) =>
        fetch(url, {
          method: 'POST',
          headers: {
            'x-api-key': otpCfg.textbeeApiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });

      let response: Response;
      try {
        response = await sendToTextbee(
          'https://api.textbee.dev/api/v1/gateway/send-sms',
          bodyPayload,
        );
        // Fallback to legacy device-scoped URL if primary route returns 404
        if (response.status === 404 && otpCfg.textbeeDeviceId) {
          response = await sendToTextbee(
            `https://api.textbee.dev/api/v1/gateway/devices/${encodeURIComponent(otpCfg.textbeeDeviceId)}/send-sms`,
            {
              recipients: [phoneNumber],
              message: smsText,
              ...(otpCfg.textbeeSimSlotIndex !== undefined
                ? { simSlotIndex: otpCfg.textbeeSimSlotIndex }
                : {}),
            },
          );
        }
      } catch (networkErr) {
        this.logger.error(
          `TextBee SMS network/timeout error for otpId=${otpId}: ${networkErr instanceof Error ? networkErr.message : 'unknown'}`,
        );
        throw new InternalServerErrorException(
          'Unable to reach SMS gateway right now. Please try again.',
        );
      }

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        this.logger.error(
          `TextBee SMS delivery failed (status ${response.status}) for otpId=${otpId}: ${errBody.slice(0, 300)}`,
        );
        throw new InternalServerErrorException(
          'Unable to send verification code via SMS right now. Please try again.',
        );
      }

      this.logger.log(
        `OTP dispatched via TextBee to ${this.maskPhone(phoneNumber)} (${purpose})`,
      );
      return;
    }

    // Default console provider (never prints plaintext code unless OTP_DEV_MODE is enabled)
    if (otpCfg.exposeDevCode) {
      this.logger.log(
        `[OTP:${purpose}] ${this.maskPhone(phoneNumber)} -> code=${code} (expires in ${otpCfg.ttlSeconds}s)`,
      );
    } else {
      this.logger.log(
        `[OTP:${purpose}] Generated OTP ${otpId} for ${this.maskPhone(phoneNumber)} (console provider; set OTP_PROVIDER=textbee|semaphore|twilio for live SMS)`,
      );
    }
  }
}
