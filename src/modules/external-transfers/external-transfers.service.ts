import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  generateReferenceBase,
  LockedAccountRow,
  toDecimal,
  toMoneyNumber,
} from '../../common/utils/financial.util';
import { AuthService } from '../auth/auth.service';
import { OtpService } from '../auth/otp.service';
import { PrismaService } from '../prisma/prisma.service';
import { SpendingLogsService } from '../spending-logs/spending-logs.service';
import { CreateExternalTransferDto } from './dto/create-external-transfer.dto';

@Injectable()
export class ExternalTransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly otpService: OtpService,
    private readonly spendingLogsService: SpendingLogsService,
  ) {}

  async initiateTransfer(
    userId: string,
    dto: CreateExternalTransferDto,
    ipAddress: string | null,
  ) {
    // 1. Replay protection via unique client idempotency_key
    const existingPre = await this.findExistingIdempotentTransfer(
      userId,
      dto.idempotency_key,
    );
    if (existingPre) {
      return existingPre;
    }

    // 2. Verify OTP token (read-only) and withdrawal MPIN outside balance transaction so lockout counters persist
    const accountPre = await this.prisma.account.findUnique({
      where: { user_id: userId },
      select: {
        id: true,
        status: true,
        req_pin_to_withdraw: true,
        user: { select: { phone_number: true } },
      },
    });
    if (!accountPre) {
      throw new NotFoundException('Primary account not found.');
    }
    if (accountPre.status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message:
          'Your account is not active and cannot initiate external transfers.',
      });
    }

    // Check MPIN first so a wrong MPIN never consumes the OTP verification token
    if (accountPre.req_pin_to_withdraw) {
      await this.authService.verifyWithdrawalMpin(userId, dto.mpin, ipAddress);
    }

    const verifiedOtpId = await this.otpService.resolveTokenForAction(
      dto.verification_token,
      accountPre.user.phone_number,
      'cash_out',
      userId,
    );

    const amount = toDecimal(dto.amount);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // 3. Deterministic pessimistic row lock on customer account
        const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
          SELECT id, user_id, account_number, balance, daily_cap, status, req_pin_to_withdraw
          FROM accounts
          WHERE user_id = ${userId}::uuid
          ORDER BY id ASC
          FOR UPDATE
        `;

        // Re-check idempotency key after acquiring lock
        const existingLocked = await tx.transaction.findUnique({
          where: { idempotency_key: dto.idempotency_key },
          include: {
            account: true,
            external_transfer: { include: { partner_bank: true } },
          },
        });
        if (existingLocked) {
          if (existingLocked.account.user_id !== userId) {
            throw new ConflictException({
              error: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'Idempotency key has already been used.',
            });
          }
          return this.formatExistingReceipt(existingLocked);
        }

        const account = lockedAccounts[0];
        if (!account) {
          throw new NotFoundException('Primary account not found.');
        }
        if (account.status !== 'active') {
          throw new ForbiddenException({
            error: 'ACCOUNT_NOT_ACTIVE',
            message:
              'Your account is not active and cannot initiate external transfers.',
          });
        }

        const partnerBank = await tx.partnerBank.findUnique({
          where: { id: dto.partner_bank_id },
        });
        if (!partnerBank) {
          throw new NotFoundException({
            error: 'PARTNER_BANK_NOT_FOUND',
            message: 'Selected partner bank was not found.',
          });
        }
        if (!partnerBank.is_active) {
          throw new BadRequestException({
            error: 'PARTNER_BANK_INACTIVE',
            message: `External routing to ${partnerBank.name} (${partnerBank.code}) is currently disabled.`,
          });
        }

        const fee = toDecimal(partnerBank.fee);
        const totalDebit = amount.plus(fee);
        const currentBalance = toDecimal(account.balance);

        if (currentBalance.lessThan(totalDebit)) {
          throw new BadRequestException({
            error: 'INSUFFICIENT_BALANCE',
            message: `Insufficient balance for PHP ${amount.toFixed(2)} + PHP ${fee.toFixed(2)} fee (Total required: PHP ${totalDebit.toFixed(2)}; Available: PHP ${currentBalance.toFixed(2)}).`,
          });
        }

        // 4. Atomic daily spending cap enforcement for amount + fee
        const spendResult =
          await this.spendingLogsService.enforceAndIncrementDailySpend(
            tx,
            account,
            totalDebit,
          );

        if (verifiedOtpId) {
          await this.otpService.consumeOtpInTx(
            tx,
            verifiedOtpId,
            userId,
            ipAddress,
          );
        }

        const newBalance = currentBalance.minus(totalDebit);

        await tx.account.update({
          where: { id: account.id },
          data: { balance: newBalance },
        });

        const referenceNo = generateReferenceBase('EXT');
        const now = new Date();

        const txn = await tx.transaction.create({
          data: {
            account_id: account.id,
            type: 'external_transfer_out',
            amount,
            balance_after: newBalance,
            reference_no: referenceNo,
            idempotency_key: dto.idempotency_key,
            note: dto.note?.trim() ?? null,
            status: 'completed',
          },
        });

        const extTransfer = await tx.externalTransfer.create({
          data: {
            transaction_id: txn.id,
            partner_bank_id: partnerBank.id,
            recipient_account_no: dto.recipient_account_no.trim(),
            recipient_name: dto.recipient_name.trim(),
            fee,
            status: 'completed',
            completed_at: now,
          },
        });

        return {
          id: extTransfer.id,
          transaction_id: txn.id,
          reference_no: referenceNo,
          partner_bank: {
            id: partnerBank.id,
            name: partnerBank.name,
            code: partnerBank.code,
          },
          recipient_account_no: extTransfer.recipient_account_no,
          recipient_name: extTransfer.recipient_name,
          amount: toMoneyNumber(amount),
          fee: toMoneyNumber(fee),
          total_debit: toMoneyNumber(totalDebit),
          balance_after: toMoneyNumber(newBalance),
          spent_today: toMoneyNumber(spendResult.spentToday),
          daily_cap: toMoneyNumber(spendResult.dailyCap),
          remaining_daily_cap: toMoneyNumber(spendResult.remainingDailyCap),
          status: extTransfer.status,
          completed_at: extTransfer.completed_at,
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

  private async findExistingIdempotentTransfer(
    userId: string,
    idempotencyKey: string,
  ) {
    const existing = await this.prisma.transaction.findUnique({
      where: { idempotency_key: idempotencyKey },
      include: {
        account: true,
        external_transfer: {
          include: { partner_bank: true },
        },
      },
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
    return this.formatExistingReceipt(existing);
  }

  private async formatExistingReceipt(existing: {
    id: string;
    reference_no: string;
    amount: Prisma.Decimal;
    balance_after: Prisma.Decimal;
    account: { id: string; daily_cap: Prisma.Decimal };
    external_transfer: {
      id: string;
      recipient_account_no: string;
      recipient_name: string;
      fee: Prisma.Decimal;
      status: string;
      completed_at: Date | null;
      partner_bank: { id: string; name: string; code: string };
    } | null;
  }) {
    const spentToday = await this.spendingLogsService.getTodaySpent(
      existing.account.id,
    );
    const dailyCap = toDecimal(existing.account.daily_cap);
    const remaining = Prisma.Decimal.max(
      dailyCap.minus(spentToday),
      new Prisma.Decimal('0.00'),
    );
    const fee = existing.external_transfer
      ? toDecimal(existing.external_transfer.fee)
      : new Prisma.Decimal('0.00');
    const amount = toDecimal(existing.amount);

    return {
      id: existing.external_transfer?.id ?? null,
      transaction_id: existing.id,
      reference_no: existing.reference_no,
      partner_bank: existing.external_transfer?.partner_bank ?? null,
      recipient_account_no:
        existing.external_transfer?.recipient_account_no ?? null,
      recipient_name: existing.external_transfer?.recipient_name ?? null,
      amount: toMoneyNumber(amount),
      fee: toMoneyNumber(fee),
      total_debit: toMoneyNumber(amount.plus(fee)),
      balance_after: toMoneyNumber(existing.balance_after),
      spent_today: toMoneyNumber(spentToday),
      daily_cap: toMoneyNumber(dailyCap),
      remaining_daily_cap: toMoneyNumber(remaining),
      status: existing.external_transfer?.status ?? 'completed',
      completed_at: existing.external_transfer?.completed_at ?? null,
      idempotent_replay: true,
    };
  }
}
