import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export const SUPPORT_TYPES = ['general', 'close_account'] as const;
export const SUPPORT_TOPICS = [
  'cash_in',
  'cash_out',
  'transfer',
  'pockets',
  'account',
  'other',
] as const;

export class CreateSupportRequestDto {
  @ApiProperty({ enum: SUPPORT_TYPES, example: 'general' })
  @IsIn(SUPPORT_TYPES)
  type: (typeof SUPPORT_TYPES)[number];

  @ApiProperty({ enum: SUPPORT_TOPICS, example: 'account' })
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value.trim().toLowerCase().replace(/-/g, '_')
      : value,
  )
  @IsIn(SUPPORT_TOPICS)
  topic: (typeof SUPPORT_TOPICS)[number];

  @ApiProperty({
    example: 'Please help me review my frozen account.',
    maxLength: 500,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  message: string;

  @ApiPropertyOptional({
    example: 'PKT9X2K4M8P1',
    maxLength: 30,
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  related_reference?: string;
}
