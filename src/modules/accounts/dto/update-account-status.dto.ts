import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional } from 'class-validator';

export class UpdateAccountStatusDto {
  @ApiProperty({
    enum: ['active', 'frozen', 'closed'],
    example: 'frozen',
    description: 'Target lifecycle status for the student account',
  })
  @IsIn(['active', 'frozen', 'closed'])
  status: 'active' | 'frozen' | 'closed';

  @ApiPropertyOptional({
    example: '2026-12-20T00:00:00.000Z',
    description: 'Optional ISO-8601 timestamp when a temporary freeze ends',
  })
  @IsOptional()
  @IsISO8601()
  frozen_until?: string;
}
