import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { CreateSupportRequestDto } from './dto/create-support-request.dto';
import { ResolveSupportRequestDto } from './dto/resolve-support-request.dto';
import { SupportRequestsQueryDto } from './dto/support-requests-query.dto';
import { SupportRequestsService } from './support-requests.service';

@ApiTags('Support Requests')
@ApiBearerAuth('JWT-auth')
@Controller('support-requests')
export class SupportRequestsController {
  constructor(
    private readonly supportRequestsService: SupportRequestsService,
  ) {}

  @Post()
  @Roles('customer')
  @ApiOperation({
    summary:
      'Submit a customer support or account closure request (allowed even when account is frozen)',
  })
  @ApiResponse({ status: 201, description: 'Support request created' })
  @ApiResponse({
    status: 409,
    description: 'Duplicate pending close_account request',
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateSupportRequestDto,
    @Req() req: Request,
  ) {
    const created = await this.supportRequestsService.create(
      user.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Support request submitted successfully.',
      data: created,
    };
  }

  @Get()
  @Roles('customer')
  @ApiOperation({
    summary: 'List authenticated customer support requests (newest first)',
  })
  @ApiResponse({ status: 200, description: 'Support requests retrieved' })
  async findMine(
    @CurrentUser() user: JwtPayload,
    @Query() query: SupportRequestsQueryDto,
  ) {
    const data = await this.supportRequestsService.findMine(user.sub, query);
    return {
      message: 'Support requests retrieved successfully.',
      data,
    };
  }
}

@ApiTags('Admin - Support Requests')
@ApiBearerAuth('JWT-auth')
@Controller('admin/support-requests')
export class AdminSupportRequestsController {
  constructor(
    private readonly supportRequestsService: SupportRequestsService,
  ) {}

  @Get()
  @Roles('admin')
  @ApiOperation({
    summary:
      'List all customer support & account closure requests with customer and account info',
  })
  @ApiResponse({ status: 200, description: 'Support requests retrieved' })
  async findAll(@Query() query: SupportRequestsQueryDto) {
    const data = await this.supportRequestsService.findAllForAdmin(query);
    return {
      message: 'Support requests retrieved successfully.',
      data,
    };
  }

  @Patch(':id')
  @Roles('admin')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary:
      'Mark a support request resolved with an optional resolution_note and notify the customer',
  })
  @ApiResponse({ status: 200, description: 'Support request resolved' })
  @ApiResponse({ status: 404, description: 'Support request not found' })
  async resolve(
    @CurrentUser() admin: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveSupportRequestDto,
    @Req() req: Request,
  ) {
    const updated = await this.supportRequestsService.resolve(
      admin.sub,
      id,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Support request resolved successfully.',
      data: updated,
    };
  }
}
