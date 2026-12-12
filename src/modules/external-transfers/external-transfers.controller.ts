import { Body, Controller, Post, Req } from '@nestjs/common';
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
import { CreateExternalTransferDto } from './dto/create-external-transfer.dto';
import { ExternalTransfersService } from './external-transfers.service';

@ApiTags('External Transfers')
@ApiBearerAuth('JWT-auth')
@Controller('external-transfers')
export class ExternalTransfersController {
  constructor(
    private readonly externalTransfersService: ExternalTransfersService,
  ) {}

  @Post()
  @Roles('customer')
  @ApiOperation({
    summary:
      'Initiate an outbound transfer to an active partner bank (validates amount + fee <= daily_cap & balance)',
  })
  @ApiResponse({
    status: 201,
    description: 'External transfer completed successfully',
  })
  @ApiResponse({
    status: 400,
    description:
      'Insufficient balance, inactive partner bank, or DAILY_CAP_EXCEEDED',
  })
  @ApiResponse({ status: 401, description: 'Invalid MPIN or JWT' })
  @ApiResponse({ status: 404, description: 'Partner bank not found' })
  async initiate(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateExternalTransferDto,
    @Req() req: Request,
  ) {
    const result = await this.externalTransfersService.initiateTransfer(
      user.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'External bank transfer completed successfully.',
      data: result,
    };
  }
}
