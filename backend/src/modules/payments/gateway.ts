import type { Env } from '../../config/env.js';
import { hmacSha256, safeEqual } from '../../common/utils/crypto.js';

export type GatewayOrder = { id: string; amount: number; currency: string; receipt?: string };
export type GatewayPayment = { id: string; order_id: string; amount: number; currency: string; status: string };
export type GatewayRefund = { id: string; amount: number; status: string };

/** Everything the payment service needs from Razorpay. Tests inject a fake. */
export interface PaymentGateway {
  readonly keyId: string;
  createOrder(input: { amount: number; currency: string; receipt: string; notes: Record<string, string> }): Promise<GatewayOrder>;
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
  refund(paymentId: string, amount: number, notes: Record<string, string>): Promise<GatewayRefund>;
  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
}

/** Razorpay REST client (https://razorpay.com/docs/api/). Uses fetch; no SDK needed. */
export class RazorpayGateway implements PaymentGateway {
  private readonly base = 'https://api.razorpay.com/v1';
  readonly keyId: string;

  constructor(private readonly env: Env) {
    this.keyId = env.RAZORPAY_KEY_ID;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const auth = Buffer.from(`${this.env.RAZORPAY_KEY_ID}:${this.env.RAZORPAY_KEY_SECRET}`).toString('base64');
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: { description?: string } };
    if (!res.ok) throw new Error(`Razorpay ${method} ${path} failed (${res.status}): ${json.error?.description ?? 'unknown error'}`);
    return json;
  }

  createOrder(input: { amount: number; currency: string; receipt: string; notes: Record<string, string> }) {
    return this.call<GatewayOrder>('POST', '/orders', input);
  }

  fetchPayment(paymentId: string) {
    return this.call<GatewayPayment>('GET', `/payments/${encodeURIComponent(paymentId)}`);
  }

  refund(paymentId: string, amount: number, notes: Record<string, string>) {
    return this.call<GatewayRefund>('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, { amount, notes });
  }

  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string) {
    return safeEqual(hmacSha256(this.env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`), signature);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string) {
    return safeEqual(hmacSha256(this.env.RAZORPAY_WEBHOOK_SECRET, rawBody), signature);
  }
}
