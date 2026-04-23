import { InvoiceCarrierType } from '@prisma/client';

export interface EcpayCheckoutItem {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface EcpayCheckoutParams {
  merchantTradeNo: string;
  amount: number;
  items: EcpayCheckoutItem[];
  description?: string;
  choosePayment?: 'Credit' | 'ATM' | 'ALL';
  needExtraPaidInfo?: boolean;
}

export interface EcpayWebhookBody {
  MerchantID: string;
  MerchantTradeNo: string;
  RtnCode: string;
  RtnMsg: string;
  TradeNo?: string;
  TradeAmt?: string;
  PaymentDate?: string;
  PaymentType?: string;
  CheckMacValue: string;
  [key: string]: string | undefined;
}

export interface EcpayChargeRecurringResult {
  tradeNo: string;
  amount: number;
  paidAt: Date;
  raw: Record<string, unknown>;
}

export interface EcpayInvoiceIssueParams {
  paymentId: string;
  carrierType: InvoiceCarrierType;
  carrierId?: string;
  buyerIdentifier?: string;
  buyerName?: string;
  donateNpoBan?: string;
  items: Array<{ description: string; quantity: number; unitPrice: number }>;
}

export interface EcpayInvoiceIssueResult {
  invoiceNumber: string;
  randomCode: string;
  issuedAt: Date;
  raw: Record<string, unknown>;
}

export interface EcpayRefundResult {
  ok: boolean;
  raw: Record<string, unknown>;
}
