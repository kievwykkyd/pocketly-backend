import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
} from 'class-validator';

export class PocketReallocationDto {
  @ApiProperty({ example: 250.0, description: 'Amount to reallocate in PHP' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(500000.0)
  amount: number;

  @ApiPropertyOptional({
    example: 'Weekly allowance savings',
    maxLength: 140,
  })
  @IsOptional()
  @IsString()
  @MaxLength(140)
  note?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional client UUID v4 idempotency key',
  })
  @IsOptional()
  @IsUUID('4')
  idempotency_key?: string;
}
