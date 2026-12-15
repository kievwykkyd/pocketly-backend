import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { CashRequest, Prisma } from '@prisma/client';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import {
  formatDateOnly,
  generateCashReferenceCode,
  generateReferenceBase,
  getTodayDateOnly,
  LockedAccountRow,
  LockedPocketRow,
  parseDateOnly,
  toDecimal,
  toMoneyNumber,
} from '../../common/utils/financial.util';
import { AuthService } from '../auth/auth.service';
import { OtpService } from '../auth/otp.service';
import { PrismaService } from '../prisma/prisma.service';
import { SpendingLogsService } from '../spending-logs/spending-logs.service';
import { CashRequestsQueryDto } from './dto/cash-requests-query.dto';
import { CreateCashRequestDto } from './dto/create-cash-request.dto';
import { ProcessCashRequestDto } from './dto/process-cash-request.dto';

const SLIP_TTL_MS = 24 * 60 * 60 * 1000;

interface LockedCashRequestRow {
  id: string;
  account_id: string;
  pocket_id: string | null;
  type: string;
  amount: Prisma.Decimal | string;
  reference_code: string;
  status: string;
  expires_at: Date;
}

@Injectable()
export class CashRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly otpService: OtpService,
    private readonly spendingLogsService: SpendingLogsService,
  ) {}

  private serializeCashRequest(slip: CashRequest) {
    return {
      id: slip.id,
      account_id: slip.account_id,
      pocket_id: slip.pocket_id,
      type: slip.type,
      amount: toMoneyNumber(slip.amount),
      reference_code: slip.reference_code,
      status: slip.status,
      processed_by: slip.processed_by,
      transaction_id: slip.transaction_id,
      expires_at: slip.expires_at,
      created_at: slip.created_at,
      processed_at: slip.processed_at,
    };
  }

  async create(
    userId: string,
    dto: CreateCashRequestDto,
    ipAddress: string | null,
  ) {
    const account = await this.prisma.account.findUnique({
      where: { user_id: userId },
      include: { user: { select: { phone_number: true } } },
    });
    if (!account) {
      throw new NotFoundException('Primary account not found.');
    }
    if (account.status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message: 'Account must be active to generate a cash request slip.',
      });
    }

    const amount = toDecimal(dto.amount);

    if (dto.type === 'cash_out' && amount.greaterThan(new Prisma.Decimal('50000.00'))) {
      throw new BadRequestException({
        error: 'CASH_OUT_LIMIT_EXCEEDED',
        message: 'Cash-out slips cannot exceed PHP 50,000.00.',
      });
    }

    // Check MPIN first so a wrong MPIN never consumes the OTP verification token
    if (dto.type === 'cash_out' && account.req_pin_to_withdraw) {
      await this.authService.verifyWithdrawalMpin(userId, dto.mpin, ipAddress);
    }

    let verifiedOtpId: string | null = null;
    if (dto.type === 'cash_out') {
      verifiedOtpId = await this.otpService.resolveTokenForAction(
        dto.verification_token,
        account.user.phone_number,
        'cash_out',
        userId,
      );
    }

    if (dto.pocket_id) {
      const pocket = await this.prisma.pocket.findFirst({
        where: { id: dto.pocket_id, account_id: account.id },
      });
      if (!pocket) {
        throw new NotFoundException('Target Goal Pocket not found.');
      }
      if (pocket.status === 'closed') {
        throw new BadRequestException({
          error: 'POCKET_CLOSED',
          message: 'Cannot target a closed Goal Pocket.',
        });
      }
      if (dto.type === 'cash_out') {
        if (pocket.locked_until) {
          const lockDate = parseDateOnly(formatDateOnly(pocket.locked_until));
          if (lockDate > getTodayDateOnly()) {
            throw new BadRequestException({
              error: 'POCKET_LOCKED',
              message: `Cash-out blocked: Goal Pocket "${pocket.name}" is locked until ${formatDateOnly(lockDate)}.`,
            });
          }
        }
        if (toDecimal(pocket.balance).lessThan(amount)) {
          throw new BadRequestException({
            error: 'INSUFFICIENT_POCKET_BALANCE',
            message: `Insufficient Goal Pocket balance (Available: PHP ${toDecimal(pocket.balance).toFixed(2)}).`,
          });
        }
      }
    } else if (dto.type === 'cash_out') {
      if (toDecimal(account.balance).lessThan(amount)) {
        throw new BadRequestException({
          error: 'INSUFFICIENT_BALANCE',
          message: `Insufficient account balance (Available: PHP ${toDecimal(account.balance).toFixed(2)}).`,
        });
      }
    }

    if (dto.type === 'cash_out') {
      const spentToday = await this.spendingLogsService.getTodaySpent(
        account.id,
      );
      const dailyCap = toDecimal(account.daily_cap);
      if (spentToday.plus(amount).greaterThan(dailyCap)) {
        const remaining = Prisma.Decimal.max(
          dailyCap.minus(spentToday),
          new Prisma.Decimal('0.00'),
        );
        throw new BadRequestException({
          error: 'DAILY_CAP_EXCEEDED',
          message: `Transaction rejected: Outgoing amount of PHP ${amount.toFixed(2)} would exceed your daily spending cap of PHP ${dailyCap.toFixed(2)} (Current spent today: PHP ${spentToday.toFixed(2)}; Remaining cap: PHP ${remaining.toFixed(2)}).`,
        });
      }
    }

    const referenceCode = await this.generateUniqueReferenceCode();
    const expiresAt = new Date(Date.now() + SLIP_TTL_MS);

    const created = await this.prisma.$transaction(async (tx) => {
      if (verifiedOtpId) {
        await this.otpService.consumeOtpInTx(
          tx,
          verifiedOtpId,
          userId,
          ipAddress,
        );
      }

      return tx.cashRequest.create({
        data: {
          account_id: account.id,
          pocket_id: dto.pocket_id ?? null,
          type: dto.type,
          amount,
          reference_code: referenceCode,
          status: 'pending',
          expires_at: expiresAt,
        },
      });
    });

    return this.serializeCashRequest(created);
  }

  async findAll(user: JwtPayload, query: CashRequestsQueryDto) {
    // Lazily transition past-expiry pending slips to 'expired'
    await this.prisma.cashRequest.updateMany({
      where: {
        status: 'pending',
        expires_at: { lt: new Date() },
      },
      data: { status: 'expired' },
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.CashRequestWhereInput = {};
    if (user.role === 'customer') {
      where.account = { user_id: user.sub };
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.type) {
      where.type = query.type;
    }
    if (query.reference_code) {
      where.reference_code = query.reference_code.trim().toUpperCase();
    }

    const [items, total] = await Promise.all([
      this.prisma.cashRequest.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take: limit,
        include: {
          account: {
            select: {
              id: true,
              account_number: true,
              status: true,
              user: { select: { id: true, full_name: true, phone_number: true } },
            },
          },
          pocket: { select: { id: true, name: true } },
        },
      }),
      this.prisma.cashRequest.count({ where }),
    ]);

    return {
      items: items.map((slip) => ({
        ...this.serializeCashRequest(slip),
        account_number: slip.account.account_number.trim(),
        account_status: slip.account.status,
        customer_name: slip.account.user.full_name,
        pocket_name: slip.pocket?.name ?? null,
        pocket: slip.pocket,
      })),
      meta: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    };
  }

  async cancel(userId: string, cashRequestId: string) {
    const slip = await this.prisma.cashRequest.findFirst({
      where: {
        id: cashRequestId,
        account: { user_id: userId },
      },
    });

    if (!slip) {
      throw new NotFoundException('Cash request slip not found.');
    }

    if (slip.status !== 'pending') {
      throw new BadRequestException({
        error: 'SLIP_NOT_CANCELLABLE',
        message: `Cannot cancel a slip with status '${slip.status}'.`,
      });
    }

    // Guard on status so a slip the cashier just completed is never overwritten.
    const result = await this.prisma.cashRequest.updateMany({
      where: { id: slip.id, status: 'pending' },
      data: {
        status: 'cancelled',
        processed_at: new Date(),
      },
    });
    if (result.count === 0) {
      throw new BadRequestException({
        error: 'SLIP_NOT_CANCELLABLE',
        message: 'Cash request slip was already processed and cannot be cancelled.',
      });
    }

    const updated = await this.prisma.cashRequest.findUniqueOrThrow({
      where: { id: slip.id },
    });

    return this.serializeCashRequest(updated);
  }

  async processByCashier(
    staffUserId: string,
    dto: ProcessCashRequestDto,
    ipAddress: string | null,
  ) {
    const refCode = dto.reference_code.trim().toUpperCase();

    // Pre-check expiry outside the main transaction so an 'expired' status update persists
    const preCheck = await this.prisma.cashRequest.findUnique({
      where: { reference_code: refCode },
    });
    if (!preCheck) {
      throw new NotFoundException({
        error: 'SLIP_NOT_FOUND',
        message: 'Cash request slip with the provided reference code was not found.',
      });
    }
    if (preCheck.status === 'pending' && preCheck.expires_at < new Date()) {
      await this.prisma.cashRequest.updateMany({
        where: { id: preCheck.id, status: 'pending' },
        data: {
          status: 'expired',
          processed_by: staffUserId,
          processed_at: new Date(),
        },
      });
      throw new BadRequestException({
        error: 'SLIP_EXPIRED',
        message: 'Cash request slip has expired and can no longer be processed.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const lockedSlips = await tx.$queryRaw<LockedCashRequestRow[]>`
        SELECT id, account_id, pocket_id, type, amount, reference_code, status, expires_at
        FROM cash_requests
        WHERE reference_code = ${refCode}
        FOR UPDATE
      `;
      const slip = lockedSlips[0];
      if (!slip) {
        throw new NotFoundException('Cash request slip not found.');
      }

      if (slip.status !== 'pending') {
        throw new BadRequestException({
          error: 'SLIP_NOT_PENDING',
          message: `Cash request slip cannot be processed because its status is '${slip.status}'.`,
        });
      }

      const now = new Date();
      if (slip.expires_at < now) {
        throw new BadRequestException({
          error: 'SLIP_EXPIRED',
          message: 'Cash request slip has expired.',
        });
      }

      // Lock owning account in deterministic order
      const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
        SELECT id, user_id, account_number, balance, daily_cap, status, req_pin_to_withdraw
        FROM accounts
        WHERE id = ${slip.account_id}::uuid
        ORDER BY id ASC
        FOR UPDATE
      `;
      const account = lockedAccounts[0];
      if (!account) {
        throw new NotFoundException('Student account not found.');
      }

      const owner = await tx.user.findUnique({
        where: { id: account.user_id },
        select: { full_name: true },
      });

      if (dto.action === 'reject') {
        const rejected = await tx.cashRequest.update({
          where: { id: slip.id },
          data: {
            status: 'rejected',
            processed_by: staffUserId,
            processed_at: now,
          },
        });

        await tx.notification.create({
          data: {
            user_id: account.user_id,
            type: 'slip_processed',
            reference_code: slip.reference_code,
            pocket_id: slip.pocket_id ?? null,
            message: `Your ${slip.type.replace('_', '-')} request (${slip.reference_code}) for PHP ${toDecimal(slip.amount).toFixed(2)} was rejected by the cashier.`,
          },
        });

        await tx.auditLog.create({
          data: {
            user_id: staffUserId,
            action: 'CASH_REQUEST_REJECTED',
            entity: 'cash_request',
            entity_id: slip.id,
            ip_address: ipAddress,
          },
        });

        const serializedRejected = this.serializeCashRequest(rejected);
        return {
          ...serializedRejected,
          account_number: account.account_number.trim(),
          account_status: account.status,
          customer_name: owner?.full_name ?? null,
          note: dto.note?.trim() ?? null,
          cash_request: serializedRejected,
          transaction: null,
        };
      }

      // Approve flow
      if (account.status !== 'active') {
        throw new ForbiddenException({
          error: 'ACCOUNT_NOT_ACTIVE',
          message:
            'Cannot fulfill cash request because the student account is not active.',
        });
      }

      const amount = toDecimal(slip.amount);
      const accountBalance = toDecimal(account.balance);
      let lockedPocket: LockedPocketRow | null = null;

      if (slip.pocket_id) {
        const pockets = await tx.$queryRaw<LockedPocketRow[]>`
          SELECT id, account_id, name, target_amount, balance, locked_until, status
          FROM pockets
          WHERE id = ${slip.pocket_id}::uuid AND account_id = ${account.id}::uuid
          FOR UPDATE
        `;
        lockedPocket = pockets[0] ?? null;
        if (!lockedPocket || lockedPocket.status === 'closed') {
          throw new BadRequestException({
            error: 'POCKET_UNAVAILABLE',
            message: 'Target Goal Pocket is no longer available.',
          });
        }
      }

      let newAccountBalance = accountBalance;
      let newPocketBalance: Prisma.Decimal | null = null;
      let goalHitNow = false;

      if (slip.type === 'cash_in') {
        if (lockedPocket) {
          const oldPocketBal = toDecimal(lockedPocket.balance);
          newPocketBalance = oldPocketBal.plus(amount);
          const targetAmt = toDecimal(lockedPocket.target_amount);
          goalHitNow =
            oldPocketBal.lessThan(targetAmt) &&
            newPocketBalance.greaterThanOrEqualTo(targetAmt);

          await tx.pocket.update({
            where: { id: lockedPocket.id },
            data: {
              balance: newPocketBalance,
              status: newPocketBalance.greaterThanOrEqualTo(targetAmt)
                ? 'completed'
                : 'active',
            },
          });
        } else {
          newAccountBalance = accountBalance.plus(amount);
          await tx.account.update({
            where: { id: account.id },
            data: { balance: newAccountBalance },
          });
        }
      } else {
        // cash_out: enforce daily spending cap atomically
        await this.spendingLogsService.enforceAndIncrementDailySpend(
          tx,
          account,
          amount,
        );

        if (lockedPocket) {
          if (lockedPocket.locked_until) {
            const lockDate = parseDateOnly(
              formatDateOnly(lockedPocket.locked_until),
            );
            if (lockDate > getTodayDateOnly()) {
              throw new BadRequestException({
                error: 'POCKET_LOCKED',
                message: `Cash-out blocked: Goal Pocket "${lockedPocket.name}" is locked until ${formatDateOnly(lockDate)}.`,
              });
            }
          }
          const pocketBal = toDecimal(lockedPocket.balance);
          if (pocketBal.lessThan(amount)) {
            throw new BadRequestException({
              error: 'INSUFFICIENT_POCKET_BALANCE',
              message: `Insufficient Goal Pocket balance (Available: PHP ${pocketBal.toFixed(2)}).`,
            });
          }
          newPocketBalance = pocketBal.minus(amount);
          const targetAmt = toDecimal(lockedPocket.target_amount);
          await tx.pocket.update({
            where: { id: lockedPocket.id },
            data: {
              balance: newPocketBalance,
              status: newPocketBalance.greaterThanOrEqualTo(targetAmt)
                ? 'completed'
                : 'active',
            },
          });
        } else {
          if (accountBalance.lessThan(amount)) {
            throw new BadRequestException({
              error: 'INSUFFICIENT_BALANCE',
              message: `Insufficient account balance (Available: PHP ${accountBalance.toFixed(2)}).`,
            });
          }
          newAccountBalance = accountBalance.minus(amount);
          await tx.account.update({
            where: { id: account.id },
            data: { balance: newAccountBalance },
          });
        }
      }

      const txn = await tx.transaction.create({
        data: {
          account_id: account.id,
          pocket_id: lockedPocket?.id ?? null,
          type: slip.type,
          amount,
          balance_after: newAccountBalance,
          pocket_balance_after: newPocketBalance,
          reference_no: generateReferenceBase(
            slip.type === 'cash_in' ? 'CIN' : 'COT',
          ),
          note: dto.note?.trim() ?? `Cashier slip ${slip.reference_code}`,
          status: 'completed',
        },
      });

      const completedSlip = await tx.cashRequest.update({
        where: { id: slip.id },
        data: {
          status: 'completed',
          processed_by: staffUserId,
          transaction_id: txn.id,
          processed_at: now,
        },
      });

      await tx.notification.create({
        data: {
          user_id: account.user_id,
          type: 'slip_processed',
          reference_code: slip.reference_code,
          pocket_id: lockedPocket?.id ?? null,
          message: `Your ${slip.type.replace('_', '-')} request (${slip.reference_code}) for PHP ${amount.toFixed(2)} has been completed (Ref: ${txn.reference_no}).`,
        },
      });

      if (goalHitNow && lockedPocket) {
        await tx.notification.create({
          data: {
            user_id: account.user_id,
            type: 'pocket_goal_hit',
            pocket_id: lockedPocket.id,
            message: `Congratulations! Your Goal Pocket "${lockedPocket.name}" reached its PHP ${toDecimal(lockedPocket.target_amount).toFixed(2)} target.`,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          user_id: staffUserId,
          action: 'CASH_REQUEST_COMPLETED',
          entity: 'cash_request',
          entity_id: slip.id,
          ip_address: ipAddress,
        },
      });

      const serializedCompleted = this.serializeCashRequest(completedSlip);
      return {
        ...serializedCompleted,
        account_number: account.account_number.trim(),
        account_status: account.status,
        customer_name: owner?.full_name ?? null,
        pocket_name: lockedPocket?.name ?? null,
        note: txn.note,
        cash_request: serializedCompleted,
        transaction: {
          id: txn.id,
          reference_no: txn.reference_no,
          type: txn.type,
          amount: toMoneyNumber(txn.amount),
          balance_after: toMoneyNumber(txn.balance_after),
          pocket_balance_after: txn.pocket_balance_after
            ? toMoneyNumber(txn.pocket_balance_after)
            : null,
          created_at: txn.created_at,
        },
      };
    });
  }

  private async generateUniqueReferenceCode(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = generateCashReferenceCode();
      const exists = await this.prisma.cashRequest.findUnique({
        where: { reference_code: code },
        select: { id: true },
      });
      if (!exists) {
        return code;
      }
    }
    throw new InternalServerErrorException(
      'Unable to generate a unique slip reference code.',
    );
  }
}
