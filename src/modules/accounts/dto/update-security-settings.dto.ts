import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';

export class UpdateSecuritySettingsDto {
  @ApiProperty({
    example: true,
    description:
      'Whether MPIN re-verification is required on outgoing transfers and cash-outs',
  })
  @IsBoolean()
  req_pin_to_withdraw: boolean;

  @ApiPropertyOptional({
    example: '1234',
    description: 'Optional current MPIN confirmation',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'mpin must be a 4 to 6 digit numeric PIN.',
  })
  mpin?: string;
}
