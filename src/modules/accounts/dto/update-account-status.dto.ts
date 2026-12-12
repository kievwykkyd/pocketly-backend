import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export class UpdateAccountStatusDto {
  @ApiProperty({
    enum: ['active', 'frozen', 'closed'],
    example: 'frozen',
    description: 'Target lifecycle status for the student account',
  })
  @IsIn(['active', 'frozen', 'closed'])
  status: 'active' | 'frozen' | 'closed';
}
