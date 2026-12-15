import { Module } from '@nestjs/common';
import {
  AdminSupportRequestsController,
  SupportRequestsController,
} from './support-requests.controller';
import { SupportRequestsService } from './support-requests.service';

@Module({
  controllers: [SupportRequestsController, AdminSupportRequestsController],
  providers: [SupportRequestsService],
  exports: [SupportRequestsService],
})
export class SupportRequestsModule {}
