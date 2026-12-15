import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateExternalTransferDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Active partner bank UUID from GET /api/partner-banks',
  })
  @IsUUID()
  partner_bank_id: string;

  @ApiProperty({
    example: '001234567890',
    description: 'External bank recipient account number',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(6)
  @MaxLength(30)
  recipient_account_no: string;

  @ApiProperty({
    example: 'Pedro Penduko',
    description: 'External recipient full legal name',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  recipient_name: string;

  @ApiProperty({
    example: 300.0,
    description:
      'Principal transfer amount in PHP (amount + partner bank fee must fit within balance and daily_cap)',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(50000.0)
  amount: number;

  @ApiPropertyOptional({
    example: '1234',
    description:
      '4–6 digit MPIN (required when accounts.req_pin_to_withdraw is true)',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'mpin must be a 4 to 6 digit numeric PIN.',
  })
  mpin?: string;

  @ApiProperty({
    format: 'uuid',
    description: 'Required client UUID v4 idempotency key for replay protection',
  })
  @IsUUID('4')
  idempotency_key: string;

  @ApiPropertyOptional({ example: 'Dormitory rent payment', maxLength: 140 })
  @IsOptional()
  @IsString()
  @MaxLength(140)
  note?: string;

  @ApiPropertyOptional({
    description:
      'Short-lived single-use verification token returned by /api/auth/verify-otp (purpose: cash_out)',
  })
  @IsOptional()
  @IsString()
  verification_token?: string;
}
