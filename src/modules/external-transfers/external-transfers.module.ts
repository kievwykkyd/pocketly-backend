import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SpendingLogsModule } from '../spending-logs/spending-logs.module';
import { ExternalTransfersController } from './external-transfers.controller';
import { ExternalTransfersService } from './external-transfers.service';

@Module({
  imports: [AuthModule, SpendingLogsModule],
  controllers: [ExternalTransfersController],
  providers: [ExternalTransfersService],
  exports: [ExternalTransfersService],
})
export class ExternalTransfersModule {}
