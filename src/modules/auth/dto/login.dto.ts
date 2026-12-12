import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class LoginDto {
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

  @ApiProperty({
    example: '1234',
    description: '4 to 6 digit numeric MPIN',
  })
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'mpin must be a 4 to 6 digit numeric PIN.',
  })
  mpin: string;
}
