import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreatePartnerBankDto {
  @ApiProperty({ example: 'Land Bank of the Philippines', maxLength: 80 })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @ApiProperty({
    example: 'LBP',
    description: 'Unique alphanumeric bank routing code (2–10 uppercase chars)',
  })
  @IsString()
  @Matches(/^[A-Z0-9]{2,10}$/, {
    message: 'code must be 2 to 10 uppercase alphanumeric characters.',
  })
  code: string;

  @ApiProperty({ example: 15.0, description: 'Inter-bank transfer fee in PHP' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000.0)
  fee: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
