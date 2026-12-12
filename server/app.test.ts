import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApp, type FirebaseDecodedToken, type RazorpayOrderCreateParams } from './app';
import { createDatabase } from './db';

import { buildLowStockEmailContent, type EmailDispatchParams, type EmailDispatchResult } from './emailNotifier';

async function startTestServer(
  webhookSecret = 'test_rzp_webhook_secret',
  emailSpy?: (params: EmailDispatchParams) => Promise<EmailDispatchResult>,
  extraOptions?: {
    razorpayKeyId?: string;
    razorpayKeySecret?: string;
    razorpayOrderCreatorOverride?: (
      params: RazorpayOrderCreateParams
    ) => Promise<{ id: string; amount: number; currency: string }>;
    firebaseTokenVerifierOverride?: (token: string) => Promise<FirebaseDecodedToken>;
  }
) {
  const db = createDatabase(':memory:');
  const app = createApp(db, {
    razorpayWebhookSecret: webhookSecret,
    razorpayKeyId: extraOptions?.razorpayKeyId,
    razorpayKeySecret: extraOptions?.razorpayKeySecret,
    razorpayOrderCreatorOverride: extraOptions?.razorpayOrderCreatorOverride,
    firebaseTokenVerifierOverride: extraOptions?.firebaseTokenVerifierOverride,
    emailNotifierOverride: emailSpy,
    aiParserOverride: async ({ ingredients }) => ({
      recipeId: null,
      recipeName: 'Tres Leches',
      productName: 'Cardamom Tres Leches',
      unitsProduced: 48,
      unitsDamaged: 3,
      unitLabel: 'tubs',
      sellingPricePerUnitInr: 220,
      notes: '4 kg flour, 48 tubs made, 3 cracked',
      ingredients: ingredients[0]
        ? [
            {
              ingredientId: ingredients[0].id,
              matchedName: ingredients[0].name,
              rawText: '4 kg flour',
              quantity: 4,
              unit: ingredients[0].unit,
              wastePct: 2,
              confidence: 'high',
            },
          ]
        : [],
      unmatchedNotes: [],
    }),
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { db, server, baseUrl };
}

test('Rejects unauthorized access and enforces strict per-user ownership isolation', async () => {
  const { db, server, baseUrl } = await startTestServer();
  try {
    // 1. Unauthenticated access rejected
    const unauth = await fetch(`${baseUrl}/api/ingredients`);
    assert.equal(unauth.status, 401);

    const unauthBatch = await fetch(`${baseUrl}/api/batches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthBatch.status, 401);

    // 2. Register User A and User B
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'a@kitchen.in',
        password: 'password123',
        name: 'Baker A',
        kitchenName: 'Kitchen A',
      }),
    });
    assert.equal(regA.status, 201);
    const { token: tokenA } = (await regA.json()) as { token: string };

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'b@kitchen.in',
        password: 'password123',
        name: 'Baker B',
        kitchenName: 'Kitchen B',
      }),
    });
    assert.equal(regB.status, 201);
    const { token: tokenB } = (await regB.json()) as { token: string };

    const listARes = await fetch(`${baseUrl}/api/ingredients`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const listA = (await listARes.json()) as { ingredients: Array<{ id: number }> };
    const userAIngredientId = listA.ingredients[0].id;

    // 3. User B tries to mutate or delete User A's ingredient -> must fail with 404
    const crossEdit = await fetch(`${baseUrl}/api/ingredients/${userAIngredientId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Hijacked',
        unit: 'kg',
        unitCostInr: 1,
        stockQty: 1,
        lowStockThreshold: 0,
        supplier: 'X',
      }),
    });
    assert.equal(crossEdit.status, 404);

    // 4. User B tries to log a batch consuming User A's ingredient -> must fail with 404
    const crossBatch = await fetch(`${baseUrl}/api/batches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        productName: 'Cross Tenant Test',
        unitsProduced: 10,
        unitsDamaged: 0,
        unitLabel: 'pcs',
        sellingPricePerUnitInr: 100,
        ingredients: [{ ingredientId: userAIngredientId, quantity: 1, wastePct: 0 }],
      }),
    });
    assert.equal(crossBatch.status, 404);
  } finally {
    server.close();
    db.close();
  }
});

test('Atomic stock deduction commits cleanly and rolls back completely when one ingredient is short', async () => {
  const { db, server, baseUrl } = await startTestServer();
  try {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'atomic@kitchen.in',
        password: 'password123',
        name: 'Atomic Baker',
        kitchenName: 'Atomic Bakehouse',
      }),
    });
    const { token } = (await reg.json()) as { token: string };

    const ingRes = await fetch(`${baseUrl}/api/ingredients`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { ingredients } = (await ingRes.json()) as {
      ingredients: Array<{ id: number; name: string; stockQty: number }>;
    };

    const ing1 = ingredients[0]; // plenty of stock
    const ing2 = ingredients[1];
    const ing1Before = ing1.stockQty;
    const ing2Before = ing2.stockQty;

    // Attempt a batch where ing1 is within stock (1) but ing2 exceeds stock (ing2Before + 50)
    const failBatch = await fetch(`${baseUrl}/api/batches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        productName: 'Should Rollback',
        unitsProduced: 20,
        unitsDamaged: 0,
        unitLabel: 'tubs',
        sellingPricePerUnitInr: 200,
        ingredients: [
          { ingredientId: ing1.id, quantity: 1, wastePct: 0 },
          { ingredientId: ing2.id, quantity: ing2Before + 50, wastePct: 0 },
        ],
      }),
    });
    assert.equal(failBatch.status, 409);

    // Verify ing1 stock was NOT partially deducted
    const afterFailRes = await fetch(`${baseUrl}/api/ingredients`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const afterFail = (await afterFailRes.json()) as {
      ingredients: Array<{ id: number; stockQty: number }>;
    };
    const ing1AfterFail = afterFail.ingredients.find((i) => i.id === ing1.id)!;
    assert.equal(ing1AfterFail.stockQty, ing1Before);

    // Now commit valid batch and verify exact deduction with waste %
    const okBatch = await fetch(`${baseUrl}/api/batches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        productName: 'Valid Morning Bake',
        unitsProduced: 24,
        unitsDamaged: 2,
        unitLabel: 'tubs',
        sellingPricePerUnitInr: 220,
        ingredients: [{ ingredientId: ing1.id, quantity: 2, wastePct: 10 }], // 2.2 deducted
      }),
    });
    assert.equal(okBatch.status, 201);

    const afterOkRes = await fetch(`${baseUrl}/api/ingredients`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const afterOk = (await afterOkRes.json()) as {
      ingredients: Array<{ id: number; stockQty: number }>;
    };
    const ing1AfterOk = afterOk.ingredients.find((i) => i.id === ing1.id)!;
    assert.equal(Math.round((ing1Before - ing1AfterOk.stockQty) * 1000) / 1000, 2.2);
  } finally {
    server.close();
    db.close();
  }
});

test('Webhook verifies raw HMAC-SHA256 signature, enforces idempotency, handles out-of-order events, and unlocks paid plan', async () => {
  const secret = 'rzp_wh_live_secret_987';
  const { db, server, baseUrl } = await startTestServer(secret);
  try {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'billing@kitchen.in',
        password: 'password123',
        name: 'Billing User',
        kitchenName: 'Billing Kitchen',
      }),
    });
    const { token, user: initialUser } = (await reg.json()) as {
      token: string;
      user: { planTier: string };
    };
    assert.equal(initialUser.planTier, 'starter');

    // Create billing order for 'artisan'
    const orderRes = await fetch(`${baseUrl}/api/billing/create-order`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ planTier: 'artisan' }),
    });
    assert.equal(orderRes.status, 201);
    const { order } = (await orderRes.json()) as { order: { id: string } };

    // 1. Tampered signature must fail with 401 and leave user on starter
    const captureBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_1',
            order_id: order.id,
          },
        },
      },
    });
    const badWh = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': '0'.repeat(64),
        'X-Razorpay-Event-Id': 'evt_cap_1',
      },
      body: captureBody,
    });
    assert.equal(badWh.status, 401);

    // 2. Valid raw signature unlocks plan
    const validSig = crypto.createHmac('sha256', secret).update(captureBody).digest('hex');
    const okWh = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': validSig,
        'X-Razorpay-Event-Id': 'evt_cap_1',
      },
      body: captureBody,
    });
    assert.equal(okWh.status, 200);
    const okJson = (await okWh.json()) as { status: string; nextOrderStatus: string };
    assert.equal(okJson.status, 'processed');
    assert.equal(okJson.nextOrderStatus, 'captured');

    // Verify plan unlocked
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { user: upgradedUser } = (await meRes.json()) as { user: { planTier: string } };
    assert.equal(upgradedUser.planTier, 'artisan');

    // 3. Duplicate event ID is ignored idempotently
    const dupWh = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': validSig,
        'X-Razorpay-Event-Id': 'evt_cap_1',
      },
      body: captureBody,
    });
    assert.equal(dupWh.status, 200);
    const dupJson = (await dupWh.json()) as { status: string };
    assert.equal(dupJson.status, 'duplicate_ignored');

    // 4. Out-of-order delayed payment.authorized event does not downgrade order status
    const lateAuthBody = JSON.stringify({
      event: 'payment.authorized',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_1',
            order_id: order.id,
          },
        },
      },
    });
    const lateSig = crypto.createHmac('sha256', secret).update(lateAuthBody).digest('hex');
    const lateWh = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': lateSig,
        'X-Razorpay-Event-Id': 'evt_auth_late',
      },
      body: lateAuthBody,
    });
    assert.equal(lateWh.status, 200);
    const lateJson = (await lateWh.json()) as { nextOrderStatus: string };
    assert.equal(lateJson.nextOrderStatus, 'captured');
  } finally {
    server.close();
    db.close();
  }
});

test('AI Quick-Entry parser returns structured preview without deducting stock prior to confirmation', async () => {
  const { db, server, baseUrl } = await startTestServer();
  try {
    const demoRes = await fetch(`${baseUrl}/api/auth/demo`, { method: 'POST' });
    const { token } = (await demoRes.json()) as { token: string };

    const beforeRes = await fetch(`${baseUrl}/api/batches`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const beforeBatches = (await beforeRes.json()) as { batches: unknown[] };

    const parseRes = await fetch(`${baseUrl}/api/ai/parse-note`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ note: '4 kg flour, 48 tubs made, 3 cracked' }),
    });
    assert.equal(parseRes.status, 200);
    const { parsed } = (await parseRes.json()) as { parsed: { unitsProduced: number; unitsDamaged: number } };
    assert.equal(parsed.unitsProduced, 48);
    assert.equal(parsed.unitsDamaged, 3);

    // Ensure no batch was auto-committed before explicit confirmation
    const afterRes = await fetch(`${baseUrl}/api/batches`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const afterBatches = (await afterRes.json()) as { batches: unknown[] };
    assert.equal(afterBatches.batches.length, beforeBatches.batches.length);
  } finally {
    server.close();
    db.close();
  }
});

test('Minimum stock breach creates dashboard alert, triggers email notification, honors pause setting, and enforces ownership', async () => {
  const sentEmails: EmailDispatchParams[] = [];
  const { db, server, baseUrl } = await startTestServer('test_wh', async (params) => {
    sentEmails.push(params);
    const content = buildLowStockEmailContent(params);
    return {
      status: 'sent',
      subject: content.subject,
      body: content.body,
      recipient: params.to,
    };
  });

  try {
    // Register User A and User B
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'alerts-a@kitchen.in',
        password: 'password123',
        name: 'Asha',
        kitchenName: 'Asha Bakehouse',
      }),
    });
    const { token: tokenA } = (await regA.json()) as { token: string };

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'alerts-b@kitchen.in',
        password: 'password123',
        name: 'Bala',
        kitchenName: 'Bala Cafe',
      }),
    });
    const { token: tokenB } = (await regB.json()) as { token: string };

    // Update alert recipient email for User A
    const settingsRes = await fetch(`${baseUrl}/api/alerts/settings`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        alertEmail: 'procurement@ashabakehouse.in',
        emailAlertsEnabled: true,
      }),
    });
    assert.equal(settingsRes.status, 200);
    const settingsJson = (await settingsRes.json()) as {
      user: { alertEmail: string; emailAlertsEnabled: boolean };
    };
    assert.equal(settingsJson.user.alertEmail, 'procurement@ashabakehouse.in');
    assert.equal(settingsJson.user.emailAlertsEnabled, true);

    // Create ingredient with stockQty 5 and minimum stock threshold 2.5
    const ingRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Single-Origin Vanilla Pod',
        unit: 'kg',
        unitCostInr: 450,
        stockQty: 5,
        lowStockThreshold: 2.5,
        supplier: 'Coorg Spice Co.',
      }),
    });
    assert.equal(ingRes.status, 201);
    const { ingredient } = (await ingRes.json()) as { ingredient: { id: number } };

    // Log batch consuming 3 kg (remaining 2 kg <= 2.5 minimum)
    const batchRes = await fetch(`${baseUrl}/api/batches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        productName: 'Vanilla Custard Tart',
        unitsProduced: 24,
        unitsDamaged: 0,
        unitLabel: 'tarts',
        sellingPricePerUnitInr: 190,
        ingredients: [{ ingredientId: ingredient.id, quantity: 3, wastePct: 0 }],
      }),
    });
    assert.equal(batchRes.status, 201);
    const batchJson = (await batchRes.json()) as {
      lowStockWarnings: string[];
      alerts: Array<{
        id: number;
        ingredientName: string;
        remainingQty: number;
        minThreshold: number;
        emailStatus: string;
        recipientEmail: string;
        acknowledged: boolean;
      }>;
      emailDispatchStatus: string;
    };

    assert.equal(batchJson.lowStockWarnings.length, 1);
    assert.equal(batchJson.emailDispatchStatus, 'sent');
    assert.equal(batchJson.alerts.length, 1);
    assert.equal(batchJson.alerts[0].remainingQty, 2);
    assert.equal(batchJson.alerts[0].minThreshold, 2.5);
    assert.equal(batchJson.alerts[0].recipientEmail, 'procurement@ashabakehouse.in');
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, 'procurement@ashabakehouse.in');
    assert.equal(sentEmails[0].items[0].ingredientName, 'Single-Origin Vanilla Pod');

    // Cross-user acknowledge attempt must fail with 404
    const crossAck = await fetch(`${baseUrl}/api/alerts/${batchJson.alerts[0].id}/acknowledge`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(crossAck.status, 404);

    // Owner acknowledges alert
    const ownerAck = await fetch(`${baseUrl}/api/alerts/${batchJson.alerts[0].id}/acknowledge`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(ownerAck.status, 200);

    // Pause email alerts and verify second breach writes dashboard alert with status 'disabled'
    const pauseRes = await fetch(`${baseUrl}/api/alerts/settings`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        alertEmail: 'procurement@ashabakehouse.in',
        emailAlertsEnabled: false,
      }),
    });
    assert.equal(pauseRes.status, 200);

    const secondBatch = await fetch(`${baseUrl}/api/batches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        productName: 'Vanilla Custard Tart',
        unitsProduced: 8,
        unitsDamaged: 0,
        unitLabel: 'tarts',
        sellingPricePerUnitInr: 190,
        ingredients: [{ ingredientId: ingredient.id, quantity: 0.5, wastePct: 0 }],
      }),
    });
    assert.equal(secondBatch.status, 201);
    const secondJson = (await secondBatch.json()) as {
      emailDispatchStatus: string;
      alerts: Array<{ emailStatus: string }>;
    };
    assert.equal(secondJson.emailDispatchStatus, 'disabled');
    assert.equal(secondJson.alerts[0].emailStatus, 'disabled');
    // Email spy should NOT have been called a second time
    assert.equal(sentEmails.length, 1);
  } finally {
    server.close();
    db.close();
  }
});

test('Live Razorpay checkout verifies HMAC-SHA256 signature, rejects 400 on mismatch/missing fields, and unlocks plan', async () => {
  const keySecret = 'test_rzp_key_secret_abc';
  const { db, server, baseUrl } = await startTestServer('test_wh', undefined, {
    razorpayKeyId: 'rzp_test_unit123',
    razorpayKeySecret: keySecret,
    razorpayOrderCreatorOverride: async (params) => ({
      id: 'order_live_unit_999',
      amount: params.amount,
      currency: params.currency,
    }),
  });

  try {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'rzp-live@kitchen.in',
        password: 'password123',
        name: 'Kiran',
        kitchenName: 'Kiran Patisserie',
      }),
    });
    const { token } = (await reg.json()) as { token: string };

    // 1. Create live Razorpay order
    const createRes = await fetch(`${baseUrl}/api/billing/create-order`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ planTier: 'artisan' }),
    });
    assert.equal(createRes.status, 201);
    const createJson = (await createRes.json()) as {
      order_id: string;
      amount: number;
      currency: string;
      order: { mode: string; razorpayKeyId: string };
    };
    assert.equal(createJson.order_id, 'order_live_unit_999');
    assert.equal(createJson.amount, 79900);
    assert.equal(createJson.currency, 'INR');
    assert.equal(createJson.order.mode, 'live');
    assert.equal(createJson.order.razorpayKeyId, 'rzp_test_unit123');

    // 2. Missing fields return 400
    const missingRes = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ razorpay_order_id: 'order_live_unit_999' }),
    });
    assert.equal(missingRes.status, 400);

    // 3. Signature mismatch returns 400 and does NOT unlock plan
    const badVerify = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        razorpay_order_id: 'order_live_unit_999',
        razorpay_payment_id: 'pay_live_unit_111',
        razorpay_signature: '0'.repeat(64),
      }),
    });
    assert.equal(badVerify.status, 400);

    const meBefore = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { user: userBefore } = (await meBefore.json()) as { user: { planTier: string } };
    assert.equal(userBefore.planTier, 'starter');

    // 4. Valid HMAC-SHA256(order_id + "|" + payment_id, keySecret) succeeds & unlocks plan
    const validSignature = crypto
      .createHmac('sha256', keySecret)
      .update('order_live_unit_999|pay_live_unit_111')
      .digest('hex');

    const okVerify = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        razorpay_order_id: 'order_live_unit_999',
        razorpay_payment_id: 'pay_live_unit_111',
        razorpay_signature: validSignature,
      }),
    });
    assert.equal(okVerify.status, 200);
    const okJson = (await okVerify.json()) as {
      success: boolean;
      user: { planTier: string };
    };
    assert.equal(okJson.success, true);
    assert.equal(okJson.user.planTier, 'artisan');
  } finally {
    server.close();
    db.close();
  }
});

test('Live Razorpay create-order maps 401 auth errors and 500 API failures cleanly', async () => {
  const { db: db401, server: s401, baseUrl: url401 } = await startTestServer('wh', undefined, {
    razorpayKeyId: 'rzp_bad',
    razorpayKeySecret: 'sec_bad',
    razorpayOrderCreatorOverride: async () => {
      const err = new Error('Authentication failed') as Error & { statusCode: number };
      err.statusCode = 401;
      throw err;
    },
  });

  try {
    const demo = await fetch(`${url401}/api/auth/demo`, { method: 'POST' });
    const { token } = (await demo.json()) as { token: string };
    const res401 = await fetch(`${url401}/api/billing/create-order`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ planTier: 'artisan' }),
    });
    assert.equal(res401.status, 401);
  } finally {
    s401.close();
    db401.close();
  }

  const { db: db500, server: s500, baseUrl: url500 } = await startTestServer('wh', undefined, {
    razorpayKeyId: 'rzp_ok',
    razorpayKeySecret: 'sec_ok',
    razorpayOrderCreatorOverride: async () => {
      throw new Error('Upstream gateway timeout');
    },
  });

  try {
    const demo = await fetch(`${url500}/api/auth/demo`, { method: 'POST' });
    const { token } = (await demo.json()) as { token: string };
    const res500 = await fetch(`${url500}/api/billing/create-order`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ planTier: 'artisan' }),
    });
    assert.equal(res500.status, 500);
  } finally {
    s500.close();
    db500.close();
  }
});

test('Firebase Bearer ID token verifies user identity, atomically provisions account, and enforces tenant isolation', async () => {
  const { db, server, baseUrl } = await startTestServer('wh', undefined, {
    firebaseTokenVerifierOverride: async (token) => {
      if (token === 'fb-valid-uid-1') {
        return { uid: 'uid_firebase_1', email: 'meera@bakehouse.in', name: 'Meera Iyer' };
      }
      if (token === 'fb-valid-uid-2') {
        return { uid: 'uid_firebase_2', email: 'arjun@cafe.in', name: 'Arjun Nair' };
      }
      throw new Error('Invalid Firebase ID token');
    },
  });

  try {
    // 1. Invalid token rejected with 401
    const badSync = await fetch(`${baseUrl}/api/auth/firebase-sync`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer invalid-firebase-jwt',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(badSync.status, 401);

    // 2. Concurrent sync calls for same Firebase UID stay idempotent
    const [sync1, sync2] = await Promise.all([
      fetch(`${baseUrl}/api/auth/firebase-sync`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer fb-valid-uid-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ kitchenName: 'Meera Hearth' }),
      }),
      fetch(`${baseUrl}/api/auth/firebase-sync`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer fb-valid-uid-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ kitchenName: 'Meera Hearth' }),
      }),
    ]);
    assert.equal(sync1.status, 200);
    assert.equal(sync2.status, 200);
    const body1 = (await sync1.json()) as { user: { id: number; email: string; kitchenName: string } };
    const body2 = (await sync2.json()) as { user: { id: number; email: string } };
    assert.equal(body1.user.id, body2.user.id);
    assert.equal(body1.user.email, 'meera@bakehouse.in');
    assert.equal(body1.user.kitchenName, 'Meera Hearth');

    // 3. Firebase user 1 creates an ingredient using Bearer token
    const createIng = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-valid-uid-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Kesar Strands',
        unit: 'g',
        unitCostInr: 420,
        stockQty: 50,
        lowStockThreshold: 10,
        supplier: 'Pampore Farms',
      }),
    });
    assert.equal(createIng.status, 201);
    const { ingredient } = (await createIng.json()) as { ingredient: { id: number } };

    // 4. Firebase user 2 cannot delete Firebase user 1's ingredient
    const crossDelete = await fetch(`${baseUrl}/api/ingredients/${ingredient.id}`, {
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer fb-valid-uid-2',
      },
    });
    assert.equal(crossDelete.status, 404);
  } finally {
    server.close();
    db.close();
  }
});
