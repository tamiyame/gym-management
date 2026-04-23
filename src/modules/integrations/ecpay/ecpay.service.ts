import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InvoiceCarrierType } from '@prisma/client';
import axios from 'axios';
import { format } from 'date-fns';
import {
  calcCheckMacValue,
  decryptInvoicePayload,
  encryptInvoicePayload,
  verifyCheckMacValue,
} from './ecpay-mac.util';
import {
  EcpayChargeRecurringResult,
  EcpayCheckoutParams,
  EcpayInvoiceIssueParams,
  EcpayInvoiceIssueResult,
  EcpayRefundResult,
  EcpayWebhookBody,
} from './ecpay.types';

interface EcpayConfig {
  merchantId: string;
  hashKey: string;
  hashIv: string;
  paymentUrl: string;
  invoiceUrl: string;
  returnUrl: string;
  clientBackUrl: string;
}

@Injectable()
export class EcpayService {
  private readonly logger = new Logger(EcpayService.name);

  constructor(private readonly cfg: ConfigService) {}

  /** Build hidden-form-post parameters (client auto-submits to ECPay). */
  buildCheckoutParams(input: EcpayCheckoutParams): {
    action: string;
    params: Record<string, string>;
  } {
    const c = this.config();
    const params: Record<string, string> = {
      MerchantID: c.merchantId,
      MerchantTradeNo: input.merchantTradeNo,
      MerchantTradeDate: format(new Date(), 'yyyy/MM/dd HH:mm:ss'),
      PaymentType: 'aio',
      TotalAmount: input.amount.toString(),
      TradeDesc: encodeURIComponent(input.description ?? 'Gym membership'),
      ItemName: input.items.map((i) => `${i.description} x${i.quantity}`).join('#').slice(0, 400),
      ReturnURL: c.returnUrl,
      ClientBackURL: c.clientBackUrl,
      ChoosePayment: input.choosePayment ?? 'Credit',
      EncryptType: '1',
    };
    if (input.needExtraPaidInfo) params.NeedExtraPaidInfo = 'Y';
    params.CheckMacValue = calcCheckMacValue(params, {
      hashKey: c.hashKey,
      hashIv: c.hashIv,
      algo: 'sha256',
    });
    return { action: c.paymentUrl, params };
  }

  verifyWebhook(body: EcpayWebhookBody): boolean {
    const c = this.config();
    return verifyCheckMacValue(body as Record<string, string>, {
      hashKey: c.hashKey,
      hashIv: c.hashIv,
    });
  }

  /**
   * Charge a saved credit card via ECPay 信用卡定期定額.
   * Production endpoint: /Cashier/CaptureSettledCreditCard/V2 + card token flow.
   * This is a simplified wrapper; returns tradeNo on success.
   */
  async chargeRecurring(
    creditToken: string,
    amount: number,
    merchantTradeNo: string,
  ): Promise<EcpayChargeRecurringResult> {
    const c = this.config();
    const params: Record<string, string> = {
      MerchantID: c.merchantId,
      MerchantTradeNo: merchantTradeNo,
      CreditCardToken: creditToken,
      Amount: amount.toString(),
      TimeStamp: Math.floor(Date.now() / 1000).toString(),
    };
    params.CheckMacValue = calcCheckMacValue(params, {
      hashKey: c.hashKey,
      hashIv: c.hashIv,
    });

    this.logger.log(`Recurring charge request ${merchantTradeNo} amount=${amount}`);
    const res = await axios.post(
      `${stripTrailingSlash(c.paymentUrl).replace('/Cashier/AioCheckOut/V5', '')}/Cashier/CaptureSettledCreditCard/V2`,
      new URLSearchParams(params).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15_000 },
    );

