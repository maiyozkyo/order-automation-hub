import { createHmac, timingSafeEqual } from 'node:crypto';

/** Shopify signs the raw request body with HMAC-SHA256 and sends it base64-encoded. */
export function signBody(rawBody: Buffer | string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

/** Constant-time check of the X-Shopify-Hmac-Sha256 header against the raw body. */
export function verifyShopifyHmac(
  rawBody: Buffer | string,
  headerValue: string | undefined | null,
  secret: string,
): boolean {
  if (!headerValue || !secret) return false;
  const expected = Buffer.from(signBody(rawBody, secret), 'base64');
  let received: Buffer;
  try {
    received = Buffer.from(headerValue, 'base64');
  } catch {
    return false;
  }
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}
