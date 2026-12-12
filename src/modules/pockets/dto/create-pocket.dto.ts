import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
} from 'class-validator';

export class CreatePocketDto {
  @ApiProperty({ example: 'Emergency Fund', maxLength: 60 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name: string;

  @ApiProperty({ example: 5000.0, description: 'Target savings goal in PHP' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(10000000.0)
  target_amount: number;

  @ApiPropertyOptional({
    example: '2027-06-01',
    description: 'Optional maturity lock date (YYYY-MM-DD) blocking withdrawals',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'locked_until must be a valid date in YYYY-MM-DD format.',
  })
  locked_until?: string;
}
