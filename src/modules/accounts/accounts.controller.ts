import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';
import { CurrentUser, Roles } from '../../common/decorators';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { extractClientIp } from '../../common/utils/ip.util';
import { AccountsService } from './accounts.service';
import { UpdateAccountStatusDto } from './dto/update-account-status.dto';
import { UpdateDailyCapDto } from './dto/update-daily-cap.dto';
import { UpdateSecuritySettingsDto } from './dto/update-security-settings.dto';

@ApiTags('Accounts')
@ApiBearerAuth('JWT-auth')
@Controller('accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get('me')
  @Roles('customer')
  @ApiOperation({
    summary:
      'Retrieve primary account balance, daily_cap, spent_today, and security flags',
  })
  @ApiResponse({ status: 200, description: 'Primary account retrieved' })
  async getMyAccount(@CurrentUser() user: JwtPayload) {
    const account = await this.accountsService.getMyAccount(user.sub);
    return {
      message: 'Account details retrieved successfully.',
      data: account,
    };
  }

  @Patch('me/daily-cap')
  @Roles('customer')
  @ApiOperation({
    summary: 'Update configurable daily spending limit (daily_cap)',
  })
  @ApiResponse({ status: 200, description: 'Daily cap updated' })
  @ApiResponse({ status: 400, description: 'Invalid daily cap value' })
  async updateDailyCap(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateDailyCapDto,
    @Req() req: Request,
  ) {
    const account = await this.accountsService.updateDailyCap(
      user.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Daily spending cap updated successfully.',
      data: account,
    };
  }

  @Patch('me/security-settings')
  @Roles('customer')
  @ApiOperation({
    summary: 'Toggle withdrawal MPIN confirmation flag (req_pin_to_withdraw)',
  })
  @ApiResponse({ status: 200, description: 'Security settings updated' })
  async updateSecuritySettings(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateSecuritySettingsDto,
    @Req() req: Request,
  ) {
    const settings = await this.accountsService.updateSecuritySettings(
      user.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Security settings updated successfully.',
      data: settings,
    };
  }
}

@ApiTags('Admin - Accounts')
@ApiBearerAuth('JWT-auth')
@Controller('admin/accounts')
export class AdminAccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Patch(':id/status')
  @Roles('admin')
  @ApiParam({ name: 'id', format: 'uuid', description: 'Target account UUID' })
  @ApiOperation({
    summary:
      'Admin override to freeze, activate, or close a student account (logs audit event)',
  })
  @ApiResponse({ status: 200, description: 'Account status updated' })
  @ApiResponse({ status: 403, description: 'Admin role required' })
  @ApiResponse({ status: 404, description: 'Account not found' })
  async updateAccountStatus(
    @CurrentUser() admin: JwtPayload,
    @Param('id', ParseUUIDPipe) accountId: string,
    @Body() dto: UpdateAccountStatusDto,
    @Req() req: Request,
  ) {
    const account = await this.accountsService.adminUpdateStatus(
      admin.sub,
      accountId,
      dto,
      extractClientIp(req),
    );
    return {
      message: `Account status updated to '${account.status}'.`,
      data: account,
    };
  }
}
