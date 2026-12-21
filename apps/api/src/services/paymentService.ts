import { User, loadOrders, saveOrders, saveUsers } from '../models/store';
import { LIFETIME_AMOUNT_PAISE, LIFETIME_CURRENCY } from './razorpay';

/**
 * Mark an account lifetime-paid and record the payment claim so the same
 * payment can never unlock a second account (replay protection).
 */
export async function grantLifetime(
  user: User,
  orderId: string | undefined,
  paymentId: string | undefined,
): Promise<'granted' | 'payment_claimed_by_other'> {
  const orders = await loadOrders();
  if (paymentId) {
    const claimed = orders.find(
      (o) => o.status === 'paid' && o.paymentId === paymentId && o.userId !== user.id,
    );
    if (claimed) return 'payment_claimed_by_other';
  }
  const now = new Date().toISOString();
  let order = orderId ? orders.find((o) => o.id === orderId) : undefined;
  if (!order && orderId) {
    order = {
      id: orderId,
      userId: user.id,
      amount: LIFETIME_AMOUNT_PAISE,
      currency: LIFETIME_CURRENCY,
      status: 'created',
      paymentId: null,
      createdAt: now,
      paidAt: null,
    };
    orders.push(order);
  }
  if (order) {
    order.status = 'paid';
    if (paymentId) order.paymentId = paymentId;
    order.paidAt = order.paidAt ?? now;
    await saveOrders();
  }
  if (!user.entitlement.lifetime) {
    user.entitlement = { lifetime: true, purchasedAt: now, source: 'razorpay' };
  }
  user.updatedAt = now;
  await saveUsers();
  return 'granted';
}

