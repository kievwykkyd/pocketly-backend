import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

export const TRANSACTION_TYPES = [
  'cash_in',
  'cash_out',
  'transfer_out',
  'transfer_in',
  'pocket_deposit',
  'pocket_withdraw',
  'external_transfer_out',
] as const;

export class TransactionHistoryQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: TRANSACTION_TYPES })
  @IsOptional()
  @IsIn(TRANSACTION_TYPES)
  type?: (typeof TRANSACTION_TYPES)[number];

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  pocket_id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Admin-only filter by account UUID',
  })
  @IsOptional()
  @IsUUID()
  account_id?: string;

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
