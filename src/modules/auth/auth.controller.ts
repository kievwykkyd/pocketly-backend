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
