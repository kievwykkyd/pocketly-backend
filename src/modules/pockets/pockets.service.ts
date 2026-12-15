import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Pocket, Prisma } from '@prisma/client';
import {
  formatDateOnly,
  generateReferenceBase,
  getTodayDateOnly,
  LockedAccountRow,
  LockedPocketRow,
  parseDateOnly,
  toDecimal,
  toMoneyNumber,
} from '../../common/utils/financial.util';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePocketDto } from './dto/create-pocket.dto';
import { PocketReallocationDto } from './dto/pocket-reallocation.dto';
import { UpdatePocketDto } from './dto/update-pocket.dto';

@Injectable()
export class PocketsService {
  constructor(private readonly prisma: PrismaService) {}

  private serializePocket(pocket: Pocket) {
    const balance = toDecimal(pocket.balance);
    const target = toDecimal(pocket.target_amount);
    const progressPercent = Number(
      Prisma.Decimal.min(
        balance.dividedBy(target).times(100),
        new Prisma.Decimal('100'),
      ).toFixed(2),
    );

    return {
      id: pocket.id,
      account_id: pocket.account_id,
      name: pocket.name,
      target_amount: toMoneyNumber(target),
      balance: toMoneyNumber(balance),
      progress_percent: progressPercent,
      locked_until: pocket.locked_until
        ? formatDateOnly(pocket.locked_until)
        : null,
      status: pocket.status,
      created_at: pocket.created_at,
      updated_at: pocket.updated_at,
    };
  }

