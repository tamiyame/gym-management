import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ExpiryScheduler } from './expiry.scheduler';
import { MembershipProcessor } from './membership.processor';
import { MembershipsController } from './memberships.controller';
import { MembershipsService } from './memberships.service';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';
import { MEMBERSHIP_QUEUE, SuspensionsService } from './suspensions.service';

@Module({
  imports: [BullModule.registerQueue({ name: MEMBERSHIP_QUEUE })],
  controllers: [PlansController, MembershipsController],
  providers: [
    PlansService,
    MembershipsService,
    SuspensionsService,
    ExpiryScheduler,
    MembershipProcessor,
  ],
  exports: [MembershipsService, PlansService, SuspensionsService],
})
export class MembershipsModule {}
