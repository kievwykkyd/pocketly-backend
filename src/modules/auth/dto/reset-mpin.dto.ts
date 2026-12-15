import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';

export class ResetMpinDto {
  @ApiProperty({
    example: '+639171111111',
    description: 'Registered Philippine mobile phone number (+639XXXXXXXXX)',
  })
  @IsString()
  @Matches(/^\+639\d{9}$/, {
    message:
      'phone_number must be a valid Philippine mobile number (+639XXXXXXXXX).',
  })
  phone_number: string;

  @ApiPropertyOptional({
    example: '482913',
    description:
      'Optional 6-digit verification code (if verification_token was not obtained from /api/auth/verify-otp)',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'code must be a 6-digit verification code.',
  })
  code?: string;

  @ApiPropertyOptional({
    description:
      'Short-lived single-use verification token returned by /api/auth/verify-otp',
  })
  @IsOptional()
  @IsString()
  verification_token?: string;

  @ApiProperty({
    example: '2580',
    description: 'New 4 to 6 digit numeric MPIN',
  })
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'new_mpin must be a 4 to 6 digit numeric PIN.',
  })
  new_mpin: string;
}
