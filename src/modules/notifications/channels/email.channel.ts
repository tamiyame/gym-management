import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

@Injectable()
export class EmailChannel {
  private readonly logger = new Logger(EmailChannel.name);
  private transporter: nodemailer.Transporter | null = null;
  private fromAddress: string | undefined;

  constructor(private readonly cfg: ConfigService) {
    const host = this.cfg.get<string>('SMTP_HOST');
    if (!host) {
      this.logger.warn('Email disabled: SMTP_HOST missing');
      return;
    }
    this.transporter = nodemailer.createTransport({
      host,
      port: parseInt(this.cfg.get<string>('SMTP_PORT') ?? '587', 10),
      secure: false,
      auth: this.cfg.get<string>('SMTP_USER')
        ? {
            user: this.cfg.getOrThrow<string>('SMTP_USER'),
            pass: this.cfg.getOrThrow<string>('SMTP_PASS'),
          }
        : undefined,
    });
    this.fromAddress = this.cfg.get<string>('SMTP_FROM') ?? 'noreply@gym.local';
  }

  get enabled(): boolean {
    return this.transporter !== null;
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    if (!this.transporter) {
      this.logger.log(`[Email disabled] → ${to} / ${subject}: ${text}`);
      return;
    }
    await this.transporter.sendMail({
      from: this.fromAddress,
      to,
      subject,
      text,
    });
  }
}
