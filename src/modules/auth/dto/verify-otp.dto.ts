import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, Matches } from 'class-validator';

export const OTP_PURPOSES = ['register', 'forgot_mpin', 'cash_out'] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

export class VerifyOtpDto {
  @ApiProperty({
    example: '+639171111111',
    description: 'Philippine mobile phone number (+639XXXXXXXXX)',
  })
  @IsString()
  @Matches(/^\+639\d{9}$/, {
    message:
      'phone_number must be a valid Philippine mobile number (+639XXXXXXXXX).',
  })
  phone_number: string;

  @ApiProperty({
    example: '482913',
    description: '6-digit verification code sent via POST /api/auth/send-otp',
  })
  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'code must be a 6-digit verification code.',
  })
  code: string;

  @ApiProperty({ enum: OTP_PURPOSES, example: 'register' })
  @IsIn(OTP_PURPOSES)
  purpose: OtpPurpose;
}
