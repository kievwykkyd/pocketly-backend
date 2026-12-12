import { ApiPropertyOptional } from '@nestjs/swagger';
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

export class UpdatePocketDto {
  @ApiPropertyOptional({ example: 'Graduation Fund', maxLength: 60 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({ example: 10000.0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(10000000.0)
  target_amount?: number;

  @ApiPropertyOptional({
    example: '2027-12-31',
    description:
      'Optional extended maturity lock date (YYYY-MM-DD); cannot shorten an active lock date',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'locked_until must be a valid date in YYYY-MM-DD format.',
  })
  locked_until?: string;
}
