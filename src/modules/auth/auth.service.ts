import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { Account, Prisma, User } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomInt } from 'crypto';
import {
  JwtPayload,
  UserRole,
} from '../../common/interfaces/jwt-payload.interface';
import appConfig from '../../config/app.config';
import jwtConfig from '../../config/jwt.config';
import { PrismaService } from '../prisma/prisma.service';
import { UserEntity } from '../users/entities/user.entity';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetMpinDto } from './dto/reset-mpin.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { OtpService } from './otp.service';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export const REFRESH_TOKEN_COOKIE_NAME = 'pocketly_refresh_token';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly otpService: OtpService,
    @Inject(appConfig.KEY)
    private readonly appCfg: ConfigType<typeof appConfig>,
    @Inject(jwtConfig.KEY)
    private readonly jwtCfg: ConfigType<typeof jwtConfig>,
  ) {}

  async hashMpin(rawMpin: string): Promise<string> {
    return argon2.hash(rawMpin + this.appCfg.mpinPepper, {
      type: argon2.argon2id,
    });
  }

  async verifyMpinHash(mpinHash: string, rawMpin: string): Promise<boolean> {
    try {
      return await argon2.verify(mpinHash, rawMpin + this.appCfg.mpinPepper);
    } catch {
      return false;
    }
  }

  async register(dto: RegisterDto, ipAddress: string | null) {
    const normalizedEmail = dto.email ? dto.email.trim().toLowerCase() : null;

    const existingPhone = await this.prisma.user.findUnique({
      where: { phone_number: dto.phone_number },
      select: { id: true },
    });
    if (existingPhone) {
      throw new ConflictException({
        error: 'PHONE_ALREADY_REGISTERED',
        message: 'A user with this phone number already exists.',
      });
    }

    if (normalizedEmail) {
      const existingEmail = await this.prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (existingEmail) {
        throw new ConflictException({
          error: 'EMAIL_ALREADY_REGISTERED',
          message: 'A user with this email address already exists.',
        });
      }
    }

    const verifiedOtpId = await this.otpService.resolveTokenForAction(
      dto.verification_token,
      dto.phone_number,
      'register',
    );

    const mpinHash = await this.hashMpin(dto.mpin);

    const { user, account } = await this.prisma.$transaction(async (tx) => {
      const accountNumber = await this.generateUniqueAccountNumber(tx);

      const createdUser = await tx.user.create({
        data: {
          phone_number: dto.phone_number,
          email: normalizedEmail,
          full_name: dto.full_name.trim(),
          mpin_hash: mpinHash,
          role: 'customer',
          status: 'active',
        },
      });

      if (verifiedOtpId) {
        await this.otpService.consumeOtpInTx(
          tx,
          verifiedOtpId,
          createdUser.id,
          ipAddress,
        );
      }

      const createdAccount = await tx.account.create({
        data: {
          user_id: createdUser.id,
          account_number: accountNumber,
          balance: new Prisma.Decimal('0.00'),
          daily_cap: new Prisma.Decimal('500.00'),
          status: 'active',
          req_pin_to_withdraw: true,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: createdUser.id,
          action: 'USER_REGISTERED',
          entity: 'user',
          entity_id: createdUser.id,
          ip_address: ipAddress,
        },
      });

      return { user: createdUser, account: createdAccount };
    });

    const tokens = await this.issueTokens(user, account);

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      user: new UserEntity(user),
      account: {
        id: account.id,
        account_number: account.account_number,
        balance: Number(account.balance.toFixed(2)),
        daily_cap: Number(account.daily_cap.toFixed(2)),
        status: account.status,
        req_pin_to_withdraw: account.req_pin_to_withdraw,
        created_at: account.created_at,
      },
    };
  }

  async login(dto: LoginDto, ipAddress: string | null) {
    const user = await this.prisma.user.findUnique({
      where: { phone_number: dto.phone_number },
      include: { account: true },
    });

    if (!user) {
      // Burn comparable CPU time so unknown phones are not distinguishable by latency.
      await this.hashMpin(dto.mpin);
      throw new UnauthorizedException('Invalid credentials.');
    }

    const now = new Date();
    if (user.locked_until && user.locked_until > now) {
      throw this.buildLockoutException(user.locked_until, now);
    }

    const isValid = await this.verifyMpinHash(user.mpin_hash, dto.mpin);
    if (!isValid) {
      await this.handleFailedMpinAttempt(user, now, ipAddress);
    }

    // Only reveal account status after the caller proved knowledge of the MPIN.
    if (user.status !== 'active') {
      throw new ForbiddenException('User account is not active.');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failed_login_count: 0,
        locked_until: null,
      },
    });

    const tokens = await this.issueTokens(updatedUser, user.account);

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      user: new UserEntity(updatedUser),
    };
  }

  async refresh(refreshToken: string | undefined) {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token cookie is missing.');
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.jwtCfg.refreshSecret,
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { account: true },
    });

    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('User account is unavailable.');
    }

    const now = new Date();
    if (user.locked_until && user.locked_until > now) {
      throw this.buildLockoutException(user.locked_until, now);
    }

    const tokens = await this.issueTokens(user, user.account);
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
    };
  }

  /**
   * Reusable withdrawal MPIN verifier for outgoing transfers and cash-outs.
   * Applies the same 5-attempt lockout policy and AUTH_LOCKOUT audit trail.
   */
  async verifyWithdrawalMpin(
    userId: string,
    rawMpin: string | undefined,
    ipAddress: string | null,
  ): Promise<void> {
    if (!rawMpin) {
      throw new UnauthorizedException({
        error: 'MPIN_REQUIRED',
        message: 'MPIN confirmation is required for this transaction.',
      });
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('User account is unavailable.');
    }

    const now = new Date();
    if (user.locked_until && user.locked_until > now) {
      throw this.buildLockoutException(user.locked_until, now);
    }

    const isValid = await this.verifyMpinHash(user.mpin_hash, rawMpin);
    if (!isValid) {
      await this.handleFailedMpinAttempt(user, now, ipAddress);
    }

    if (user.failed_login_count > 0 || user.locked_until !== null) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failed_login_count: 0, locked_until: null },
      });
    }
  }

  async sendOtp(
    dto: SendOtpDto,
    ipAddress: string | null,
    authHeader?: string,
  ) {
    return this.otpService.sendOtp(dto, ipAddress, authHeader);
  }

  async verifyOtp(
    dto: VerifyOtpDto,
    ipAddress: string | null,
    authHeader?: string,
  ) {
    return this.otpService.verifyOtp(dto, ipAddress, authHeader);
  }

  async resetMpin(dto: ResetMpinDto, ipAddress: string | null) {
    let verifiedOtpId: string;

    if (dto.verification_token) {
      verifiedOtpId = await this.otpService.validateVerificationToken(
        dto.verification_token,
        dto.phone_number,
        'forgot_mpin',
      );
    } else if (dto.code) {
      const verified = await this.otpService.verifyOtp(
        {
          phone_number: dto.phone_number,
          code: dto.code,
          purpose: 'forgot_mpin',
        },
        ipAddress,
      );
      verifiedOtpId = await this.otpService.validateVerificationToken(
        verified.verification_token,
        dto.phone_number,
        'forgot_mpin',
      );
    } else {
      throw new BadRequestException({
        error: 'OTP_VERIFICATION_REQUIRED',
        message: 'A valid verification token or OTP code is required to reset your MPIN.',
      });
    }

    const user = await this.prisma.user.findUnique({
      where: { phone_number: dto.phone_number },
    });
    if (!user) {
      throw new NotFoundException({
        error: 'USER_NOT_FOUND',
        message: 'No account found with that mobile number.',
      });
    }
    if (user.status !== 'active') {
      throw new ForbiddenException('User account is not active.');
    }

    const newMpinHash = await this.hashMpin(dto.new_mpin);

    await this.prisma.$transaction(async (tx) => {
      await this.otpService.consumeOtpInTx(
        tx,
        verifiedOtpId,
        user.id,
        ipAddress,
      );

      await tx.user.update({
        where: { id: user.id },
        data: {
          mpin_hash: newMpinHash,
          failed_login_count: 0,
          locked_until: null,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: user.id,
          action: 'MPIN_RESET',
          entity: 'user',
          entity_id: user.id,
          ip_address: ipAddress,
        },
      });
    });

    return { ok: true };
  }

  private buildLockoutException(lockedUntil: Date, now: Date): HttpException {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000),
    );
    return new HttpException(
      {
        error: 'ACCOUNT_LOCKED',
        message: 'Account temporarily locked. Try again later.',
        retryAfterSeconds,
      },
      HttpStatus.LOCKED,
    );
  }

  private async handleFailedMpinAttempt(
    user: User,
    now: Date,
    ipAddress: string | null,
  ): Promise<never> {
    // Lock the user row so concurrent bad attempts cannot read the same stale
    // counter and under-count towards the 5-strike lockout.
    const isLockout = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ failed_login_count: number; locked_until: Date | null }>
      >`
        SELECT failed_login_count, locked_until
        FROM users
        WHERE id = ${user.id}::uuid
        FOR UPDATE
      `;
      const current = rows[0];

      if (current?.locked_until && current.locked_until > now) {
        return true; // already locked by a concurrent request
      }

      const previousAttempts = current
        ? Number(current.failed_login_count)
        : 0;
      const attempts =
        current?.locked_until && current.locked_until <= now
          ? 1
          : previousAttempts + 1;
      const lockNow = attempts >= MAX_FAILED_ATTEMPTS;

      await tx.user.update({
        where: { id: user.id },
        data: {
          failed_login_count: attempts,
          locked_until: lockNow
            ? new Date(now.getTime() + LOCKOUT_DURATION_MS)
            : null,
        },
      });

      if (lockNow) {
        await tx.auditLog.create({
          data: {
            user_id: user.id,
            action: 'AUTH_LOCKOUT',
            entity: 'user',
            entity_id: user.id,
            ip_address: ipAddress,
          },
        });
      }

      return lockNow;
    });

    if (isLockout) {
      throw new HttpException(
        {
          error: 'ACCOUNT_LOCKED',
          message: 'Too many failed attempts. Locked for 15 minutes.',
          retryAfterSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
        },
        HttpStatus.LOCKED,
      );
    }

    throw new UnauthorizedException('Invalid credentials.');
  }

  private async issueTokens(
    user: User,
    account: Account | null,
  ): Promise<TokenPair> {
    const payload: JwtPayload = {
      sub: user.id,
      phone: user.phone_number,
      role: user.role as UserRole,
      acct: account?.id ?? null,
    };

    const accessOptions: JwtSignOptions = {
      secret: this.jwtCfg.accessSecret,
      expiresIn: this.jwtCfg.accessExpiresIn as JwtSignOptions['expiresIn'],
      algorithm: 'HS256',
    };

    const refreshOptions: JwtSignOptions = {
      secret: this.jwtCfg.refreshSecret,
      expiresIn: this.jwtCfg.refreshExpiresIn as JwtSignOptions['expiresIn'],
      algorithm: 'HS256',
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, accessOptions),
      this.jwtService.signAsync(payload, refreshOptions),
    ]);

    return {
      accessToken,
      refreshToken,
      expiresIn: this.jwtCfg.accessExpiresIn,
    };
  }

  private async generateUniqueAccountNumber(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = `10${randomInt(10000000, 99999999)}`;
      const exists = await tx.account.findUnique({
        where: { account_number: candidate },
        select: { id: true },
      });
      if (!exists) {
        return candidate;
      }
    }

    throw new InternalServerErrorException(
      'Unable to allocate a unique account number.',
    );
  }
}
