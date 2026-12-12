import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsPositive, Max } from 'class-validator';

export class UpdateDailyCapDto {
  @ApiProperty({
    example: 1000.0,
    description: 'New maximum daily outgoing spending limit in PHP (> 0)',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(500000.0)
  daily_cap: number;
}
