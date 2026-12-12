import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { SpendingLogsQueryDto } from './dto/spending-logs-query.dto';
import { SpendingLogsService } from './spending-logs.service';

@ApiTags('Spending Logs')
@ApiBearerAuth('JWT-auth')
@Controller('spending-logs')
export class SpendingLogsController {
  constructor(private readonly spendingLogsService: SpendingLogsService) {}

  @Get()
  @Roles('customer')
  @ApiOperation({
    summary:
      'Retrieve daily expenditure logs and remaining daily spending cap metrics',
  })
  @ApiResponse({ status: 200, description: 'Spending logs retrieved' })
  async getMySpendingLogs(
    @CurrentUser() user: JwtPayload,
    @Query() query: SpendingLogsQueryDto,
  ) {
    const data = await this.spendingLogsService.getMySpendingLogs(
      user.sub,
      query,
    );
    return {
      message: 'Spending logs retrieved successfully.',
      data,
    };
  }
}
