import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UserEntity } from './entities/user.entity';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        account: {
          select: {
            id: true,
            account_number: true,
            status: true,
            frozen_until: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const { account, ...userFields } = user;
    return new UserEntity({
      ...userFields,
      account_status: account?.status ?? null,
      frozen_until: account?.frozen_until ?? null,
      account: account ?? null,
    });
  }

  async updateMe(
    userId: string,
    dto: UpdateProfileDto,
    ipAddress: string | null,
  ) {
    if (
      dto.full_name === undefined &&
      dto.email === undefined &&
      dto.new_mpin === undefined
    ) {
      throw new BadRequestException(
        'At least one updatable field (full_name, email, or new_mpin) must be provided.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const updateData: {
      full_name?: string;
      email?: string;
      mpin_hash?: string;
    } = {};

    if (dto.full_name !== undefined) {
      updateData.full_name = dto.full_name.trim();
    }

    if (dto.email !== undefined) {
      const normalizedEmail = dto.email.trim().toLowerCase();
      const existingEmail = await this.prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (existingEmail && existingEmail.id !== userId) {
        throw new ConflictException({
          error: 'EMAIL_ALREADY_REGISTERED',
          message: 'A user with this email address already exists.',
        });
      }
      updateData.email = normalizedEmail;
    }

    let mpinRotated = false;
    if (dto.new_mpin !== undefined) {
      if (!dto.current_mpin) {
        throw new BadRequestException(
          'current_mpin is required when changing your MPIN.',
        );
      }
      const isCurrentValid = await this.authService.verifyMpinHash(
        user.mpin_hash,
        dto.current_mpin,
      );
      if (!isCurrentValid) {
        throw new UnauthorizedException('Current MPIN is incorrect.');
      }
      updateData.mpin_hash = await this.authService.hashMpin(dto.new_mpin);
      mpinRotated = true;
    }

    const updatedUser = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.user.update({
        where: { id: userId },
        data: updateData,
      });

      await tx.auditLog.create({
        data: {
          user_id: userId,
          action: mpinRotated ? 'MPIN_ROTATED' : 'PROFILE_UPDATED',
          entity: 'user',
          entity_id: userId,
          ip_address: ipAddress,
        },
      });

      return saved;
    });

    return new UserEntity(updatedUser);
  }
}
