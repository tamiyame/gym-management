import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef } from '@nestjs/common';
import { BillingModule } from '@/modules/billing/billing.module';
import { EcpayWebhookController } from './ecpay/ecpay-webhook.controller';
import { EcpayService } from './ecpay/ecpay.service';
import { CalendarSyncHandler } from './google/calendar-sync.handler';
import {
  CalendarSyncProcessor,
  INTEGRATIONS_QUEUE,
} from './google/calendar-sync.processor';
import { GoogleCalendarService } from './google/google-calendar.service';
import { GoogleOAuthController } from './google/google-oauth.controller';

@Module({
  imports: [
    forwardRef(() => BillingModule),
    BullModule.registerQueue({ name: INTEGRATIONS_QUEUE }),
  ],
  controllers: [EcpayWebhookController, GoogleOAuthController],
  providers: [
    EcpayService,
    GoogleCalendarService,
    CalendarSyncProcessor,
    CalendarSyncHandler,
  ],
  exports: [EcpayService, GoogleCalendarService],
})
export class IntegrationsModule {}
