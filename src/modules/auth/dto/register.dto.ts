import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({
    example: '+639175551234',
    description: 'Philippine mobile phone number (+639XXXXXXXXX)',
  })
  @IsString()
  @Matches(/^\+639\d{9}$/, {
    message:
      'phone_number must be a valid Philippine mobile number (+639XXXXXXXXX).',
  })
  phone_number: string;

  @ApiPropertyOptional({
    example: 'student@university.edu.ph',
    description: 'Optional student email address',
  })
  @IsOptional()
  @IsEmail({}, { message: 'email must be a valid email address.' })
  @MaxLength(255)
  email?: string;

  @ApiProperty({
    example: 'Alex Rivera',
    description: 'Verified full legal name',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  full_name: string;

  @ApiProperty({
    example: '1234',
    description: '4 to 6 digit numeric MPIN',
  })
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'mpin must be a 4 to 6 digit numeric PIN.',
  })
  mpin: string;

  @ApiPropertyOptional({
    description:
      'Short-lived single-use verification token returned by /api/auth/verify-otp (purpose: register)',
  })
  @IsOptional()
  @IsString()
  verification_token?: string;
}
