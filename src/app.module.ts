import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtAuthGuard, RolesGuard } from './common/guards';
import { AuditLogInterceptor } from './common/interceptors';
import appConfig from './config/app.config';
import { envValidationSchema } from './config/env.schema';
import jwtConfig from './config/jwt.config';
import { AccountsModule } from './modules/accounts/accounts.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { AuthModule } from './modules/auth/auth.module';
import { CashRequestsModule } from './modules/cash-requests/cash-requests.module';
import { ExternalTransfersModule } from './modules/external-transfers/external-transfers.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PartnerBanksModule } from './modules/partner-banks/partner-banks.module';
import { PocketsModule } from './modules/pockets/pockets.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { SpendingLogsModule } from './modules/spending-logs/spending-logs.module';
import { SupportRequestsModule } from './modules/support-requests/support-requests.module';
import { TransactionsModule } from './modules/transactions/transactions.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, jwtConfig],
      validationSchema: envValidationSchema,
      validationOptions: {
        abortEarly: false,
      },
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    UsersModule,
    AccountsModule,
    SpendingLogsModule,
    PocketsModule,
    TransactionsModule,
    CashRequestsModule,
    PartnerBanksModule,
    ExternalTransfersModule,
    NotificationsModule,
    AuditLogsModule,
    SupportRequestsModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditLogInterceptor,
    },
  ],
})
export class AppModule {}
