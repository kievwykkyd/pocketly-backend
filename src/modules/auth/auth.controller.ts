import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../common/decorators';
import { extractClientIp } from '../../common/utils/ip.util';
import appConfig from '../../config/app.config';
import { AuthService, REFRESH_TOKEN_COOKIE_NAME } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetMpinDto } from './dto/reset-mpin.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';

const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Inject(appConfig.KEY)
    private readonly appCfg: ConfigType<typeof appConfig>,
  ) {}

  @Public()
  @Post('register')
  @ApiOperation({
    summary: 'Register a student account and initialize a 10-digit bank account',
  })
  @ApiResponse({ status: 201, description: 'Student registered successfully' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 409, description: 'Phone or email already registered' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(dto, extractClientIp(req));
    this.setRefreshCookie(res, result.refreshToken);

    return {
      message: 'Registration successful.',
      data: {
        access_token: result.accessToken,
        token_type: 'Bearer',
        expires_in: result.expiresIn,
        user: result.user,
        account: result.account,
      },
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Authenticate via phone_number & MPIN and issue JWT tokens',
  })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiResponse({
    status: 423,
    description: 'Account temporarily locked after 5 failed attempts',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, extractClientIp(req));
    this.setRefreshCookie(res, result.refreshToken);

    return {
      message: 'Login successful.',
      data: {
        access_token: result.accessToken,
        token_type: 'Bearer',
        expires_in: result.expiresIn,
        user: result.user,
      },
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(REFRESH_TOKEN_COOKIE_NAME)
  @ApiOperation({
    summary: 'Validate HTTP-only refresh cookie and rotate JWT tokens',
  })
  @ApiResponse({ status: 200, description: 'Access token rotated' })
  @ApiResponse({ status: 401, description: 'Missing or invalid refresh cookie' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookies = req.cookies as Record<string, string | undefined>;
    const token = cookies?.[REFRESH_TOKEN_COOKIE_NAME];
    const result = await this.authService.refresh(token);
    this.setRefreshCookie(res, result.refreshToken);

    return {
      message: 'Token refreshed successfully.',
      data: {
        access_token: result.accessToken,
        token_type: 'Bearer',
        expires_in: result.expiresIn,
      },
    };
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Clear the HTTP-only refresh token cookie and end the session',
  })
  @ApiResponse({ status: 200, description: 'Logged out successfully' })
  logout(@Res({ passthrough: true }) res: Response) {
    const isProd = this.appCfg.nodeEnv === 'production';
    res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/api/auth',
    });

    return {
      message: 'Logged out successfully.',
      data: { logged_out: true },
    };
  }

  @Public()
  @Post('send-otp')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Generate and dispatch a 6-digit OTP code (public for register/forgot_mpin; Bearer JWT required for cash_out)',
  })
  @ApiResponse({ status: 200, description: 'OTP generated and dispatched' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid Bearer token when purpose=cash_out',
  })
  @ApiResponse({
    status: 403,
    description:
      'Phone mismatch or frozen/closed account when purpose=cash_out',
  })
  @ApiResponse({
    status: 409,
    description: 'Phone number already registered (when purpose=register)',
  })
  @ApiResponse({
    status: 429,
    description:
      'Resend cooldown or hourly/IP rate limit reached (includes Retry-After header)',
  })
  async sendOtp(@Body() dto: SendOtpDto, @Req() req: Request) {
    const data = await this.authService.sendOtp(
      dto,
      extractClientIp(req),
      req.headers.authorization,
    );
    return {
      message: 'Verification code sent.',
      data,
    };
  }

  @Public()
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Verify a 6-digit OTP code against PostgreSQL and issue a short-lived single-use verification_token (Bearer JWT required for cash_out)',
  })
  @ApiResponse({
    status: 200,
    description: 'OTP verified and short-lived verification_token issued',
  })
  @ApiResponse({ status: 400, description: 'Invalid or expired OTP code' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid Bearer token when purpose=cash_out',
  })
  @ApiResponse({
    status: 429,
    description: 'Too many failed OTP attempts (includes Retry-After header)',
  })
  async verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: Request) {
    const data = await this.authService.verifyOtp(
      dto,
      extractClientIp(req),
      req.headers.authorization,
    );
    return {
      message: 'Verification code confirmed.',
      data,
    };
  }

  @Public()
  @Post('reset-mpin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset a forgotten MPIN after OTP verification',
  })
  @ApiResponse({ status: 200, description: 'MPIN reset successfully' })
  @ApiResponse({ status: 400, description: 'Invalid OTP or verification token' })
  @ApiResponse({ status: 404, description: 'Account not found' })
  async resetMpin(@Body() dto: ResetMpinDto, @Req() req: Request) {
    const data = await this.authService.resetMpin(dto, extractClientIp(req));
    return {
      message: 'MPIN reset successfully.',
      data,
    };
  }

  private setRefreshCookie(res: Response, refreshToken: string): void {
    const isProd = this.appCfg.nodeEnv === 'production';

    res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/api/auth',
      maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
  }
}
