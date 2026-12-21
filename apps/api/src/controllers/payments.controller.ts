import express from 'express';
import { Router } from 'express';
import { AuthedRequest, requireAuth } from '../middleware/auth';
import { User, loadOrders, loadUsers, publicUser, saveOrders } from '../models/store';
import { grantLifetime } from '../services/paymentService';
import { LIFETIME_AMOUNT_PAISE, LIFETIME_CURRENCY, createRazorpayOrder, verifyRazorpayCheckoutSignature, verifyRazorpayWebhookSignature } from '../services/razorpay';
import { fail, isPlainObject } from '../utils/http';

const rawPaymentsRouter = Router();
const paymentsRouter = Router();

rawPaymentsRouter.post(
  '/api/payments/razorpay/webhook',
  express.raw({ type: '*/*', limit: '256kb' }),
  async (req, res, next) => {
    try {
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
      if (!webhookSecret) {
        return fail(res, 503, 'PAYMENTS_NOT_CONFIGURED', 'Razorpay webhook is not configured.');
      }
      const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const signature = req.header('x-razorpay-signature');
      if (!verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
        return fail(res, 400, 'INVALID_SIGNATURE', 'Invalid webhook signature.');
      }
      let event: any;
      try {
        event = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return fail(res, 400, 'INVALID_PAYLOAD', 'Webhook body is not valid JSON.');
      }

      if (event.event !== 'payment.captured' && event.event !== 'order.paid') {
        return res.json({ ok: true, ignored: true });
      }
      const payment = event.payload?.payment?.entity;
      const order = event.payload?.order?.entity;
      const userId: unknown = payment?.notes?.userId ?? order?.notes?.userId;
      const orderId: string | undefined = payment?.order_id ?? order?.id;
      const paymentId: string | undefined = payment?.id;
      if (typeof userId !== 'string' || !userId) {
        return res.json({ ok: true, ignored: true, reason: 'missing notes.userId' });
      }
      const users = await loadUsers();
      const user = users.find((u) => u.id === userId);
      if (!user) return res.json({ ok: true, ignored: true, reason: 'unknown user' });

      const result = await grantLifetime(user, orderId, paymentId);
      if (result === 'payment_claimed_by_other') {
        // Still 200 so Razorpay stops retrying; the payment belongs to
        // another account and must not unlock this one.
        return res.json({ ok: true, ignored: true, reason: 'payment already claimed' });
      }
      return res.json({ ok: true, entitlement: user.entitlement });
    } catch (err) {
      return next(err);
    }
  },
);


// Slack slash command: signature is over the exact raw form body, so this
// route is registered before the body parsers (like Razorpay).

paymentsRouter.post('/api/payments/razorpay/order', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      return fail(res, 503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not configured.');
    }
    if (user.entitlement.lifetime) {
      return res.status(409).json({
        error: 'This account already has lifetime access.',
        code: 'ALREADY_LIFETIME',
        entitlement: user.entitlement,
      });
    }
    let order;
    try {
      order = await createRazorpayOrder(keyId, keySecret, user);
    } catch (err) {
      console.error(err);
      return fail(res, 502, 'PAYMENT_PROVIDER_ERROR', 'Could not create the payment order.');
    }
    const orders = await loadOrders();
    orders.push({
      id: order.id,
      userId: user.id,
      amount: LIFETIME_AMOUNT_PAISE,
      currency: LIFETIME_CURRENCY,
      status: 'created',
      paymentId: null,
      createdAt: new Date().toISOString(),
      paidAt: null,
    });
    await saveOrders();
    return res.status(201).json({
      order: { id: order.id, amount: order.amount, currency: order.currency, status: order.status },
      keyId, // public key id, needed by Razorpay Checkout on the client
      amount: LIFETIME_AMOUNT_PAISE,
      currency: LIFETIME_CURRENCY,
    });
  } catch (err) {
    return next(err);
  }
});

paymentsRouter.post('/api/payments/razorpay/verify', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      return fail(res, 503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not configured.');
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const orderId = typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id : '';
    const paymentId =
      typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id : '';
    if (!orderId || !paymentId || typeof body.razorpay_signature !== 'string') {
      return fail(
        res,
        400,
        'INVALID_REQUEST',
        'razorpay_order_id, razorpay_payment_id and razorpay_signature are required.',
      );
    }
    if (
      !verifyRazorpayCheckoutSignature(orderId, paymentId, body.razorpay_signature, keySecret)
    ) {
      return fail(res, 400, 'INVALID_SIGNATURE', 'Payment signature verification failed.');
    }
    // A known order must belong to this account; an unknown order is accepted
    // on signature validity alone (e.g. order created before a data reset),
    // but the payment claim check still blocks replays.
    const orders = await loadOrders();
    const known = orders.find((o) => o.id === orderId);
    if (known && known.userId !== user.id) {
      return fail(res, 403, 'ORDER_NOT_YOURS', 'This order belongs to another account.');
    }
    const result = await grantLifetime(user, orderId, paymentId);
    if (result === 'payment_claimed_by_other') {
      return fail(res, 409, 'PAYMENT_ALREADY_CLAIMED', 'This payment already unlocked another account.');
    }
    return res.json({ ok: true, entitlement: user.entitlement, user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});


export { rawPaymentsRouter, paymentsRouter };
