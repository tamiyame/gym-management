import { messagingApi } from '@line/bot-sdk';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class LineChannel {
  private readonly logger = new Logger(LineChannel.name);
  private client: messagingApi.MessagingApiClient | null = null;

  constructor(private readonly cfg: ConfigService) {
    const token = this.cfg.get<string>('LINE_CHANNEL_ACCESS_TOKEN');
    if (token) {
      this.client = new messagingApi.MessagingApiClient({ channelAccessToken: token });
    } else {
      this.logger.warn('LINE disabled: LINE_CHANNEL_ACCESS_TOKEN missing');
    }
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  async pushText(userId: string, text: string): Promise<void> {
    if (!this.client) {
      this.logger.log(`[LINE disabled] → ${userId}: ${text}`);
      return;
    }
    await this.client.pushMessage({
      to: userId,
      messages: [{ type: 'text', text: text.slice(0, 5000) }],
    });
  }
}
