import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { SUPPORT_TYPES } from './create-support-request.dto';

export class SupportRequestsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['pending', 'resolved'] })
  @IsOptional()
  @IsIn(['pending', 'resolved'])
  status?: 'pending' | 'resolved';

  @ApiPropertyOptional({ enum: SUPPORT_TYPES })
  @IsOptional()
  @IsIn(SUPPORT_TYPES)
  type?: (typeof SUPPORT_TYPES)[number];
}
