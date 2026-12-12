import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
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
import { NotificationsQueryDto } from './dto/notifications-query.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth('JWT-auth')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @Roles('customer')
  @ApiOperation({
    summary:
      'Retrieve paginated user notifications (cap warnings, goal hits, transfers, slips)',
  })
  @ApiResponse({ status: 200, description: 'Notifications retrieved' })
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: NotificationsQueryDto,
  ) {
    const data = await this.notificationsService.findAll(user.sub, query);
    return {
      message: 'Notifications retrieved successfully.',
      data,
    };
  }

  @Patch(':id/read')
  @Roles('customer')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({
    summary: 'Mark a specific notification alert as read (is_read = true)',
  })
  @ApiResponse({ status: 200, description: 'Notification marked as read' })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async markAsRead(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const notification = await this.notificationsService.markAsRead(
      user.sub,
      id,
    );
    return {
      message: 'Notification marked as read.',
      data: notification,
    };
  }
}
