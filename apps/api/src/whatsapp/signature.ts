import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Valida el encabezado `X-Hub-Signature-256` de Meta: "sha256=" + HMAC-SHA256 del body crudo
 * firmado con el App Secret.
 */
export function isValidSignature(rawBody: Buffer, header: string | undefined, appSecret: string) {
  if (!header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const received = Buffer.from(header.slice('sha256='.length), 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function sign(rawBody: Buffer | string, appSecret: string) {
  return 'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
}
