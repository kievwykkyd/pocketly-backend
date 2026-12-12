import { Module } from '@nestjs/common';
import {
  AdminPartnerBanksController,
  PartnerBanksController,
} from './partner-banks.controller';
import { PartnerBanksService } from './partner-banks.service';

@Module({
  controllers: [PartnerBanksController, AdminPartnerBanksController],
  providers: [PartnerBanksService],
  exports: [PartnerBanksService],
})
export class PartnerBanksModule {}
