import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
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
import { CashRequestsService } from './cash-requests.service';
import { CashRequestsQueryDto } from './dto/cash-requests-query.dto';
import { CreateCashRequestDto } from './dto/create-cash-request.dto';
import { ProcessCashRequestDto } from './dto/process-cash-request.dto';

@ApiTags('Cash Requests')
@ApiBearerAuth('JWT-auth')
@Controller('cash-requests')
export class CashRequestsController {
  constructor(private readonly cashRequestsService: CashRequestsService) {}

  @Post()
  @Roles('customer')
  @ApiOperation({
    summary:
      'Generate a time-bound (+24h) cash-in or cash-out slip with optional pocket_id target',
  })
  @ApiResponse({ status: 201, description: 'Cash request slip generated' })
  @ApiResponse({
    status: 400,
    description: 'Insufficient balance, pocket locked, or daily cap exceeded',
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateCashRequestDto,
    @Req() req: Request,
  ) {
    const slip = await this.cashRequestsService.create(
      user.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Cash request slip generated successfully.',
      data: slip,
    };
  }

  @Get()
  @Roles('customer', 'cashier', 'admin')
  @ApiOperation({
    summary:
      'List pending and historical cash request slips (scoped to own account for customers)',
  })
  @ApiResponse({ status: 200, description: 'Cash requests retrieved' })
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: CashRequestsQueryDto,
  ) {
    const data = await this.cashRequestsService.findAll(user, query);
    return {
      message: 'Cash requests retrieved successfully.',
      data,
    };
  }

  @Delete(':id')
  @Roles('customer')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Cancel an unclaimed pending cash request slip before processing',
  })
  @ApiResponse({ status: 200, description: 'Cash request cancelled' })
  @ApiResponse({ status: 400, description: 'Slip is not in pending status' })
  @ApiResponse({ status: 404, description: 'Cash request not found' })
  async cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const slip = await this.cashRequestsService.cancel(user.sub, id);
    return {
      message: 'Cash request cancelled successfully.',
      data: slip,
    };
  }
}

@ApiTags('Cashier - Cash Requests')
@ApiBearerAuth('JWT-auth')
@Controller('cashier/cash-requests')
export class CashierCashRequestsController {
  constructor(private readonly cashRequestsService: CashRequestsService) {}

  @Post('process')
  @Roles('cashier', 'admin')
  @ApiOperation({
    summary:
      'Validate slip reference_code and approve or reject an over-the-counter cash slip',
  })
  @ApiResponse({ status: 201, description: 'Cash slip processed' })
  @ApiResponse({
    status: 400,
    description: 'Slip expired, already processed, or exceeds daily cap',
  })
  @ApiResponse({ status: 403, description: 'Cashier or admin role required' })
  @ApiResponse({ status: 404, description: 'Slip not found' })
  async process(
    @CurrentUser() staff: JwtPayload,
    @Body() dto: ProcessCashRequestDto,
    @Req() req: Request,
  ) {
    const result = await this.cashRequestsService.processByCashier(
      staff.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message:
        dto.action === 'approve'
          ? 'Cash request approved and fulfilled successfully.'
          : 'Cash request rejected.',
      data: result,
    };
  }
}
