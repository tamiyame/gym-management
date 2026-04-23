import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BookingsController } from './bookings.controller';
import { BookingsService, SCHEDULING_QUEUE } from './bookings.service';
import { ClassInstancesController } from './class-instances.controller';
import { ClassInstancesService } from './class-instances.service';
import { ClassTemplatesController } from './class-templates.controller';
import { ClassTemplatesService } from './class-templates.service';
import { OneOnOneStrategy } from './strategies/one-on-one.strategy';
import { SmallGroupStrategy } from './strategies/small-group.strategy';
import { WaitlistPromotionProcessor } from './waitlist-promotion.processor';

@Module({
  imports: [BullModule.registerQueue({ name: SCHEDULING_QUEUE })],
  controllers: [ClassTemplatesController, ClassInstancesController, BookingsController],
  providers: [
    ClassTemplatesService,
    ClassInstancesService,
    BookingsService,
    SmallGroupStrategy,
    OneOnOneStrategy,
    WaitlistPromotionProcessor,
  ],
  exports: [BookingsService, ClassInstancesService, ClassTemplatesService],
})
export class SchedulingModule {}
