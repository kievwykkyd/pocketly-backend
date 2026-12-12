import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../../common/decorators';
import { AuditLogsService } from './audit-logs.service';
import { AuditLogsQueryDto } from './dto/audit-logs-query.dto';

@ApiTags('Admin - Audit Logs')
@ApiBearerAuth('JWT-auth')
@Controller('admin/audit-logs')
export class AuditLogsController {
  constructor(private readonly auditLogsService: AuditLogsService) {}

  @Get()
  @Roles('admin')
  @ApiOperation({
    summary:
      'Retrieve paginated system-wide security and administrative audit logs (append-only)',
  })
  @ApiResponse({ status: 200, description: 'Audit logs retrieved' })
  @ApiResponse({ status: 403, description: 'Admin role required' })
  async findAll(@Query() query: AuditLogsQueryDto) {
    const data = await this.auditLogsService.findAll(query);
    return {
      message: 'Audit logs retrieved successfully.',
      data,
    };
  }
}
