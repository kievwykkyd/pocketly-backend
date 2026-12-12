import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import {
  JwtPayload,
  UserRole,
} from '../../../common/interfaces/jwt-payload.interface';
import jwtConfig from '../../../config/jwt.config';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    @Inject(jwtConfig.KEY)
    jwtCfg: ConfigType<typeof jwtConfig>,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: jwtCfg.accessSecret,
      algorithms: ['HS256'],
    });
  }

  async validate(payload: JwtPayload): Promise<JwtPayload> {
    if (!payload?.sub || !payload?.role) {
      throw new UnauthorizedException('Invalid token claims.');
    }

    // Re-check the user on every request so suspended/closed users and role
    // changes take effect immediately instead of after the 15m token TTL.
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { status: true, role: true, phone_number: true },
    });
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('User account is unavailable.');
    }

    return {
      sub: payload.sub,
      phone: user.phone_number,
      role: user.role as UserRole,
      acct: payload.acct ?? null,
    };
  }
}
