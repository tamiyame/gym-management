import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { PaymentsService } from '@/modules/billing/payments.service';
import { EcpayService } from './ecpay.service';
import { EcpayWebhookBody } from './ecpay.types';

@ApiTags('ecpay')
@Controller('payments/webhooks/ecpay')
export class EcpayWebhookController {
  private readonly logger = new Logger(EcpayWebhookController.name);

  constructor(
    private readonly ecpay: EcpayService,
    private readonly payments: PaymentsService,
  ) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'ECPay server-to-server payment callback (public)' })
  async handle(@Body() body: EcpayWebhookBody): Promise<string> {
    if (!this.ecpay.verifyWebhook(body)) {
      this.logger.warn(`Invalid MAC from ECPay: ${body.MerchantTradeNo}`);
      throw new BadRequestException('Invalid MAC');
    }

    const payment = await this.payments.findByMerchantTradeNo(body.MerchantTradeNo);
    if (!payment) {
      throw new NotFoundException(`Payment ${body.MerchantTradeNo} not found`);
    }

    if (body.RtnCode === '1') {
      await this.payments.markSucceeded(payment.id, {
        externalTxnId: body.TradeNo,
        paidAt: (body.PaymentDate
          ? new Date(body.PaymentDate.replace(/\//g, '-'))
          : new Date()
        ).toISOString(),
        rawResponse: body as Record<string, unknown>,
      });
    } else {
      await this.payments.markFailed(payment.id, body as Record<string, unknown>);
    }

    // ECPay expects this exact literal response, not JSON.
    return '1|OK';
  }
}