    const body = parseFormUrlEncoded(String(res.data));
    if (body.RtnCode !== '1') {
      throw new Error(`ECPay recurring charge failed: ${body.RtnMsg ?? 'unknown'}`);
    }
    return {
      tradeNo: body.TradeNo ?? '',
      amount,
      paidAt: new Date(),
      raw: body,
    };
  }

  /** Credit-card refund. Requires the original TradeNo from success webhook. */
  async refund(externalTxnId: string, amount: number, merchantTradeNo: string): Promise<EcpayRefundResult> {
    const c = this.config();
    const params: Record<string, string> = {
      MerchantID: c.merchantId,
      MerchantTradeNo: merchantTradeNo,
      TradeNo: externalTxnId,
      Action: 'R',
      TotalAmount: amount.toString(),
    };
    params.CheckMacValue = calcCheckMacValue(params, {
      hashKey: c.hashKey,
      hashIv: c.hashIv,
    });

    this.logger.log(`Refund request for ${externalTxnId} amount=${amount}`);
    const res = await axios.post(
      `${stripTrailingSlash(c.paymentUrl).replace('/Cashier/AioCheckOut/V5', '')}/CreditDetail/DoAction`,
      new URLSearchParams(params).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15_000 },
    );
    const body = parseFormUrlEncoded(String(res.data));
    return {
      ok: body.RtnCode === '1',
      raw: body,
    };
  }

  /** Issue a B2C e-invoice with one of four carriers. */
  async issueInvoice(
    input: EcpayInvoiceIssueParams & { totalAmount: number; salesAmount: number; taxAmount: number; relateNumber: string },
  ): Promise<EcpayInvoiceIssueResult> {
    const c = this.config();
    const taxType = '1';
    const carrierMap = mapCarrier(input.carrierType, input.carrierId);

    const body = {
      MerchantID: c.merchantId,
      RelateNumber: input.relateNumber,
      CustomerIdentifier: input.buyerIdentifier ?? '',
      CustomerName: input.buyerName ?? '',
      CustomerEmail: '',
      Print: input.carrierType === 'PAPER' ? '1' : '0',
      Donation: input.carrierType === 'DONATE' ? '1' : '0',
      LoveCode: input.carrierType === 'DONATE' ? (input.donateNpoBan ?? '') : '',
      CarrierType: carrierMap.code,
      CarrierNum: carrierMap.num,
      TaxType: taxType,
      SalesAmount: input.salesAmount,
      InvoiceRemark: '',
      Items: input.items.map((it, i) => ({
        ItemSeq: i + 1,
        ItemName: it.description,
        ItemCount: it.quantity,
        ItemWord: '式',
        ItemPrice: it.unitPrice,
        ItemTaxType: taxType,
        ItemAmount: it.quantity * it.unitPrice,
      })),
      InvType: '07',
      vat: '1',
    };

    const encrypted = encryptInvoicePayload(body, { hashKey: c.hashKey, hashIv: c.hashIv });
    const envelope = {
      MerchantID: c.merchantId,
      RqHeader: { Timestamp: Math.floor(Date.now() / 1000) },
      Data: encrypted,
    };

    this.logger.log(`Issue invoice relateNumber=${input.relateNumber}`);
    const res = await axios.post(
      `${stripTrailingSlash(c.invoiceUrl)}/Issue`,
      envelope,
      { headers: { 'Content-Type': 'application/json' }, timeout: 15_000 },
    );

    const data = res.data?.Data;
    if (!data) {
      throw new Error(`ECPay invoice API returned no Data: ${JSON.stringify(res.data)}`);
    }
    const decrypted = decryptInvoicePayload(data, { hashKey: c.hashKey, hashIv: c.hashIv }) as Record<
      string,
      unknown
    >;
    if ((decrypted.RtnCode as number | undefined) !== 1) {
      throw new Error(`Invoice issue failed: ${JSON.stringify(decrypted)}`);
    }
    return {
      invoiceNumber: String(decrypted.InvoiceNo ?? ''),
      randomCode: String(decrypted.RandomNumber ?? ''),
      issuedAt: new Date(),
      raw: decrypted,
    };
  }

  private config(): EcpayConfig {
    return {
      merchantId: this.cfg.getOrThrow<string>('ECPAY_MERCHANT_ID'),
      hashKey: this.cfg.getOrThrow<string>('ECPAY_HASH_KEY'),
      hashIv: this.cfg.getOrThrow<string>('ECPAY_HASH_IV'),
      paymentUrl: this.cfg.getOrThrow<string>('ECPAY_PAYMENT_URL'),
      invoiceUrl: this.cfg.getOrThrow<string>('ECPAY_INVOICE_URL'),
      returnUrl: this.cfg.getOrThrow<string>('ECPAY_RETURN_URL'),
      clientBackUrl: this.cfg.getOrThrow<string>('ECPAY_CLIENT_BACK_URL'),
    };
  }
}

function mapCarrier(type: InvoiceCarrierType, id?: string): { code: string; num: string } {
  switch (type) {
    case 'MEMBER':
      return { code: '1', num: id ?? '' };
    case 'CITIZEN':
      return { code: '2', num: id ?? '' };
    case 'MOBILE':
      return { code: '3', num: id ?? '' };
    case 'DONATE':
    case 'PAPER':
    default:
      return { code: '', num: '' };
  }
}

function parseFormUrlEncoded(raw: string): Record<string, string> {
  const obj: Record<string, string> = {};
  for (const part of raw.split('&')) {
    const [k, v = ''] = part.split('=');
    if (k) obj[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return obj;
}

function stripTrailingSlash(s: string): string {
  return s.endsWith('/') ? s.slice(0, -1) : s;
}
