import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { toDecimal, toMoneyNumber } from '../../common/utils/financial.util';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { SpendingLogsService } from '../spending-logs/spending-logs.service';
import { UpdateAccountStatusDto } from './dto/update-account-status.dto';
import { UpdateDailyCapDto } from './dto/update-daily-cap.dto';
import { UpdateSecuritySettingsDto } from './dto/update-security-settings.dto';

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly spendingLogsService: SpendingLogsService,
    private readonly authService: AuthService,
  ) {}

  /** Locks the account row and re-validates status to close the check-then-act race with admin freezes. */
  private async lockActiveAccount(
    tx: Prisma.TransactionClient,
    accountId: string,
  ): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE
    `;
    if (!rows[0] || rows[0].status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message: 'Account is no longer active.',
      });
    }
  }

  async getMyAccount(userId: string) {
    const account = await this.prisma.account.findUnique({
      where: { user_id: userId },
    });

    if (!account) {
      throw new NotFoundException('Primary account not found.');
    }

    const spentToday = await this.spendingLogsService.getTodaySpent(account.id);
    const dailyCap = toDecimal(account.daily_cap);
    const remainingCap = Prisma.Decimal.max(
      dailyCap.minus(spentToday),
      new Prisma.Decimal('0.00'),
    );

    return {
      id: account.id,
      account_number: account.account_number,
      balance: toMoneyNumber(account.balance),
      daily_cap: toMoneyNumber(dailyCap),
      spent_today: toMoneyNumber(spentToday),
      remaining_daily_cap: toMoneyNumber(remainingCap),
      status: account.status,
      frozen_until: account.frozen_until,
      req_pin_to_withdraw: account.req_pin_to_withdraw,
      created_at: account.created_at,
      updated_at: account.updated_at,
    };
  }

  async updateDailyCap(
    userId: string,
    dto: UpdateDailyCapDto,
    ipAddress: string | null,
  ) {
    const account = await this.prisma.account.findUnique({
      where: { user_id: userId },
    });

    if (!account) {
      throw new NotFoundException('Primary account not found.');
    }

    if (account.status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message: 'Cannot update daily cap on a frozen or closed account.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockActiveAccount(tx, account.id);
      const saved = await tx.account.update({
        where: { id: account.id },
        data: {
          daily_cap: toDecimal(dto.daily_cap),
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: userId,
          action: 'DAILY_CAP_UPDATED',
          entity: 'account',
          entity_id: account.id,
          ip_address: ipAddress,
        },
      });

      return saved;
    });

    const spentToday = await this.spendingLogsService.getTodaySpent(updated.id);
    const dailyCap = toDecimal(updated.daily_cap);
    const remainingCap = Prisma.Decimal.max(
      dailyCap.minus(spentToday),
      new Prisma.Decimal('0.00'),
    );

    return {
      id: updated.id,
      account_number: updated.account_number,
      balance: toMoneyNumber(updated.balance),
      daily_cap: toMoneyNumber(dailyCap),
      spent_today: toMoneyNumber(spentToday),
      remaining_daily_cap: toMoneyNumber(remainingCap),
      status: updated.status,
      req_pin_to_withdraw: updated.req_pin_to_withdraw,
      updated_at: updated.updated_at,
    };
  }

  async updateSecuritySettings(
    userId: string,
    dto: UpdateSecuritySettingsDto,
    ipAddress: string | null,
  ) {
    const account = await this.prisma.account.findUnique({
      where: { user_id: userId },
    });

    if (!account) {
      throw new NotFoundException('Primary account not found.');
    }

    if (account.status !== 'active') {
      throw new ForbiddenException({
        error: 'ACCOUNT_NOT_ACTIVE',
        message:
          'Cannot modify security settings on a frozen or closed account.',
      });
    }

    if (dto.mpin !== undefined) {
      await this.authService.verifyWithdrawalMpin(userId, dto.mpin, ipAddress);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockActiveAccount(tx, account.id);
      const saved = await tx.account.update({
        where: { id: account.id },
        data: {
          req_pin_to_withdraw: dto.req_pin_to_withdraw,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: userId,
          action: 'SECURITY_SETTINGS_UPDATED',
          entity: 'account',
          entity_id: account.id,
          ip_address: ipAddress,
        },
      });

      return saved;
    });

    return {
      id: updated.id,
      account_number: updated.account_number,
      req_pin_to_withdraw: updated.req_pin_to_withdraw,
      updated_at: updated.updated_at,
    };
  }

  async adminUpdateStatus(
    adminUserId: string,
    accountId: string,
    dto: UpdateAccountStatusDto,
    ipAddress: string | null,
  ) {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
    });

    if (!account) {
      throw new NotFoundException('Account not found.');
    }

    const auditAction =
      dto.status === 'frozen'
        ? 'ACCOUNT_FROZEN'
        : dto.status === 'closed'
          ? 'ACCOUNT_CLOSED'
          : 'ACCOUNT_ACTIVATED';

    const frozenUntil =
      dto.status === 'frozen' && dto.frozen_until
        ? new Date(dto.frozen_until)
        : null;

    const notifType =
      dto.status === 'frozen'
        ? 'account_frozen'
        : dto.status === 'closed'
          ? 'account_closed'
          : 'account_active';

    const notifMessage =
      dto.status === 'frozen'
        ? 'Your account has been frozen by an administrator. Contact support if you need help.'
        : dto.status === 'closed'
          ? 'Your account has been closed by an administrator.'
          : 'Your account is active again. You can now use all Pocketly features.';

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.account.update({
        where: { id: accountId },
        data: {
          status: dto.status,
          frozen_until: frozenUntil,
        },
      });

      await tx.notification.create({
        data: {
          user_id: account.user_id,
          type: notifType,
          message: notifMessage,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: adminUserId,
          action: auditAction,
          entity: 'account',
          entity_id: accountId,
          ip_address: ipAddress,
        },
      });

      return saved;
    });

    return {
      id: updated.id,
      user_id: updated.user_id,
      account_number: updated.account_number,
      balance: toMoneyNumber(updated.balance),
      status: updated.status,
      frozen_until: updated.frozen_until,
      updated_at: updated.updated_at,
    };
  }
}
