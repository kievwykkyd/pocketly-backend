import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  Max,
} from 'class-validator';

export class CreateCashRequestDto {
  @ApiProperty({ enum: ['cash_in', 'cash_out'], example: 'cash_in' })
  @IsIn(['cash_in', 'cash_out'])
  type: 'cash_in' | 'cash_out';

  @ApiProperty({
    example: 500.0,
    description:
      'Cash slip amount in PHP (up to 100,000 for cash_in; up to 50,000 for cash_out)',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(100000.0)
  amount: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional target Goal Pocket UUID for direct pocket slip',
  })
  @IsOptional()
  @IsUUID()
  pocket_id?: string;

  @ApiPropertyOptional({
    example: '1234',
    description:
      '4–6 digit MPIN (required for cash_out when accounts.req_pin_to_withdraw is true)',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'mpin must be a 4 to 6 digit numeric PIN.',
  })
  mpin?: string;

  @ApiPropertyOptional({
    description:
      'Short-lived single-use verification token returned by /api/auth/verify-otp (purpose: cash_out)',
  })
  @IsOptional()
  @IsString()
  verification_token?: string;
}
