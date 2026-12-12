import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class ProcessCashRequestDto {
  @ApiProperty({
    example: 'PKT9X2K4M8P1',
    description: '12-character alphanumeric slip reference code',
  })
  @IsString()
  @Length(6, 12)
  reference_code: string;

  @ApiProperty({ enum: ['approve', 'reject'], example: 'approve' })
  @IsIn(['approve', 'reject'])
  action: 'approve' | 'reject';

  @ApiPropertyOptional({
    example: 'Cash verified at campus counter #1',
    maxLength: 140,
  })
  @IsOptional()
  @IsString()
  @MaxLength(140)
  note?: string;
}
