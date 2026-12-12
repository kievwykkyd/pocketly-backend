import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
} from 'class-validator';

export class TransferDto {
  @ApiProperty({
    example: '1000000002',
    description: '10-digit recipient Pocketly account number',
  })
  @IsString()
  @Length(10, 10)
  @Matches(/^\d{10}$/, {
    message: 'counterparty_account_number must be a 10-digit account number.',
  })
  counterparty_account_number: string;

  @ApiProperty({
    example: 450.0,
    description: 'Transfer amount in PHP (max 2 decimal places)',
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
    example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    description: 'Required client UUID v4 idempotency key for replay protection',
  })
  @IsUUID('4')
  idempotency_key: string;

  @ApiPropertyOptional({
    example: 'Midterm project contribution',
    maxLength: 140,
  })
  @IsOptional()
  @IsString()
  @MaxLength(140)
  note?: string;
}
