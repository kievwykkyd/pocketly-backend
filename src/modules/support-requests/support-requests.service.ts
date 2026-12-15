import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSupportRequestDto } from './dto/create-support-request.dto';
import { ResolveSupportRequestDto } from './dto/resolve-support-request.dto';
import { SupportRequestsQueryDto } from './dto/support-requests-query.dto';

@Injectable()
export class SupportRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    userId: string,
    dto: CreateSupportRequestDto,
    ipAddress: string | null,
  ) {
    const account = await this.prisma.account.findUnique({
      where: { user_id: userId },
      select: { id: true },
    });

    if (dto.type === 'close_account') {
      const existingOpen = await this.prisma.supportRequest.findFirst({
        where: {
          user_id: userId,
          type: 'close_account',
          status: 'pending',
        },
        select: { id: true },
      });
      if (existingOpen) {
        throw new ConflictException({
          error: 'OPEN_CLOSE_REQUEST_EXISTS',
          message: 'You already have an open account closure request.',
        });
      }
    }

    const ticketCode = await this.generateUniqueTicketCode();

    const created = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.supportRequest.create({
        data: {
          user_id: userId,
          account_id: account?.id ?? null,
          ticket_code: ticketCode,
          type: dto.type,
          topic: dto.type === 'close_account' ? 'account' : dto.topic,
          message: dto.message.trim(),
          related_reference: dto.related_reference?.trim() || null,
          status: 'pending',
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: userId,
          action: 'SUPPORT_REQUEST_CREATED',
          entity: 'support_request',
          entity_id: saved.id,
          ip_address: ipAddress,
        },
      });

      return saved;
    });

    return created;
  }

  async findMine(userId: string, query: SupportRequestsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.SupportRequestWhereInput = {
      user_id: userId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.supportRequest.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.supportRequest.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    };
  }

  async findAllForAdmin(query: SupportRequestsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 100;
    const skip = (page - 1) * limit;

    const where: Prisma.SupportRequestWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.supportRequest.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              full_name: true,
              phone_number: true,
            },
          },
          account: {
            select: {
              id: true,
              account_number: true,
              status: true,
            },
          },
        },
      }),
      this.prisma.supportRequest.count({ where }),
    ]);

    return {
      items: items.map((item) => ({
        ...item,
        account: item.account
          ? {
              ...item.account,
              account_number: item.account.account_number.trim(),
            }
          : null,
      })),
      meta: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    };
  }

  async resolve(
    adminUserId: string,
    id: string,
    dto: ResolveSupportRequestDto,
    ipAddress: string | null,
  ) {
    const existing = await this.prisma.supportRequest.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Support request not found.');
    }
    if (existing.status === 'resolved') {
      throw new BadRequestException({
        error: 'SUPPORT_REQUEST_ALREADY_RESOLVED',
        message: 'This support request has already been resolved.',
      });
    }

    const now = new Date();
    const note = dto.resolution_note?.trim() || null;

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.supportRequest.update({
        where: { id },
        data: {
          status: dto.status,
          resolution_note: note,
          resolved_by: adminUserId,
          resolved_at: now,
        },
      });

      const notifMsg = note
        ? `Your support request (${existing.ticket_code}) was resolved: ${note}`
        : `Your support request (${existing.ticket_code}) has been marked resolved.`;

      await tx.notification.create({
        data: {
          user_id: existing.user_id,
          type: 'support_request_resolved',
          message: notifMsg.slice(0, 255),
          reference_code: existing.ticket_code,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: adminUserId,
          action: 'SUPPORT_REQUEST_RESOLVED',
          entity: 'support_request',
          entity_id: id,
          ip_address: ipAddress,
        },
      });

      return saved;
    });

    return updated;
  }

  private async generateUniqueTicketCode(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const part1 = randomInt(1000, 9999);
      const part2 = randomInt(1000, 9999);
      const code = `PKH-${part1}-${part2}`;
      const exists = await this.prisma.supportRequest.findUnique({
        where: { ticket_code: code },
        select: { id: true },
      });
      if (!exists) {
        return code;
      }
    }
    throw new InternalServerErrorException(
      'Unable to generate a unique support ticket code.',
    );
  }
}
