import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

export class CashRequestsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: ['pending', 'completed', 'rejected', 'expired', 'cancelled'],
  })
  @IsOptional()
  @IsIn(['pending', 'completed', 'rejected', 'expired', 'cancelled'])
  status?: 'pending' | 'completed' | 'rejected' | 'expired' | 'cancelled';

  @ApiPropertyOptional({ enum: ['cash_in', 'cash_out'] })
  @IsOptional()
  @IsIn(['cash_in', 'cash_out'])
  type?: 'cash_in' | 'cash_out';

  @ApiPropertyOptional({ example: 'PKT9X2K4M8P1' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  reference_code?: string;
}
