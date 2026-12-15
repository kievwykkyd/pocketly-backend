import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Transaction } from '@prisma/client';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import {
  generateReferenceBase,
  LockedAccountRow,
  parseDateOnly,
  toDecimal,
  toMoneyNumber,
} from '../../common/utils/financial.util';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { SpendingLogsService } from '../spending-logs/spending-logs.service';
import { TransactionHistoryQueryDto } from './dto/transaction-history-query.dto';
import { TransferDto } from './dto/transfer.dto';

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly spendingLogsService: SpendingLogsService,
  ) {}

  async executeP2PTransfer(
    userId: string,
    dto: TransferDto,
    ipAddress: string | null,
  ) {
    // 1. Fast-path replay protection via unique client idempotency_key
    const existingPre = await this.findExistingIdempotentTransfer(
      userId,
      dto.idempotency_key,
    );
    if (existingPre) {
      return existingPre;
    }

    // 2. Verify withdrawal MPIN outside balance transaction so lockout counters always commit
    const senderAccountPre = await this.prisma.account.findUnique({
      where: { user_id: userId },
      select: { id: true, status: true, req_pin_to_withdraw: true },
    });
    if (!senderAccountPre) {
      throw new NotFoundException('Primary account not found.');
    }
    if (senderAccountPre.status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active and cannot initiate transfers.',
      });
    }
    if (senderAccountPre.req_pin_to_withdraw) {
      await this.authService.verifyWithdrawalMpin(userId, dto.mpin, ipAddress);
    }

    const amount = toDecimal(dto.amount);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // 3. Deterministic pessimistic row locking in ascending UUID order to prevent deadlocks
        const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
          SELECT id, user_id, account_number, balance, daily_cap, status, req_pin_to_withdraw
          FROM accounts
          WHERE user_id = ${userId}::uuid
             OR account_number = ${dto.counterparty_account_number}
          ORDER BY id ASC
          FOR UPDATE
        `;

        // 4. Re-check idempotency_key AFTER acquiring row locks (handles concurrent duplicate bursts)
        const existingLocked = await tx.transaction.findUnique({
          where: { idempotency_key: dto.idempotency_key },
          include: { account: true },
        });
        if (existingLocked) {
          if (existingLocked.account.user_id !== userId) {
            throw new ConflictException({
              error: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'Idempotency key has already been used.',
            });
          }
          return this.buildTransferReceiptFromExisting(
            tx,
            existingLocked,
            existingLocked.account,
          );
        }

        const sender = lockedAccounts.find((a) => a.user_id === userId);
        const recipient = lockedAccounts.find(
          (a) => a.account_number.trim() === dto.counterparty_account_number,
        );

        if (!sender) {
          throw new NotFoundException('Sender account not found.');
        }
        if (sender.status !== 'active') {
          throw new ForbiddenException({
            error: 'ACCOUNT_NOT_ACTIVE',
            message:
              'Your account is not active and cannot initiate transfers.',
          });
        }
        if (sender.req_pin_to_withdraw && !dto.mpin) {
          throw new ForbiddenException({
            error: 'MPIN_REQUIRED',
            message: 'MPIN confirmation is required for outgoing transfers.',
          });
        }
        if (!recipient) {
          throw new NotFoundException({
            error: 'COUNTERPARTY_NOT_FOUND',
            message: 'Recipient account number was not found.',
          });
        }
        if (sender.id === recipient.id) {
          throw new BadRequestException({
            error: 'SELF_TRANSFER_NOT_ALLOWED',
            message: 'Cannot transfer funds to your own account.',
          });
        }
        if (recipient.status !== 'active') {
          throw new BadRequestException({
            error: 'COUNTERPARTY_ACCOUNT_INACTIVE',
            message:
              'Recipient account is currently unable to receive transfers.',
          });
        }

        const senderBalance = toDecimal(sender.balance);
        if (senderBalance.lessThan(amount)) {
          throw new BadRequestException({
            error: 'INSUFFICIENT_BALANCE',
            message: `Insufficient balance (Available: PHP ${senderBalance.toFixed(2)}).`,
          });
        }

        // 5. Atomic daily spending cap validation & increment
        const spendResult =
          await this.spendingLogsService.enforceAndIncrementDailySpend(
            tx,
            sender,
            amount,
          );

        const newSenderBalance = senderBalance.minus(amount);
        const newRecipientBalance = toDecimal(recipient.balance).plus(amount);

        // 6. Persist balance mutations
        await tx.account.update({
          where: { id: sender.id },
          data: { balance: newSenderBalance },
        });
        await tx.account.update({
          where: { id: recipient.id },
          data: { balance: newRecipientBalance },
        });

        // 7. Double-entry append-only ledger records (-DR / -CR)
        const baseRef = generateReferenceBase('TXN');
        const debitRef = `${baseRef}-DR`;
        const creditRef = `${baseRef}-CR`;

        const debitTxn = await tx.transaction.create({
          data: {
            account_id: sender.id,
            counterparty_account_id: recipient.id,
            type: 'transfer_out',
            amount,
            balance_after: newSenderBalance,
            reference_no: debitRef,
            idempotency_key: dto.idempotency_key,
            note: dto.note?.trim() ?? null,
            status: 'completed',
          },
        });

        await tx.transaction.create({
          data: {
            account_id: recipient.id,
            counterparty_account_id: sender.id,
            type: 'transfer_in',
            amount,
            balance_after: newRecipientBalance,
            reference_no: creditRef,
            note: dto.note?.trim() ?? null,
            status: 'completed',
          },
        });

        // 8. Notify recipient
        await tx.notification.create({
          data: {
            user_id: recipient.user_id,
            type: 'transfer_received',
            reference_code: creditRef,
            message: `You received PHP ${amount.toFixed(2)} from account ${sender.account_number.trim()} (Ref: ${creditRef}).`,
          },
        });

        return {
          reference_no: debitRef,
          counterparty_reference_no: creditRef,
          amount: toMoneyNumber(amount),
          balance_after: toMoneyNumber(newSenderBalance),
          spent_today: toMoneyNumber(spendResult.spentToday),
          daily_cap: toMoneyNumber(spendResult.dailyCap),
          remaining_daily_cap: toMoneyNumber(spendResult.remainingDailyCap),
          timestamp: debitTxn.created_at,
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const recovered = await this.findExistingIdempotentTransfer(
          userId,
          dto.idempotency_key,
        );
        if (recovered) {
          return recovered;
        }
      }
      throw error;
    }
  }

  async getHistory(user: JwtPayload, query: TransactionHistoryQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.TransactionWhereInput = {};

    if (user.role === 'customer') {
      // Strict tenant scoping: ignore any account_id query param from customers
      where.account = { user_id: user.sub };
    } else if (query.account_id) {
      where.account_id = query.account_id;
    }

    if (query.type) {
      where.type = query.type;
    }
    if (query.pocket_id) {
      where.pocket_id = query.pocket_id;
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
      this.prisma.transaction.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take: limit,
        include: {
          pocket: { select: { id: true, name: true } },
          counterparty_account: {
            select: {
              id: true,
              account_number: true,
              user: { select: { full_name: true } },
            },
          },
          external_transfer: {
            select: {
              id: true,
              recipient_account_no: true,
              recipient_name: true,
              fee: true,
              status: true,
              partner_bank: { select: { id: true, code: true, name: true } },
            },
          },
        },
      }),
      this.prisma.transaction.count({ where }),
    ]);

    return {
      items: items.map((txn) => ({
        id: txn.id,
        account_id: txn.account_id,
        pocket_id: txn.pocket_id,
        pocket: txn.pocket,
        counterparty_account_id: txn.counterparty_account_id,
        counterparty_account_number: txn.counterparty_account
          ? txn.counterparty_account.account_number.trim()
          : null,
        counterparty_name: txn.counterparty_account?.user.full_name ?? null,
        counterparty_account: txn.counterparty_account
          ? {
              id: txn.counterparty_account.id,
              account_number: txn.counterparty_account.account_number.trim(),
            }
          : null,
        type: txn.type,
        amount: toMoneyNumber(txn.amount),
        balance_after: toMoneyNumber(txn.balance_after),
        pocket_balance_after: txn.pocket_balance_after
          ? toMoneyNumber(txn.pocket_balance_after)
          : null,
        reference_no: txn.reference_no,
        note: txn.note,
        status: txn.status,
        partner_bank_id: txn.external_transfer?.partner_bank.id ?? null,
        recipient_account_no:
          txn.external_transfer?.recipient_account_no ?? null,
        recipient_name: txn.external_transfer?.recipient_name ?? null,
        fee: txn.external_transfer
          ? toMoneyNumber(txn.external_transfer.fee)
          : null,
        external_transfer: txn.external_transfer
          ? {
              ...txn.external_transfer,
              fee: toMoneyNumber(txn.external_transfer.fee),
            }
          : null,
        created_at: txn.created_at,
      })),
      meta: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    };
  }

  private async findExistingIdempotentTransfer(
    userId: string,
    idempotencyKey: string,
  ) {
    const existing = await this.prisma.transaction.findUnique({
      where: { idempotency_key: idempotencyKey },
      include: { account: true },
    });

    if (!existing) {
      return null;
    }

    if (existing.account.user_id !== userId) {
      throw new ConflictException({
        error: 'IDEMPOTENCY_KEY_CONFLICT',
        message: 'Idempotency key has already been used.',
      });
    }

    return this.buildTransferReceiptFromExisting(
      this.prisma,
      existing,
      existing.account,
    );
  }

  private async buildTransferReceiptFromExisting(
    client: PrismaService | Prisma.TransactionClient,
    txn: Transaction,
    account: { id: string; daily_cap: Prisma.Decimal },
  ) {
    const spentToday = await this.spendingLogsService.getTodaySpent(account.id);
    const dailyCap = toDecimal(account.daily_cap);
    const remaining = Prisma.Decimal.max(
      dailyCap.minus(spentToday),
      new Prisma.Decimal('0.00'),
    );

    const creditRef = txn.reference_no.endsWith('-DR')
      ? `${txn.reference_no.slice(0, -3)}-CR`
      : null;

    // Verify credit entry if present
    let counterpartyRef = creditRef;
    if (creditRef) {
      const existsCredit = await client.transaction.findUnique({
        where: { reference_no: creditRef },
        select: { reference_no: true },
      });
      counterpartyRef = existsCredit?.reference_no ?? creditRef;
    }

    return {
      reference_no: txn.reference_no,
      counterparty_reference_no: counterpartyRef,
      amount: toMoneyNumber(txn.amount),
      balance_after: toMoneyNumber(txn.balance_after),
      spent_today: toMoneyNumber(spentToday),
      daily_cap: toMoneyNumber(dailyCap),
      remaining_daily_cap: toMoneyNumber(remaining),
      timestamp: txn.created_at,
      idempotent_replay: true,
    };
  }
}
