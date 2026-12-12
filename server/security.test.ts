import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  hashPassword,
  resolveNextOrderStatus,
  signToken,
  verifyPassword,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
  verifySignedToken,
} from './security';

test('scrypt password hashing verifies correct password and rejects wrong password', () => {
  const hash = hashPassword('bakers-secret-2026');
  assert.equal(verifyPassword('bakers-secret-2026', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);
  assert.equal(verifyPassword('bakers-secret-2026', 'malformed'), false);
});

test('HMAC token signing detects tampering', () => {
  const token = signToken('abc123session');
  assert.equal(verifySignedToken(token), 'abc123session');
  const tampered = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
  assert.equal(verifySignedToken(tampered), null);
});

test('Razorpay raw webhook signature verification checks exact raw buffer', () => {
  const secret = 'rzp_webhook_secret_test';
  const rawPayload = Buffer.from('{"event":"payment.captured","payload":{"payment":{"entity":{"order_id":"order_1"}}}}', 'utf8');
  const sig = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');

  assert.equal(verifyRazorpayWebhookSignature(rawPayload, sig, secret), true);

  // Whitespace-modified re-serialized JSON must fail raw signature verification
  const reserialized = Buffer.from('{\n  "event": "payment.captured"\n}', 'utf8');
  assert.equal(verifyRazorpayWebhookSignature(reserialized, sig, secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawPayload, 'bad_sig', secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawPayload, sig, ''), false);
});

test('Razorpay checkout signature verification validates order_id|payment_id', () => {
  const secret = 'rzp_key_secret_test';
  const sig = crypto.createHmac('sha256', secret).update('order_99|pay_55').digest('hex');
  assert.equal(verifyRazorpayCheckoutSignature('order_99', 'pay_55', sig, secret), true);
  assert.equal(verifyRazorpayCheckoutSignature('order_99', 'pay_56', sig, secret), false);
});

test('resolveNextOrderStatus handles out-of-order events monotonically', () => {
  assert.equal(resolveNextOrderStatus('created', 'payment.authorized'), 'authorized');
  assert.equal(resolveNextOrderStatus('authorized', 'payment.captured'), 'captured');
  // Delayed authorized or failed event arriving after captured must NOT downgrade captured
  assert.equal(resolveNextOrderStatus('captured', 'payment.authorized'), 'captured');
  assert.equal(resolveNextOrderStatus('captured', 'payment.failed'), 'captured');
  assert.equal(resolveNextOrderStatus('failed', 'order.paid'), 'captured');
});
