import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ResolveSupportRequestDto {
  @ApiProperty({ enum: ['resolved'], example: 'resolved' })
  @IsIn(['resolved'])
  status: 'resolved';

  @ApiPropertyOptional({
    example: 'Verified with customer and reactivated the account.',
    maxLength: 280,
  })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  resolution_note?: string;
}
