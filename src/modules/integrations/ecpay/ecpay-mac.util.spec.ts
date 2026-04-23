import {
  calcCheckMacValue,
  decryptInvoicePayload,
  encryptInvoicePayload,
  verifyCheckMacValue,
} from './ecpay-mac.util';

const OPTS = {
  hashKey: '5294y06JbISpM5x9',
  hashIv: 'v77hoKGq4kWxNNIS',
  algo: 'sha256' as const,
};

describe('ECPay CheckMacValue', () => {
  it('is deterministic for the same input', () => {
    const params = {
      MerchantID: '2000132',
      MerchantTradeNo: 'TESTABC123',
      TotalAmount: '500',
      TradeDesc: encodeURIComponent('Gym'),
      ItemName: 'Month x1',
      ReturnURL: 'https://example.com/webhook',
      EncryptType: '1',
    };
    const a = calcCheckMacValue(params, OPTS);
    const b = calcCheckMacValue(params, OPTS);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9A-F]{64}$/);
  });

  it('is insensitive to key ordering', () => {
    const p1 = { B: '2', A: '1', C: '3' };
    const p2 = { C: '3', A: '1', B: '2' };
    expect(calcCheckMacValue(p1, OPTS)).toBe(calcCheckMacValue(p2, OPTS));
  });

  it('sorts keys case-insensitively', () => {
    const p1 = { AbC: 'x', aBc: 'y' };
    // Both keys are equal ignoring case so result should be stable
    expect(() => calcCheckMacValue(p1, OPTS)).not.toThrow();
  });

  it('changes when any value changes', () => {
    const base = { MerchantID: '2000132', Amount: '100' };
    const before = calcCheckMacValue(base, OPTS);
    const after = calcCheckMacValue({ ...base, Amount: '101' }, OPTS);
    expect(before).not.toBe(after);
  });

  it('excludes CheckMacValue itself when recomputing', () => {
    const params = { MerchantID: '2000132', Amount: '100' };
    const mac = calcCheckMacValue(params, OPTS);
    const recalc = calcCheckMacValue({ ...params, CheckMacValue: mac }, OPTS);
    expect(recalc).toBe(mac);
  });

  it('verifyCheckMacValue: accepts matching MAC', () => {
    const params = { MerchantID: '2000132', Amount: '100' };
    const mac = calcCheckMacValue(params, OPTS);
    expect(verifyCheckMacValue({ ...params, CheckMacValue: mac }, OPTS)).toBe(true);
  });

  it('verifyCheckMacValue: rejects tampered MAC', () => {
    const params = { MerchantID: '2000132', Amount: '100' };
    const mac = calcCheckMacValue(params, OPTS);
    expect(
      verifyCheckMacValue(
        { ...params, Amount: '999', CheckMacValue: mac },
        OPTS,
      ),
    ).toBe(false);
  });

  it('verifyCheckMacValue: rejects when CheckMacValue missing', () => {
    expect(verifyCheckMacValue({ MerchantID: '2000132' }, OPTS)).toBe(false);
  });

  it('uses MD5 (legacy EncryptType=0) when requested', () => {
    const mac = calcCheckMacValue({ X: '1' }, { ...OPTS, algo: 'md5' });
    expect(mac).toMatch(/^[0-9A-F]{32}$/);
  });
});

describe('ECPay invoice AES encryption', () => {
  it('round-trips a simple payload', () => {
    const payload = { RelateNumber: 'GYM123', SalesAmount: 2000, Foo: '你好' };
    const encrypted = encryptInvoicePayload(payload, OPTS);
    expect(typeof encrypted).toBe('string');
    const decrypted = decryptInvoicePayload(encrypted, OPTS);
    expect(decrypted).toEqual(payload);
  });
});
