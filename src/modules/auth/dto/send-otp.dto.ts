import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, Matches } from 'class-validator';
import { OTP_PURPOSES, OtpPurpose } from './verify-otp.dto';

export class SendOtpDto {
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

  @ApiProperty({ enum: OTP_PURPOSES, example: 'register' })
  @IsIn(OTP_PURPOSES)
  purpose: OtpPurpose;
}
