import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';

export class UserEntity {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ nullable: true, example: 'juan@student.pocketly.ph' })
  email: string | null;

  @ApiProperty({ example: '+639171111111' })
  phone_number: string;

  @Exclude()
  mpin_hash: string;

  @ApiProperty({ example: 'Juan Dela Cruz' })
  full_name: string;

  @ApiProperty({ enum: ['customer', 'cashier', 'admin'] })
  role: string;

  @ApiProperty({ enum: ['active', 'suspended', 'closed'] })
  status: string;

  @Exclude()
  failed_login_count: number;

  @Exclude()
  locked_until: Date | null;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;

  @ApiPropertyOptional({ nullable: true })
  account_status?: string | null;

  @ApiPropertyOptional({ nullable: true })
  frozen_until?: Date | null;

  @ApiPropertyOptional({ nullable: true })
  account?: {
    id: string;
    account_number: string;
    status: string;
    frozen_until?: Date | null;
  } | null;

  constructor(partial: Partial<UserEntity>) {
    Object.assign(this, partial);
  }
}
