import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { EmailChannel } from './channels/email.channel';
import { LineChannel } from './channels/line.channel';
import { Channel, SendNotificationDto } from './dto/notifications.dto';
import { NOTIFICATIONS_QUEUE } from './notifications.service';
import { TemplateRegistry } from './template-registry';

@Processor(NOTIFICATIONS_QUEUE)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly templates: TemplateRegistry,
    private readonly line: LineChannel,
    private readonly email: EmailChannel,
  ) {
    super();
  }

  async process(job: Job<SendNotificationDto>) {
    if (job.name !== 'send-notification') return;

    const { to, channels, template, variables } = job.data;

    const member = await this.prisma.member.findUnique({
      where: { id: to },
      include: { user: true },
    });
    if (!member) {
      this.logger.warn(`Notification: member ${to} not found, skipping`);
      return;
    }

    const payload = this.templates.render(template, variables);

    for (const channel of channels) {
      try {
        await this.dispatch(channel, member, payload);
      } catch (err) {
        this.logger.error(
          `Channel ${channel} failed for member ${to}: ${(err as Error).message}`,
        );
        throw err;
      }
    }
  }

  private async dispatch(
    channel: Channel,
    member: {
      email: string | null;
      phone: string;
      user: { email: string } | null;
      emergencyContact: unknown;
    },
    payload: { subject?: string; text: string },
  ) {
    switch (channel) {
      case 'LINE': {
        const lineUserId = this.resolveLineUserId(member);
        if (!lineUserId) {
          this.logger.log('Skip LINE: no LINE user id on member');
          return;
        }
        await this.line.pushText(lineUserId, payload.text);
        return;
      }
      case 'EMAIL': {
        const address = member.email ?? member.user?.email;
        if (!address) {
          this.logger.log('Skip email: no address on member');
          return;
        }
        await this.email.send(address, payload.subject ?? 'Gym notification', payload.text);
        return;
      }
      default:
        this.logger.warn(`Unsupported channel: ${channel}`);
    }
  }

  private resolveLineUserId(member: {
    emergencyContact: unknown;
  }): string | null {
    const ec = member.emergencyContact as Record<string, unknown> | null;
    const line = ec?.lineUserId;
    return typeof line === 'string' ? line : null;
  }
}
