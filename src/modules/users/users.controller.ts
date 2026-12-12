import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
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
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth('JWT-auth')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @Roles('customer', 'cashier', 'admin')
  @ApiOperation({
    summary: 'Retrieve authenticated user profile, role, and account status',
  })
  @ApiResponse({ status: 200, description: 'User profile retrieved' })
  async getMe(@CurrentUser() user: JwtPayload) {
    const profile = await this.usersService.getMe(user.sub);
    return {
      message: 'User profile retrieved successfully.',
      data: profile,
    };
  }

  @Patch('me')
  @Roles('customer')
  @ApiOperation({
    summary: 'Update student profile details (full_name, email) or rotate MPIN',
  })
  @ApiResponse({ status: 200, description: 'Profile updated successfully' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Incorrect current MPIN' })
  @ApiResponse({ status: 409, description: 'Email already in use' })
  async updateMe(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateProfileDto,
    @Req() req: Request,
  ) {
    const updated = await this.usersService.updateMe(
      user.sub,
      dto,
      extractClientIp(req),
    );
    return {
      message: 'Profile updated successfully.',
      data: updated,
    };
  }
}
