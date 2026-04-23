import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';

/**
 * ECPay CheckMacValue.
 * Algorithm (AIO / Invoice B2C share same shape):
 *   1. Exclude CheckMacValue itself
 *   2. Sort keys case-insensitively ascending
 *   3. Concat key=value with &
 *   4. Prepend HashKey=...& and append &HashIV=...
 *   5. URL-encode (JS encodeURIComponent) → lowercase
 *   6. Replace ECPay's .NET-style escapes: %20 -> +, %21 -> !, %2A -> *,
 *      %28 -> (, %29 -> ), %2D -> -, %5F -> _, %2E -> .
 *   7. SHA256 (EncryptType=1) or MD5 (legacy EncryptType=0), upper-case hex
 */
export function calcCheckMacValue(
  params: Record<string, string | number | undefined>,
  opts: { hashKey: string; hashIv: string; algo?: 'sha256' | 'md5' },
): string {
  const { hashKey, hashIv, algo = 'sha256' } = opts;

  const sorted = Object.keys(params)
    .filter((k) => k !== 'CheckMacValue' && params[k] !== undefined)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    .map((k) => `${k}=${params[k]}`)
    .join('&');

  const raw = `HashKey=${hashKey}&${sorted}&HashIV=${hashIv}`;

  const encoded = encodeURIComponent(raw)
    .toLowerCase()
    .replace(/%20/g, '+')
    .replace(/%2d/g, '-')
    .replace(/%5f/g, '_')
    .replace(/%2e/g, '.')
    .replace(/%21/g, '!')
    .replace(/%2a/g, '*')
    .replace(/%28/g, '(')
    .replace(/%29/g, ')');

  return createHash(algo).update(encoded).digest('hex').toUpperCase();
}

/**
 * Verifies ECPay callback body against received CheckMacValue.
 */
export function verifyCheckMacValue(
  body: Record<string, string>,
  opts: { hashKey: string; hashIv: string; algo?: 'sha256' | 'md5' },
): boolean {
  const received = body.CheckMacValue;
  if (!received) return false;
  const calc = calcCheckMacValue(body, opts);
  return safeEqual(received.toUpperCase(), calc);
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/**
 * ECPay B2C Invoice API v3 payload encryption: AES-128-CBC with HashKey as key,
 * HashIV as IV, PKCS#7 padding, URL-encode the JSON body before encrypt,
 * return base64(ciphertext).
 */
export function encryptInvoicePayload(
  payload: unknown,
  opts: { hashKey: string; hashIv: string },
): string {
  const json = JSON.stringify(payload);
  const encoded = encodeURIComponent(json);
  const cipher = createCipheriv('aes-128-cbc', Buffer.from(opts.hashKey, 'utf8'), Buffer.from(opts.hashIv, 'utf8'));
  cipher.setAutoPadding(true);
  const enc = Buffer.concat([cipher.update(encoded, 'utf8'), cipher.final()]);
  return enc.toString('base64');
}

export function decryptInvoicePayload(
  base64: string,
  opts: { hashKey: string; hashIv: string },
): unknown {
  const decipher = createDecipheriv(
    'aes-128-cbc',
    Buffer.from(opts.hashKey, 'utf8'),
    Buffer.from(opts.hashIv, 'utf8'),
  );
  decipher.setAutoPadding(true);
  const dec = Buffer.concat([
    decipher.update(Buffer.from(base64, 'base64')),
    decipher.final(),
  ]);
  const decoded = decodeURIComponent(dec.toString('utf8'));
  return JSON.parse(decoded);
}
