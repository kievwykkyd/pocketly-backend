import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

export class SpendingLogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: '2026-10-01',
    description: 'Inclusive start date (YYYY-MM-DD)',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'from must be a valid date in YYYY-MM-DD format.',
  })
  from?: string;

  @ApiPropertyOptional({
    example: '2026-10-31',
    description: 'Inclusive end date (YYYY-MM-DD)',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'to must be a valid date in YYYY-MM-DD format.',
  })
  to?: string;
}
