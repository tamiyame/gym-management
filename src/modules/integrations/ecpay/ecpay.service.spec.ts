import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { EcpayService } from './ecpay.service';

const ENV: Record<string, string> = {
  ECPAY_MERCHANT_ID: '2000132',
  ECPAY_HASH_KEY: '5294y06JbISpM5x9',
  ECPAY_HASH_IV: 'v77hoKGq4kWxNNIS',
  ECPAY_PAYMENT_URL: 'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5',
  ECPAY_INVOICE_URL: 'https://einvoice-stage.ecpay.com.tw/B2CInvoice',
  ECPAY_RETURN_URL: 'https://example.com/api/v1/payments/webhooks/ecpay',
  ECPAY_CLIENT_BACK_URL: 'https://example.com/payment-done',
};

describe('EcpayService', () => {
  let service: EcpayService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EcpayService,
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) => ENV[k],
            getOrThrow: (k: string) => {
              const v = ENV[k];
              if (!v) throw new Error(`Missing ${k}`);
              return v;
            },
          },
        },
      ],
    }).compile();
    service = module.get(EcpayService);
  });

  describe('buildCheckoutParams', () => {
    it('returns ECPay action URL + required params + valid CheckMacValue', () => {
      const res = service.buildCheckoutParams({
        merchantTradeNo: 'GYMTESTORDER01',
        amount: 2000,
        items: [{ description: '月卡', quantity: 1, unitPrice: 2000 }],
      });

      expect(res.action).toBe(ENV.ECPAY_PAYMENT_URL);
      expect(res.params.MerchantID).toBe('2000132');
      expect(res.params.TotalAmount).toBe('2000');
      expect(res.params.ChoosePayment).toBe('Credit');
      expect(res.params.EncryptType).toBe('1');
      expect(res.params.CheckMacValue).toMatch(/^[0-9A-F]{64}$/);
    });

    it('verifyWebhook accepts a body signed by buildCheckoutParams', () => {
      const { params } = service.buildCheckoutParams({
        merchantTradeNo: 'GYMVERIFY01',
        amount: 100,
        items: [{ description: 't', quantity: 1, unitPrice: 100 }],
      });
      // Re-check the same set (simulating an honest echo)
      expect(service.verifyWebhook(params as any)).toBe(true);
    });

    it('verifyWebhook rejects tampered params', () => {
      const { params } = service.buildCheckoutParams({
        merchantTradeNo: 'GYMTAMPER01',
        amount: 100,
        items: [{ description: 't', quantity: 1, unitPrice: 100 }],
      });
      const tampered = { ...params, TotalAmount: '1' };
      expect(service.verifyWebhook(tampered as any)).toBe(false);
    });
  });
});
