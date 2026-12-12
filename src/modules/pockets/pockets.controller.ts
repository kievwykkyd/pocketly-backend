import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { CreatePocketDto } from './dto/create-pocket.dto';
import { PocketReallocationDto } from './dto/pocket-reallocation.dto';
import { UpdatePocketDto } from './dto/update-pocket.dto';
import { PocketsService } from './pockets.service';

@ApiTags('Goal Pockets')
@ApiBearerAuth('JWT-auth')
@Controller('pockets')
export class PocketsController {
  constructor(private readonly pocketsService: PocketsService) {}

  @Post()
  @Roles('customer')
  @ApiOperation({
    summary:
      'Create a named Goal Pocket with target_amount and optional locked_until date',
  })
  @ApiResponse({ status: 201, description: 'Goal Pocket created' })
  @ApiResponse({ status: 409, description: 'Duplicate pocket name for account' })
  async create(@CurrentUser() user: JwtPayload, @Body() dto: CreatePocketDto) {
    const pocket = await this.pocketsService.create(user.sub, dto);
    return {
      message: 'Goal Pocket created successfully.',
      data: pocket,
    };
  }

  @Get()
  @Roles('customer')
  @ApiOperation({
    summary: 'List all Goal Pockets for the student with dynamic progress %',
  })
  @ApiResponse({ status: 200, description: 'Goal Pockets listed' })
  async findAll(@CurrentUser() user: JwtPayload) {
    const pockets = await this.pocketsService.findAll(user.sub);
    return {
      message: 'Goal Pockets retrieved successfully.',
      data: pockets,
    };
  }

  @Patch(':id')
  @Roles('customer')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Update Goal Pocket name, target_amount, or extend locked_until',
  })
  @ApiResponse({ status: 200, description: 'Goal Pocket updated' })
  @ApiResponse({ status: 404, description: 'Goal Pocket not found' })
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePocketDto,
  ) {
    const pocket = await this.pocketsService.update(user.sub, id, dto);
    return {
      message: 'Goal Pocket updated successfully.',
      data: pocket,
    };
  }

  @Delete(':id')
  @Roles('customer')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Close/soft-delete a Goal Pocket (requires balance == 0.00)',
  })
  @ApiResponse({ status: 200, description: 'Goal Pocket closed' })
  @ApiResponse({ status: 400, description: 'Pocket has non-zero balance' })
  @ApiResponse({ status: 404, description: 'Goal Pocket not found' })
  async remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const pocket = await this.pocketsService.remove(user.sub, id);
    return {
      message: 'Goal Pocket closed successfully.',
      data: pocket,
    };
  }

  @Post(':id/deposit')
  @Roles('customer')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Reallocate funds from main spendable balance into Goal Pocket',
  })
  @ApiResponse({ status: 201, description: 'Deposit completed' })
  @ApiResponse({ status: 400, description: 'Insufficient main balance' })
  async deposit(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PocketReallocationDto,
  ) {
    const result = await this.pocketsService.deposit(user.sub, id, dto);
    return {
      message: 'Goal Pocket deposit completed successfully.',
      data: result,
    };
  }

  @Post(':id/withdraw')
  @Roles('customer')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary:
      'Withdraw funds from Goal Pocket to main balance (enforces locked_until <= today)',
  })
  @ApiResponse({ status: 201, description: 'Withdrawal completed' })
  @ApiResponse({
    status: 400,
    description: 'Pocket locked or insufficient pocket balance',
  })
  async withdraw(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PocketReallocationDto,
  ) {
    const result = await this.pocketsService.withdraw(user.sub, id, dto);
    return {
      message: 'Goal Pocket withdrawal completed successfully.',
      data: result,
    };
  }
}
