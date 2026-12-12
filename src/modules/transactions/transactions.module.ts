import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SpendingLogsModule } from '../spending-logs/spending-logs.module';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';

@Module({
  imports: [AuthModule, SpendingLogsModule],
  controllers: [TransactionsController],
  providers: [TransactionsService],
  exports: [TransactionsService],
})
export class TransactionsModule {}
