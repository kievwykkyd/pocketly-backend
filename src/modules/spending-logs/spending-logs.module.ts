import { Module } from '@nestjs/common';
import { SpendingLogsController } from './spending-logs.controller';
import { SpendingLogsService } from './spending-logs.service';

@Module({
  controllers: [SpendingLogsController],
  providers: [SpendingLogsService],
  exports: [SpendingLogsService],
})
export class SpendingLogsModule {}