  async create(userId: string, dto: CreatePocketDto) {
    const account = await this.prisma.account.findUnique({
      where: { user_id: userId },
    });
    if (!account) {
      throw new NotFoundException('Primary account not found.');
    }
    if (account.status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message: 'Cannot create a Goal Pocket on a frozen or closed account.',
      });
    }

    const lockedUntil = dto.locked_until
      ? parseDateOnly(dto.locked_until)
      : null;

    const existingName = await this.prisma.pocket.findUnique({
      where: {
        account_id_name: {
          account_id: account.id,
          name: dto.name.trim(),
        },
      },
      select: { id: true },
    });
    if (existingName) {
      throw new ConflictException({
        error: 'POCKET_NAME_EXISTS',
        message: 'You already have a Goal Pocket with this name.',
      });
    }

    const pocket = await this.prisma.pocket.create({
      data: {
        account_id: account.id,
        name: dto.name.trim(),
        target_amount: toDecimal(dto.target_amount),
        balance: new Prisma.Decimal('0.00'),
        locked_until: lockedUntil,
        status: 'active',
      },
    });

    return this.serializePocket(pocket);
  }

  async findAll(userId: string) {
    const pockets = await this.prisma.pocket.findMany({
      where: {
        account: {
          user_id: userId,
        },
        status: {
          not: 'closed',
        },
      },
      orderBy: { created_at: 'desc' },
    });

    return pockets.map((pocket) => this.serializePocket(pocket));
  }

  async update(userId: string, pocketId: string, dto: UpdatePocketDto) {
    if (
      dto.name === undefined &&
      dto.target_amount === undefined &&
      dto.locked_until === undefined
    ) {
      throw new BadRequestException(
        'At least one field (name, target_amount, or locked_until) must be provided.',
      );
    }

    const pocket = await this.prisma.pocket.findFirst({
      where: {
        id: pocketId,
        account: { user_id: userId },
      },
      include: { account: true },
    });

    if (!pocket) {
      throw new NotFoundException('Goal Pocket not found.');
    }

    if (pocket.account.status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message: 'Cannot modify a Goal Pocket on a frozen or closed account.',
      });
    }

    if (pocket.status === 'closed') {
      throw new BadRequestException({
        error: 'POCKET_CLOSED',
        message: 'Cannot update a closed Goal Pocket.',
      });
    }

    let nextLockedUntil: Date | null | undefined;
    if (dto.locked_until !== undefined) {
      const today = getTodayDateOnly();
      if (!dto.locked_until) {
        if (pocket.locked_until && pocket.locked_until > today) {
          throw new BadRequestException({
            error: 'LOCK_DATE_CANNOT_BE_SHORTENED',
            message: `Goal Pocket lock date cannot be shortened before ${formatDateOnly(pocket.locked_until)}.`,
          });
        }
        nextLockedUntil = null;
      } else {
        const requestedDate = parseDateOnly(dto.locked_until);
        if (
          pocket.locked_until &&
          pocket.locked_until > today &&
          requestedDate < pocket.locked_until
        ) {
          throw new BadRequestException({
            error: 'LOCK_DATE_CANNOT_BE_SHORTENED',
            message: `Goal Pocket lock date cannot be shortened before ${formatDateOnly(pocket.locked_until)}.`,
          });
        }
        nextLockedUntil = requestedDate;
      }
    }

    const nextTarget =
      dto.target_amount !== undefined
        ? toDecimal(dto.target_amount)
        : toDecimal(pocket.target_amount);

    const updated = await this.prisma.$transaction(async (tx) => {
      // Lock the pocket so a concurrent deposit/withdraw cannot invalidate the
      // balance used to derive the completed/active status.
      const locked = await tx.$queryRaw<LockedPocketRow[]>`
        SELECT id, account_id, name, target_amount, balance, locked_until, status
        FROM pockets
        WHERE id = ${pocket.id}::uuid
        FOR UPDATE
      `;
      const fresh = locked[0];
      if (!fresh || fresh.status === 'closed') {
        throw new BadRequestException({
          error: 'POCKET_CLOSED',
          message: 'Cannot update a closed Goal Pocket.',
        });
      }
      const nextStatus = toDecimal(fresh.balance).greaterThanOrEqualTo(nextTarget)
        ? 'completed'
        : 'active';

      return tx.pocket.update({
        where: { id: pocket.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.target_amount !== undefined
            ? { target_amount: nextTarget }
            : {}),
          ...(nextLockedUntil !== undefined
            ? { locked_until: nextLockedUntil }
            : {}),
          status: nextStatus,
        },
      });
    });

    return this.serializePocket(updated);
  }

  async remove(userId: string, pocketId: string) {
    const pocket = await this.prisma.pocket.findFirst({
      where: {
        id: pocketId,
        account: { user_id: userId },
      },
    });

    if (!pocket) {
      throw new NotFoundException('Goal Pocket not found.');
    }

    if (pocket.status === 'closed') {
      throw new BadRequestException({
        error: 'POCKET_ALREADY_CLOSED',
        message: 'Goal Pocket is already closed.',
      });
    }

    if (toDecimal(pocket.balance).greaterThan(0)) {
      throw new BadRequestException({
        error: 'POCKET_NON_ZERO_BALANCE',
        message:
          'Cannot close Goal Pocket while balance is greater than PHP 0.00. Withdraw remaining funds first.',
      });
    }

    const closed = await this.prisma.$transaction(async (tx) => {
      // Lock the row so a concurrent deposit cannot land between the zero-balance
      // check and the close, which would strand funds in a closed pocket.
      const locked = await tx.$queryRaw<LockedPocketRow[]>`
        SELECT id, account_id, name, target_amount, balance, locked_until, status
        FROM pockets
        WHERE id = ${pocket.id}::uuid
        FOR UPDATE
      `;
      const fresh = locked[0];
      if (!fresh || fresh.status === 'closed') {
        throw new BadRequestException({
          error: 'POCKET_ALREADY_CLOSED',
          message: 'Goal Pocket is already closed.',
        });
      }
      if (toDecimal(fresh.balance).greaterThan(0)) {
        throw new BadRequestException({
          error: 'POCKET_NON_ZERO_BALANCE',
          message:
            'Cannot close Goal Pocket while balance is greater than PHP 0.00. Withdraw remaining funds first.',
        });
      }
      return tx.pocket.update({
        where: { id: pocket.id },
        data: { status: 'closed' },
      });
    });

    return this.serializePocket(closed);
  }

  async deposit(
    userId: string,
    pocketId: string,
    dto: PocketReallocationDto,
  ) {
    const amount = toDecimal(dto.amount);

    if (dto.idempotency_key) {
      const existing = await this.prisma.transaction.findUnique({
        where: { idempotency_key: dto.idempotency_key },
        include: { account: true },
      });
      if (existing) {
        if (
          existing.account.user_id !== userId ||
          existing.pocket_id !== pocketId
        ) {
          throw new ConflictException({
            error: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'Idempotency key has already been used.',
          });
        }
        return {
          transaction_id: existing.id,
          reference_no: existing.reference_no,
          pocket_id: existing.pocket_id,
          amount: toMoneyNumber(existing.amount),
          balance_after: toMoneyNumber(existing.balance_after),
          pocket_balance_after: existing.pocket_balance_after
            ? toMoneyNumber(existing.pocket_balance_after)
            : null,
          timestamp: existing.created_at,
        };
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
        SELECT id, user_id, account_number, balance, daily_cap, status, req_pin_to_withdraw
        FROM accounts
        WHERE user_id = ${userId}::uuid
        ORDER BY id ASC
        FOR UPDATE
      `;
      const account = lockedAccounts[0];
      if (!account) {
        throw new NotFoundException('Primary account not found.');
      }
      if (account.status !== 'active') {
        throw new ForbiddenException({
          error: 'ACCOUNT_NOT_ACTIVE',
          message: 'Account must be active to deposit into a Goal Pocket.',
        });
      }

      const lockedPockets = await tx.$queryRaw<LockedPocketRow[]>`
        SELECT id, account_id, name, target_amount, balance, locked_until, status
        FROM pockets
        WHERE id = ${pocketId}::uuid AND account_id = ${account.id}::uuid
        FOR UPDATE
      `;
      const pocket = lockedPockets[0];
      if (!pocket) {
        throw new NotFoundException('Goal Pocket not found.');
      }
      if (pocket.status === 'closed') {
        throw new BadRequestException({
          error: 'POCKET_CLOSED',
          message: 'Cannot deposit into a closed Goal Pocket.',
        });
      }

      const accountBalance = toDecimal(account.balance);
      if (accountBalance.lessThan(amount)) {
        throw new BadRequestException({
          error: 'INSUFFICIENT_BALANCE',
          message: `Insufficient main account balance (Available: PHP ${accountBalance.toFixed(2)}).`,
        });
      }

      const newAccountBalance = accountBalance.minus(amount);
      const oldPocketBalance = toDecimal(pocket.balance);
      const newPocketBalance = oldPocketBalance.plus(amount);
      const targetAmount = toDecimal(pocket.target_amount);
      const goalHitNow =
        oldPocketBalance.lessThan(targetAmount) &&
        newPocketBalance.greaterThanOrEqualTo(targetAmount);
      const newPocketStatus = newPocketBalance.greaterThanOrEqualTo(
        targetAmount,
      )
        ? 'completed'
        : 'active';

      await tx.account.update({
        where: { id: account.id },
        data: { balance: newAccountBalance },
      });

      await tx.pocket.update({
        where: { id: pocket.id },
        data: {
          balance: newPocketBalance,
          status: newPocketStatus,
        },
      });

      const txn = await tx.transaction.create({
        data: {
          account_id: account.id,
          pocket_id: pocket.id,
          type: 'pocket_deposit',
          amount,
          balance_after: newAccountBalance,
          pocket_balance_after: newPocketBalance,
          reference_no: generateReferenceBase('PKD'),
          idempotency_key: dto.idempotency_key ?? null,
          note: dto.note?.trim() ?? null,
          status: 'completed',
        },
      });

      if (goalHitNow) {
        await tx.notification.create({
          data: {
            user_id: userId,
            type: 'pocket_goal_hit',
            pocket_id: pocket.id,
            message: `Congratulations! Your Goal Pocket "${pocket.name}" reached its PHP ${targetAmount.toFixed(2)} target.`,
          },
        });
      }

      return {
        transaction_id: txn.id,
        reference_no: txn.reference_no,
        pocket_id: pocket.id,
        pocket_name: pocket.name,
        pocket_status: newPocketStatus,
        amount: toMoneyNumber(amount),
        balance_after: toMoneyNumber(newAccountBalance),
        pocket_balance_after: toMoneyNumber(newPocketBalance),
        timestamp: txn.created_at,
      };
    });
  }

  async withdraw(
    userId: string,
    pocketId: string,
    dto: PocketReallocationDto,
  ) {
    const amount = toDecimal(dto.amount);

    if (dto.idempotency_key) {
      const existing = await this.prisma.transaction.findUnique({
        where: { idempotency_key: dto.idempotency_key },
        include: { account: true },
      });
      if (existing) {
        if (
          existing.account.user_id !== userId ||
          existing.pocket_id !== pocketId
        ) {
          throw new ConflictException({
            error: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'Idempotency key has already been used.',
          });
        }
        return {
          transaction_id: existing.id,
          reference_no: existing.reference_no,
          pocket_id: existing.pocket_id,
          amount: toMoneyNumber(existing.amount),
          balance_after: toMoneyNumber(existing.balance_after),
          pocket_balance_after: existing.pocket_balance_after
            ? toMoneyNumber(existing.pocket_balance_after)
            : null,
          timestamp: existing.created_at,
        };
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
        SELECT id, user_id, account_number, balance, daily_cap, status, req_pin_to_withdraw
        FROM accounts
        WHERE user_id = ${userId}::uuid
        ORDER BY id ASC
        FOR UPDATE
      `;
      const account = lockedAccounts[0];
      if (!account) {
        throw new NotFoundException('Primary account not found.');
      }
      if (account.status !== 'active') {
        throw new ForbiddenException({
          error: 'ACCOUNT_NOT_ACTIVE',
          message: 'Account must be active to withdraw from a Goal Pocket.',
        });
      }

      const lockedPockets = await tx.$queryRaw<LockedPocketRow[]>`
        SELECT id, account_id, name, target_amount, balance, locked_until, status
        FROM pockets
        WHERE id = ${pocketId}::uuid AND account_id = ${account.id}::uuid
        FOR UPDATE
      `;
      const pocket = lockedPockets[0];
      if (!pocket) {
        throw new NotFoundException('Goal Pocket not found.');
      }
      if (pocket.status === 'closed') {
        throw new BadRequestException({
          error: 'POCKET_CLOSED',
          message: 'Cannot withdraw from a closed Goal Pocket.',
        });
      }

      if (pocket.locked_until) {
        const lockDate = parseDateOnly(formatDateOnly(pocket.locked_until));
        const today = getTodayDateOnly();
        if (lockDate > today) {
          throw new BadRequestException({
            error: 'POCKET_LOCKED',
            message: `Withdrawal blocked: Goal Pocket "${pocket.name}" is locked until ${formatDateOnly(lockDate)}.`,
          });
        }
      }

      const pocketBalance = toDecimal(pocket.balance);
      if (pocketBalance.lessThan(amount)) {
        throw new BadRequestException({
          error: 'INSUFFICIENT_POCKET_BALANCE',
          message: `Insufficient Goal Pocket balance (Available: PHP ${pocketBalance.toFixed(2)}).`,
        });
      }

      const newPocketBalance = pocketBalance.minus(amount);
      const newAccountBalance = toDecimal(account.balance).plus(amount);
      const targetAmount = toDecimal(pocket.target_amount);
      const newPocketStatus = newPocketBalance.greaterThanOrEqualTo(
        targetAmount,
      )
        ? 'completed'
        : 'active';

      await tx.pocket.update({
        where: { id: pocket.id },
        data: {
          balance: newPocketBalance,
          status: newPocketStatus,
        },
      });

      await tx.account.update({
        where: { id: account.id },
        data: { balance: newAccountBalance },
      });

      const txn = await tx.transaction.create({
        data: {
          account_id: account.id,
          pocket_id: pocket.id,
          type: 'pocket_withdraw',
          amount,
          balance_after: newAccountBalance,
          pocket_balance_after: newPocketBalance,
          reference_no: generateReferenceBase('PKW'),
          idempotency_key: dto.idempotency_key ?? null,
          note: dto.note?.trim() ?? null,
          status: 'completed',
        },
      });

      return {
        transaction_id: txn.id,
        reference_no: txn.reference_no,
        pocket_id: pocket.id,
        pocket_name: pocket.name,
        pocket_status: newPocketStatus,
        amount: toMoneyNumber(amount),
        balance_after: toMoneyNumber(newAccountBalance),
        pocket_balance_after: toMoneyNumber(newPocketBalance),
        timestamp: txn.created_at,
      };
    });
  }
}
