import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { EmailChannel } from './channels/email.channel';
import { LineChannel } from './channels/line.channel';
import { NotificationsController } from './notifications.controller';
import { NotificationsHandler } from './notifications.handler';
import { NotificationsProcessor } from './notifications.processor';
import { NOTIFICATIONS_QUEUE, NotificationsService } from './notifications.service';
import { TemplateRegistry } from './template-registry';

@Module({
  imports: [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE })],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsProcessor,
    NotificationsHandler,
    TemplateRegistry,
    LineChannel,
    EmailChannel,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
