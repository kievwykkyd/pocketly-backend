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
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';
import { CurrentUser, Roles } from '../../common/decorators';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { extractClientIp } from '../../common/utils/ip.util';
import { CreatePartnerBankDto } from './dto/create-partner-bank.dto';
import { UpdatePartnerBankDto } from './dto/update-partner-bank.dto';
import { PartnerBanksService } from './partner-banks.service';

@ApiTags('Partner Banks')
@ApiBearerAuth('JWT-auth')
@Controller('partner-banks')
export class PartnerBanksController {
  constructor(private readonly partnerBanksService: PartnerBanksService) {}

  @Get()
  @Roles('customer', 'admin')
  @ApiQuery({
    name: 'include_inactive',
    required: false,
    type: Boolean,
    description: 'Admin-only flag to include disabled partner banks',
  })
  @ApiOperation({
    summary: 'List active commercial partner banks, routing codes, and fees',
  })
  @ApiResponse({ status: 200, description: 'Partner banks listed' })
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query('include_inactive') includeInactive?: string,
  ) {
    const banks = await this.partnerBanksService.findAll(
      user,
      includeInactive === 'true',
    );
    return {
      message: 'Partner banks retrieved successfully.',
      data: banks,
    };
  }
}

@ApiTags('Admin - Partner Banks')
@ApiBearerAuth('JWT-auth')
@Controller('admin/partner-banks')
export class AdminPartnerBanksController {
  constructor(private readonly partnerBanksService: PartnerBanksService) {}

  @Post()
  @Roles('admin')
  @ApiOperation({
    summary: 'Register a new partner bank institution with routing code & fee',
  })
  @ApiResponse({ status: 201, description: 'Partner bank created' })
  @ApiResponse({ status: 403, description: 'Admin role required' })
  @ApiResponse({ status: 409, description: 'Duplicate bank code' })
  async create(
    @CurrentUser() admin: JwtPayload,
    @Body() dto: CreatePartnerBankDto,
    @Req() req: Request,
  ) {
    const bank = await this.partnerBanksService.create(
      admin.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Partner bank created successfully.',
      data: bank,
    };
  }

  @Patch(':id')
  @Roles('admin')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Update partner bank transfer fee or toggle is_active status',
  })
  @ApiResponse({ status: 200, description: 'Partner bank updated' })
  @ApiResponse({ status: 404, description: 'Partner bank not found' })
  async update(
    @CurrentUser() admin: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePartnerBankDto,
    @Req() req: Request,
  ) {
    const bank = await this.partnerBanksService.update(
      admin.sub,
      id,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Partner bank updated successfully.',
      data: bank,
    };
  }
}
