import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SpendingLogsModule } from '../spending-logs/spending-logs.module';
import {
  CashierCashRequestsController,
  CashRequestsController,
} from './cash-requests.controller';
import { CashRequestsService } from './cash-requests.service';

@Module({
  imports: [AuthModule, SpendingLogsModule],
  controllers: [CashRequestsController, CashierCashRequestsController],
  providers: [CashRequestsService],
  exports: [CashRequestsService],
})
export class CashRequestsModule {}
