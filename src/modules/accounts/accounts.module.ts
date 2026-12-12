import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SpendingLogsModule } from '../spending-logs/spending-logs.module';
import {
  AccountsController,
  AdminAccountsController,
} from './accounts.controller';
import { AccountsService } from './accounts.service';

@Module({
  imports: [SpendingLogsModule, AuthModule],
  controllers: [AccountsController, AdminAccountsController],
  providers: [AccountsService],
  exports: [AccountsService],
})
export class AccountsModule {}
