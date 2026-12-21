import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Razorpay helpers: order creation (REST, basic auth) and signature
 * verification. Amount is fixed server-side: ₹99 lifetime = 9900 paise.
 */

// Mirrors packages/shared/src/constants.ts.
export const LIFETIME_AMOUNT_PAISE = 9900;
export const LIFETIME_CURRENCY = 'INR';

function hmacHex(secret: string, data: string | Buffer): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

function safeEqualHex(expectedHex: string, actual: unknown): boolean {
  if (typeof actual !== 'string' || !actual) return false;
  const expected = Buffer.from(expectedHex);
  const given = Buffer.from(actual.trim().toLowerCase());
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Verify a Razorpay Checkout success signature: HMAC-
 * SHA256(`${razorpay_order_id}|${razorpay_payment_id}`, key_secret).
 */
export function verifyRazorpayCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: unknown,
  keySecret: string,
): boolean {
  if (!orderId || !paymentId || !keySecret) return false;
  return safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
}

/**
 * Verify a Razorpay webhook signature: HMAC-SHA256(raw request body, webhook
 * secret), sent as the `x-razorpay-signature` header.
 */
export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: unknown,
  webhookSecret: string,
): boolean {
  if (!webhookSecret) return false;
  return safeEqualHex(hmacHex(webhookSecret, rawBody), signature);
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  [key: string]: unknown;
}

/** Create a ₹99 order. notes.userId lets the webhook credit the account. */
export async function createRazorpayOrder(
  keyId: string,
  keySecret: string,
  user: { id: string; email: string | null },
): Promise<RazorpayOrder> {
  const receipt = `yoloday_${user.id.replace(/-/g, '').slice(0, 16)}_${Date.now()
    .toString(36)}`.slice(0, 40);
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: LIFETIME_AMOUNT_PAISE,
      currency: LIFETIME_CURRENCY,
      receipt,
      notes: { userId: user.id, email: user.email ?? '' },
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Razorpay order creation failed (${res.status}): ${JSON.stringify(data).slice(0, 300)}`,
    );
  }
  return data as RazorpayOrder;
}
