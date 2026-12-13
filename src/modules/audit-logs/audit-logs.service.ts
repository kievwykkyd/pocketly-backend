import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { parseDateOnly } from '../../common/utils/financial.util';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogsQueryDto } from './dto/audit-logs-query.dto';

@Injectable()
export class AuditLogsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: AuditLogsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.AuditLogWhereInput = {};
    if (query.action) {
      where.action = {
        contains: query.action.trim(),
        mode: 'insensitive',
      };
    }
    if (query.entity) {
      where.entity = {
        equals: query.entity.trim(),
        mode: 'insensitive',
      };
    }
    if (query.user_id) {
      where.user_id = query.user_id;
    }
    if (query.from || query.to) {
      const fromDate = query.from ? parseDateOnly(query.from) : undefined;
      let toDate: Date | undefined;
      if (query.to) {
        const parsedTo = parseDateOnly(query.to);
        toDate = new Date(parsedTo.getTime() + 24 * 60 * 60 * 1000 - 1);
      }
      where.created_at = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              phone_number: true,
              full_name: true,
              role: true,
            },
          },
        },
      }),
      this.prisma.auditLog.count({ where }),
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
}
