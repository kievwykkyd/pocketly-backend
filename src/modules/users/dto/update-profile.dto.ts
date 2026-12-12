import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Juan A. Dela Cruz' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  full_name?: string;

  @ApiPropertyOptional({ example: 'juan.new@student.pocketly.ph' })
  @IsOptional()
  @IsEmail({}, { message: 'email must be a valid email address.' })
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({
    example: '1234',
    description: 'Current 4–6 digit MPIN (required when setting new_mpin)',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'current_mpin must be a 4 to 6 digit numeric PIN.',
  })
  current_mpin?: string;

  @ApiPropertyOptional({
    example: '5678',
    description: 'New 4–6 digit MPIN',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4,6}$/, {
    message: 'new_mpin must be a 4 to 6 digit numeric PIN.',
  })
  new_mpin?: string;
}
