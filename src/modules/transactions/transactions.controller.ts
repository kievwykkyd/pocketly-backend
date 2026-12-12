import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';
import { CurrentUser, Roles } from '../../common/decorators';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { extractClientIp } from '../../common/utils/ip.util';
import { TransactionHistoryQueryDto } from './dto/transaction-history-query.dto';
import { TransferDto } from './dto/transfer.dto';
import { TransactionsService } from './transactions.service';

@ApiTags('Transactions')
@ApiBearerAuth('JWT-auth')
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  @Post('transfer')
  @Roles('customer')
  @ApiOperation({
    summary:
      'Execute an atomic double-entry P2P transfer with idempotency_key, FOR UPDATE locking, and daily_cap enforcement',
  })
  @ApiResponse({ status: 201, description: 'Transfer completed successfully' })
  @ApiResponse({
    status: 400,
    description:
      'Insufficient balance, self-transfer, or DAILY_CAP_EXCEEDED error',
  })
  @ApiResponse({ status: 401, description: 'Invalid MPIN or JWT' })
  @ApiResponse({ status: 404, description: 'Recipient account not found' })
  @ApiResponse({ status: 423, description: 'Account temporarily locked' })
  async transfer(
    @CurrentUser() user: JwtPayload,
    @Body() dto: TransferDto,
    @Req() req: Request,
  ) {
    const result = await this.transactionsService.executeP2PTransfer(
      user.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Transfer completed successfully.',
      data: result,
    };
  }

  @Get('history')
  @Roles('customer', 'admin')
  @ApiOperation({
    summary:
      'Fetch paginated, filterable transaction ledger history (scoped to own account for customers)',
  })
  @ApiResponse({ status: 200, description: 'Transaction history retrieved' })
  async history(
    @CurrentUser() user: JwtPayload,
    @Query() query: TransactionHistoryQueryDto,
  ) {
    const data = await this.transactionsService.getHistory(user, query);
    return {
      message: 'Transaction history retrieved successfully.',
      data,
    };
  }
}
