import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef } from '@nestjs/common';
import { IntegrationsModule } from '@/modules/integrations/integrations.module';
import { AuditLogService } from './audit-log.service';
import { BILLING_QUEUE, BillingEventHandler } from './billing-event.handler';
import { BillingQueueProcessor } from './billing-queue.processor';
import { CommissionsController } from './commissions.controller';
import { CommissionsService } from './commissions.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: BILLING_QUEUE }),
    forwardRef(() => IntegrationsModule),
  ],
  controllers: [
    PaymentsController,
    RefundsController,
    SubscriptionsController,
    CommissionsController,
  ],
  providers: [
    AuditLogService,
    PaymentsService,
    RefundsService,
    SubscriptionsService,
    CommissionsService,
    BillingEventHandler,
    BillingQueueProcessor,
  ],
  exports: [
    PaymentsService,
    RefundsService,
    SubscriptionsService,
    CommissionsService,
    AuditLogService,
  ],
})
export class BillingModule {}
