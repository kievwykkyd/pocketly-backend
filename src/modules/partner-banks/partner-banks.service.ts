import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PartnerBank } from '@prisma/client';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { toDecimal, toMoneyNumber } from '../../common/utils/financial.util';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePartnerBankDto } from './dto/create-partner-bank.dto';
import { UpdatePartnerBankDto } from './dto/update-partner-bank.dto';

@Injectable()
export class PartnerBanksService {
  constructor(private readonly prisma: PrismaService) {}

  private serializeBank(bank: PartnerBank) {
    return {
      id: bank.id,
      name: bank.name,
      code: bank.code,
      fee: toMoneyNumber(bank.fee),
      is_active: bank.is_active,
    };
  }

  async findAll(user: JwtPayload, includeInactive = false) {
    const showAll = user.role === 'admin' && includeInactive;
    const banks = await this.prisma.partnerBank.findMany({
      where: showAll ? {} : { is_active: true },
      orderBy: { name: 'asc' },
    });
    return banks.map((b) => this.serializeBank(b));
  }

  async create(
    adminUserId: string,
    dto: CreatePartnerBankDto,
    ipAddress: string | null,
  ) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.partnerBank.findUnique({
      where: { code },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        error: 'PARTNER_BANK_CODE_EXISTS',
        message: `Partner bank with code '${code}' already exists.`,
      });
    }

    const bank = await this.prisma.$transaction(async (tx) => {
      const created = await tx.partnerBank.create({
        data: {
          name: dto.name.trim(),
          code,
          fee: toDecimal(dto.fee),
          is_active: dto.is_active ?? true,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: adminUserId,
          action: 'PARTNER_BANK_CREATED',
          entity: 'partner_bank',
          entity_id: created.id,
          ip_address: ipAddress,
        },
      });

      return created;
    });

    return this.serializeBank(bank);
  }

  async update(
    adminUserId: string,
    bankId: string,
    dto: UpdatePartnerBankDto,
    ipAddress: string | null,
  ) {
    if (
      dto.name === undefined &&
      dto.fee === undefined &&
      dto.is_active === undefined
    ) {
      throw new BadRequestException(
        'At least one field (name, fee, or is_active) must be provided.',
      );
    }

    const existing = await this.prisma.partnerBank.findUnique({
      where: { id: bankId },
    });
    if (!existing) {
      throw new NotFoundException('Partner bank not found.');
    }

    const bank = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.partnerBank.update({
        where: { id: bankId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.fee !== undefined ? { fee: toDecimal(dto.fee) } : {}),
          ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: adminUserId,
          action: 'PARTNER_BANK_UPDATED',
          entity: 'partner_bank',
          entity_id: bankId,
          ip_address: ipAddress,
        },
      });

      return updated;
    });

    return this.serializeBank(bank);
  }
}
