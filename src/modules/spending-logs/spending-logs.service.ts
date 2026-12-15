import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  formatDateOnly,
  getTodayDateOnly,
  parseDateOnly,
  toDecimal,
  toMoneyNumber,
} from '../../common/utils/financial.util';
import { PrismaService } from '../prisma/prisma.service';
import { SpendingLogsQueryDto } from './dto/spending-logs-query.dto';

export interface DailySpendResult {
  spentToday: Prisma.Decimal;
  dailyCap: Prisma.Decimal;
  remainingDailyCap: Prisma.Decimal;
  capReached: boolean;
}

@Injectable()
export class SpendingLogsService {
  constructor(private readonly prisma: PrismaService) {}

  async getTodaySpent(accountId: string): Promise<Prisma.Decimal> {
    const today = getTodayDateOnly();
    const log = await this.prisma.spendingLog.findUnique({
      where: {
        account_id_spend_date: {
          account_id: accountId,
          spend_date: today,
        },
      },
    });
    return log ? toDecimal(log.total_spent) : new Prisma.Decimal('0.00');
  }

  /**
   * Atomically locks the account's spending_logs row for today inside an active
   * Prisma transaction, validates total_spent + totalDebit <= daily_cap, updates
   * total_spent, and inserts a cap_reached notification if the daily cap is hit.
   */
  async enforceAndIncrementDailySpend(
    tx: Prisma.TransactionClient,
    account: {
      id: string;
      user_id: string;
      daily_cap: Prisma.Decimal | string;
    },
    totalDebit: Prisma.Decimal,
  ): Promise<DailySpendResult> {
    const spendDate = getTodayDateOnly();
    const spendDateStr = formatDateOnly(spendDate);

    await tx.$executeRaw`
      INSERT INTO spending_logs (account_id, spend_date, total_spent, updated_at)
      VALUES (${account.id}::uuid, ${spendDateStr}::date, 0.00, NOW())
      ON CONFLICT (account_id, spend_date) DO NOTHING
    `;

    const rows = await tx.$queryRaw<
      Array<{ id: string; total_spent: Prisma.Decimal | string }>
    >`
      SELECT id, total_spent
      FROM spending_logs
      WHERE account_id = ${account.id}::uuid
        AND spend_date = ${spendDateStr}::date
      FOR UPDATE
    `;

    const currentSpent = rows[0]
      ? toDecimal(rows[0].total_spent)
      : new Prisma.Decimal('0.00');
    const dailyCap = toDecimal(account.daily_cap);
    const projectedSpent = currentSpent.plus(totalDebit);

    if (projectedSpent.greaterThan(dailyCap)) {
      const remaining = Prisma.Decimal.max(
        dailyCap.minus(currentSpent),
        new Prisma.Decimal('0.00'),
      );
      throw new BadRequestException({
        error: 'DAILY_CAP_EXCEEDED',
        message: `Transaction rejected: Outgoing amount of PHP ${totalDebit.toFixed(2)} would exceed your daily spending cap of PHP ${dailyCap.toFixed(2)} (Current spent today: PHP ${currentSpent.toFixed(2)}; Remaining cap: PHP ${remaining.toFixed(2)}).`,
      });
    }

    await tx.spendingLog.update({
      where: { id: rows[0].id },
      data: {
        total_spent: projectedSpent,
      },
    });

    const remainingDailyCap = dailyCap.minus(projectedSpent);
    const capReached = projectedSpent.equals(dailyCap);
    const warningThreshold = dailyCap.times(new Prisma.Decimal('0.80'));
    const crossedWarning =
      !capReached &&
      currentSpent.lessThan(warningThreshold) &&
      projectedSpent.greaterThanOrEqualTo(warningThreshold);

    if (capReached) {
      await tx.notification.create({
        data: {
          user_id: account.user_id,
          type: 'cap_reached',
          message: `You have reached 100% of your PHP ${dailyCap.toFixed(2)} daily spending cap for ${spendDateStr}.`,
        },
      });
    } else if (crossedWarning) {
      await tx.notification.create({
        data: {
          user_id: account.user_id,
          type: 'cap_warning',
          message: `You have used PHP ${projectedSpent.toFixed(2)} of your PHP ${dailyCap.toFixed(2)} daily spending cap (PHP ${remainingDailyCap.toFixed(2)} remaining).`,
        },
      });
    }

    return {
      spentToday: projectedSpent,
      dailyCap,
      remainingDailyCap,
      capReached,
    };
  }

  async getMySpendingLogs(userId: string, query: SpendingLogsQueryDto) {
    const account = await this.prisma.account.findUnique({
      where: { user_id: userId },
    });
    if (!account) {
      throw new NotFoundException('Primary account not found.');
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.SpendingLogWhereInput = {
      account_id: account.id,
    };

    if (query.from || query.to) {
      where.spend_date = {
        ...(query.from ? { gte: parseDateOnly(query.from) } : {}),
        ...(query.to ? { lte: parseDateOnly(query.to) } : {}),
      };
    }

    const [items, total, spentToday] = await Promise.all([
      this.prisma.spendingLog.findMany({
        where,
        orderBy: { spend_date: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.spendingLog.count({ where }),
      this.getTodaySpent(account.id),
    ]);

    const dailyCap = toDecimal(account.daily_cap);
    const remaining = Prisma.Decimal.max(
      dailyCap.minus(spentToday),
      new Prisma.Decimal('0.00'),
    );
    const utilizationPercent = Number(
      Prisma.Decimal.min(
        spentToday.dividedBy(dailyCap).times(100),
        new Prisma.Decimal('100'),
      ).toFixed(2),
    );

    return {
      summary: {
        daily_cap: toMoneyNumber(dailyCap),
        spent_today: toMoneyNumber(spentToday),
        remaining_daily_cap: toMoneyNumber(remaining),
        utilization_percent: utilizationPercent,
      },
      items: items.map((item) => ({
        id: item.id,
        spend_date: formatDateOnly(item.spend_date),
        total_spent: toMoneyNumber(item.total_spent),
        updated_at: item.updated_at,
      })),
      meta: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    };
  }
}
