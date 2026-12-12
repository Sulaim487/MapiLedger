import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import Razorpay from 'razorpay';
import { z } from 'zod';
import { getPlanDefinition } from '../src/lib/plans';
import { adminAuth } from '../src/lib/firebase-admin.ts';
import type { PlanTier, StockAlert, UserProfile } from '../src/types/ledger';
import type { AppDb } from './db';
import {
  buildLowStockEmailContent,
  dispatchLowStockAlertEmail,
  type LowStockEmailItem,
} from './emailNotifier';
import { parseKitchenNoteWithGemini } from './geminiParser';
import {
  hashPassword,
  hashTokenForStorage,
  isHttpsRequest,
  isValidCsrfForCookieAuth,
  parseCookieHeader,
  signToken,
  verifyPassword,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
  verifySignedToken,
} from './security';
import { createSqliteLedgerStore } from './sqliteStore';
import { StoreError, type LedgerStore } from './store';

const SESSION_COOKIE_NAME = 'mapiledger_sid';

interface AuthenticatedRequest extends Request {
  authUser?: UserProfile;
  authViaCookie?: boolean;
}

class HttpError extends Error {
  status: number;
  code?: string;
  details?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RazorpayOrderCreateParams {
  amount: number;
  currency: 'INR';
  receipt: string;
  notes?: Record<string, string>;
}

export interface FirebaseDecodedToken {
  uid: string;
  email?: string;
  name?: string;
}

export interface CreateAppOptions {
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  aiParserOverride?: typeof parseKitchenNoteWithGemini;
  emailNotifierOverride?: typeof dispatchLowStockAlertEmail;
  razorpayOrderCreatorOverride?: (
    params: RazorpayOrderCreateParams
  ) => Promise<{ id: string; amount: number; currency: string }>;
  firebaseTokenVerifierOverride?: (token: string) => Promise<FirebaseDecodedToken>;
}

const registerSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(2).max(80),
  kitchenName: z.string().trim().min(2).max(100),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(128),
});

const firebaseSyncSchema = z
  .object({
    kitchenName: z.string().trim().min(2).max(100).optional(),
  })
  .optional();

const unitEnum = z.enum(['kg', 'g', 'L', 'ml', 'pcs']);

const ingredientSchema = z.object({
  name: z.string().trim().min(2).max(100),
  unit: unitEnum,
  unitCostInr: z.number().finite().min(0).max(1_000_000),
  stockQty: z.number().finite().min(0).max(1_000_000),
  lowStockThreshold: z.number().finite().min(0).max(1_000_000).default(0),
  supplier: z.string().trim().max(100).optional().default(''),
});

const restockSchema = z.object({
  addQty: z.number().finite().positive().max(1_000_000),
  newUnitCostInr: z.number().finite().min(0).max(1_000_000).optional(),
});

const recipeItemSchema = z.object({
  ingredientId: z.number().int().positive(),
  quantity: z.number().finite().positive().max(100_000),
  wastePct: z.number().finite().min(0).max(100).default(0),
});

const recipeSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(1).max(60).default('Bakery'),
  yieldUnits: z.number().int().positive().max(100_000),
  yieldUnitLabel: z.string().trim().min(1).max(30).default('units'),
  defaultSellingPriceInr: z.number().finite().min(0).max(1_000_000),
  defaultWastePct: z.number().finite().min(0).max(100).default(3),
  items: z.array(recipeItemSchema).min(1).max(50),
});

const batchSchema = z.object({
  recipeId: z.number().int().positive().nullable().optional().default(null),
  productName: z.string().trim().min(2).max(120),
  unitsProduced: z.number().int().positive().max(100_000),
  unitsDamaged: z.number().int().min(0).max(100_000).default(0),
  unitLabel: z.string().trim().min(1).max(30).default('units'),
  sellingPricePerUnitInr: z.number().finite().min(0).max(1_000_000),
  notes: z.string().trim().max(400).optional().default(''),
  ingredients: z
    .array(
      z.object({
        ingredientId: z.number().int().positive(),
        quantity: z.number().finite().positive().max(100_000),
        wastePct: z.number().finite().min(0).max(100).default(0),
      })
    )
    .min(1)
    .max(50),
});

const saleSchema = z.object({
  batchId: z.number().int().positive(),
  unitsSold: z.number().int().positive().max(100_000),
  unitPriceInr: z.number().finite().min(0).max(1_000_000).optional(),
  channel: z.string().trim().min(1).max(60).default('Counter'),
  customerNote: z.string().trim().max(200).optional().default(''),
});

const aiParseSchema = z.object({
  note: z.string().trim().min(3).max(1500),
});

const createOrderSchema = z.object({
  planTier: z.enum(['artisan', 'bakehouse']),
});

const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().trim().min(4).max(120),
  razorpay_payment_id: z.string().trim().min(4).max(120),
  razorpay_signature: z.string().trim().min(10).max(256),
});

const sandboxCompleteSchema = z.object({
  orderId: z.string().trim().min(4).max(120),
  outcome: z.enum(['captured', 'failed']).default('captured'),
});

const alertSettingsSchema = z.object({
  alertEmail: z.string().trim().email().max(120),
  emailAlertsEnabled: z.boolean(),
});

function isLedgerStore(val: AppDb | LedgerStore): val is LedgerStore {
  return typeof (val as LedgerStore).loadUserProfile === 'function';
}

async function issueSessionForUser(
  store: LedgerStore,
  userId: number,
  req: Request,
  res: Response
): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const signedToken = signToken(rawToken);
  const tokenHash = hashTokenForStorage(rawToken);
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();

  await store.createSession(userId, tokenHash, expiresAt);

  const secure = isHttpsRequest(req);
  if (secure) {
    res.cookie(SESSION_COOKIE_NAME, signedToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: 1000 * 60 * 60 * 24 * 7,
      path: '/',
    });
  } else {
    res.cookie(SESSION_COOKIE_NAME, signedToken, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 24 * 7,
      path: '/',
    });
  }

  return signedToken;
}

export function createApp(dbOrStore: AppDb | LedgerStore, options: CreateAppOptions = {}) {
  const store: LedgerStore = isLedgerStore(dbOrStore)
    ? dbOrStore
    : createSqliteLedgerStore(dbOrStore);

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again shortly.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI quick-entry rate limit reached. Please wait a few minutes.' },
  });

  const billingLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many billing requests. Please wait before retrying.' },
  });

  const getRazorpayKeys = () => ({
    keyId: options.razorpayKeyId ?? process.env.RAZORPAY_KEY_ID?.trim() ?? '',
    keySecret: options.razorpayKeySecret ?? process.env.RAZORPAY_KEY_SECRET?.trim() ?? '',
    webhookSecret:
      options.razorpayWebhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET?.trim() ?? '',
  });

  const verifyFirebaseIdToken = async (idToken: string): Promise<FirebaseDecodedToken> => {
    if (options.firebaseTokenVerifierOverride) {
      return options.firebaseTokenVerifierOverride(idToken);
    }
    const decoded = await adminAuth.verifyIdToken(idToken);
    return {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : undefined,
      name: typeof decoded.name === 'string' ? decoded.name : undefined,
    };
  };

  // CRITICAL: Razorpay webhook MUST receive raw Request Buffer BEFORE express.json()
  app.post(
    '/api/webhooks/razorpay',
    billingLimiter,
    express.raw({ type: 'application/json', limit: '512kb' }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { webhookSecret } = getRazorpayKeys();
        if (!webhookSecret) {
          return res
            .status(503)
            .json({ error: 'Webhook verification secret is not configured on the server.' });
        }

        if (!Buffer.isBuffer(req.body)) {
          return res.status(400).json({ error: 'Raw JSON payload is required.' });
        }

        const signature = req.header('X-Razorpay-Signature');
        const valid = verifyRazorpayWebhookSignature(req.body, signature, webhookSecret);
        if (!valid) {
          return res.status(401).json({ error: 'Invalid Razorpay webhook signature.' });
        }

        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(req.body.toString('utf8')) as Record<string, unknown>;
        } catch {
          return res.status(400).json({ error: 'Malformed JSON payload.' });
        }

        const eventType = typeof payload.event === 'string' ? payload.event : 'unknown';
        const paymentEntity = (
          payload.payload as { payment?: { entity?: Record<string, unknown> } } | undefined
        )?.payment?.entity;
        const orderEntity = (
          payload.payload as { order?: { entity?: Record<string, unknown> } } | undefined
        )?.order?.entity;

        const orderId =
          (typeof paymentEntity?.order_id === 'string' && paymentEntity.order_id) ||
          (typeof orderEntity?.id === 'string' && orderEntity.id) ||
          '';
        const paymentId = typeof paymentEntity?.id === 'string' ? paymentEntity.id : undefined;

        if (!orderId) {
          return res.status(400).json({ error: 'Missing order_id in webhook payload.' });
        }

        const rawPayloadHash = crypto.createHash('sha256').update(req.body).digest('hex');
        const headerEventId = req.header('X-Razorpay-Event-Id')?.trim();
        const eventId =
          headerEventId ||
          (typeof payload.id === 'string' && payload.id) ||
          `${eventType}:${orderId}:${rawPayloadHash.slice(0, 16)}`;

        const outcome = await store.processVerifiedWebhookEvent({
          eventId,
          eventType,
          orderId,
          paymentId,
          rawPayloadHash,
        });

        return res.status(200).json(outcome);
      } catch (err) {
        return next(err);
      }
    }
  );

  app.use(express.json({ limit: '512kb' }));

  const requireAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const authHeader = req.header('Authorization');
      let token: string | undefined;
      let viaCookie = false;

      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      } else {
        const cookies = parseCookieHeader(req.header('Cookie'));
        if (cookies[SESSION_COOKIE_NAME]) {
          token = cookies[SESSION_COOKIE_NAME];
          viaCookie = true;
        }
      }

      if (!token) {
        return res.status(401).json({ error: 'Authentication required.' });
      }

      if (
        viaCookie &&
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
        !isValidCsrfForCookieAuth(req)
      ) {
        return res.status(403).json({ error: 'Cross-site request check failed.' });
      }

      // 1. Verify HMAC session token when present
      const rawToken = verifySignedToken(token);
      if (rawToken) {
        const tokenHash = hashTokenForStorage(rawToken);
        const session = await store.getSessionByTokenHash(tokenHash);
        if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
          return res.status(401).json({ error: 'Session expired. Please sign in again.' });
        }
        const profile = await store.loadUserProfile(session.userId);
        if (!profile) {
          return res.status(401).json({ error: 'User account not found.' });
        }
        req.authUser = profile;
        req.authViaCookie = viaCookie;
        return next();
      }

      // 2. Verify Firebase Auth ID Token via Admin SDK (for Google Sign-In / Bearer authFetch)
      if (!viaCookie) {
        try {
          const decoded = await verifyFirebaseIdToken(token);
          const reqKitchen =
            typeof (req.body as { kitchenName?: unknown } | undefined)?.kitchenName === 'string'
              ? String((req.body as { kitchenName?: string }).kitchenName)
              : undefined;
          const profile = await store.getOrCreateFirebaseUser({
            uid: decoded.uid,
            email: decoded.email ?? '',
            name: decoded.name || decoded.email?.split('@')[0] || 'Baker',
            kitchenName: reqKitchen,
          });
          req.authUser = profile;
          req.authViaCookie = false;
          return next();
        } catch (firebaseErr) {
          console.error('Error verifying Firebase ID token:', firebaseErr);
          return res.status(401).json({ error: 'Unauthorized: Invalid or expired token.' });
        }
      }

      return res.status(401).json({ error: 'Invalid or expired session token.' });
    } catch (err) {
      return next(err);
    }
  };

  // --- HEALTH CHECK ---
  app.get('/api/health', (_req, res) => {
    return res.status(200).json({ ok: true });
  });

  // --- AUTH ROUTES ---
  app.post('/api/auth/register', authLimiter, async (req, res, next) => {
    try {
      const data = registerSchema.parse(req.body);
      const passwordHash = hashPassword(data.password);
      const user = await store.createEmailUser({
        email: data.email.toLowerCase(),
        name: data.name,
        kitchenName: data.kitchenName,
        passwordHash,
      });

      const token = await issueSessionForUser(store, user.id, req, res);
      return res.status(201).json({ token, user });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/login', authLimiter, async (req, res, next) => {
    try {
      const data = loginSchema.parse(req.body);
      const emailLower = data.email.toLowerCase();
      let row = await store.getUserAuthByEmail(emailLower);
      if (!row && emailLower === 'demo@mapiledger.in') {
        await store.ensureDemoUser();
        row = await store.getUserAuthByEmail(emailLower);
      }

      if (!row || !row.passwordHash || !verifyPassword(data.password, row.passwordHash)) {
        throw new HttpError(401, 'Invalid email or password.');
      }

      const token = await issueSessionForUser(store, row.id, req, res);
      const user = await store.loadUserProfile(row.id);
      return res.status(200).json({ token, user });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/firebase-sync', authLimiter, requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      firebaseSyncSchema.parse(req.body);
      return res.status(200).json({ user: req.authUser });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/demo', authLimiter, async (req, res, next) => {
    try {
      const demo = await store.ensureDemoUser();
      const token = await issueSessionForUser(store, demo.id, req, res);
      const user = await store.loadUserProfile(demo.id);
      return res.status(200).json({ token, user });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const authHeader = req.header('Authorization');
      const cookies = parseCookieHeader(req.header('Cookie'));
      const signedToken = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : cookies[SESSION_COOKIE_NAME];

      if (signedToken) {
        const rawToken = verifySignedToken(signedToken);
        if (rawToken) {
          await store.deleteSessionByTokenHash(hashTokenForStorage(rawToken));
        }
      }
      res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      return res.status(200).json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/auth/session', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.header('Authorization');
      const cookies = parseCookieHeader(req.header('Cookie'));
      const signedToken = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : cookies[SESSION_COOKIE_NAME];

      if (!signedToken) {
        return res.status(200).json({ authenticated: false, user: null });
      }
      const rawToken = verifySignedToken(signedToken);
      if (!rawToken) {
        return res.status(200).json({ authenticated: false, user: null });
      }
      const session = await store.getSessionByTokenHash(hashTokenForStorage(rawToken));
      if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
        return res.status(200).json({ authenticated: false, user: null });
      }
      const profile = await store.loadUserProfile(session.userId);
      return res.status(200).json({ authenticated: Boolean(profile), user: profile });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    return res.status(200).json({ user: req.authUser });
  });

  // --- INGREDIENTS ---
  app.get('/api/ingredients', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const items = await store.listIngredients(req.authUser!.id);
      return res.status(200).json({ ingredients: items });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/ingredients', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const plan = getPlanDefinition(user.planTier);
      if (user.usage.ingredients >= plan.limits.maxIngredients) {
        throw new HttpError(
          402,
          `Your ${plan.name} plan allows up to ${plan.limits.maxIngredients} ingredients. Upgrade to add more.`,
          'PLAN_LIMIT_REACHED'
        );
      }

      const data = ingredientSchema.parse(req.body);
      const created = await store.createIngredient(user.id, data);
      return res.status(201).json({ ingredient: created });
    } catch (err) {
      return next(err);
    }
  });

  app.put('/api/ingredients/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid ingredient ID.');

      const data = ingredientSchema.parse(req.body);
      const updated = await store.updateIngredient(req.authUser!.id, id, data);
      if (!updated) {
        throw new HttpError(404, 'Ingredient not found.');
      }
      return res.status(200).json({ ingredient: updated });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/ingredients/:id/restock', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid ingredient ID.');

      const data = restockSchema.parse(req.body);
      const updated = await store.restockIngredient(req.authUser!.id, id, data);
      if (!updated) {
        throw new HttpError(404, 'Ingredient not found.');
      }
      return res.status(200).json({ ingredient: updated });
    } catch (err) {
      return next(err);
    }
  });

  app.delete('/api/ingredients/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid ingredient ID.');

      const result = await store.deleteIngredient(req.authUser!.id, id);
      if (result === 'in_recipes') {
        throw new HttpError(
          409,
          'Remove this ingredient from existing recipes before deleting it.'
        );
      }
      if (result === 'in_batches') {
        throw new HttpError(
          409,
          'This ingredient is tied to logged batch history and cannot be deleted.'
        );
      }
      if (result === 'not_found') {
        throw new HttpError(404, 'Ingredient not found.');
      }
      return res.status(200).json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // --- RECIPES ---
  app.get('/api/recipes', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const recipes = await store.listRecipes(req.authUser!.id);
      return res.status(200).json({ recipes });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/recipes', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const plan = getPlanDefinition(user.planTier);
      if (user.usage.recipes >= plan.limits.maxRecipes) {
        throw new HttpError(
          402,
          `Your ${plan.name} plan allows up to ${plan.limits.maxRecipes} recipes. Upgrade to create more.`,
          'PLAN_LIMIT_REACHED'
        );
      }

      const data = recipeSchema.parse(req.body);
      const created = await store.createRecipe(user.id, data);
      return res.status(201).json({ recipe: created });
    } catch (err) {
      return next(err);
    }
  });

  app.put('/api/recipes/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid recipe ID.');
      const data = recipeSchema.parse(req.body);
      const updated = await store.updateRecipe(req.authUser!.id, id, data);
      if (!updated) {
        throw new HttpError(404, 'Recipe not found.');
      }
      return res.status(200).json({ recipe: updated });
    } catch (err) {
      return next(err);
    }
  });

  app.delete('/api/recipes/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid recipe ID.');
      const deleted = await store.deleteRecipe(req.authUser!.id, id);
      if (!deleted) {
        throw new HttpError(404, 'Recipe not found.');
      }
      return res.status(200).json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // --- BATCHES (ATOMIC STOCK DEDUCTION) ---
  app.get('/api/batches', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const batches = await store.listBatches(req.authUser!.id);
      return res.status(200).json({ batches });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/batches', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const plan = getPlanDefinition(user.planTier);
      if (user.usage.batchesThisMonth >= plan.limits.maxBatchesPerMonth) {
        throw new HttpError(
          402,
          `Monthly limit of ${plan.limits.maxBatchesPerMonth} batches reached on ${plan.name}. Upgrade to log more.`,
          'PLAN_LIMIT_REACHED'
        );
      }

      const data = batchSchema.parse(req.body);
      if (data.unitsDamaged >= data.unitsProduced) {
        throw new HttpError(
          400,
          'Damaged or cracked units must be fewer than total units produced.'
        );
      }

      const outcome = await store.commitBatchAtomic({
        userId: user.id,
        recipeId: data.recipeId,
        productName: data.productName,
        unitsProduced: data.unitsProduced,
        unitsDamaged: data.unitsDamaged,
        unitLabel: data.unitLabel,
        sellingPricePerUnitInr: data.sellingPricePerUnitInr,
        notes: data.notes,
        ingredients: data.ingredients,
      });

      let emailDispatchStatus: StockAlert['emailStatus'] | null = null;
      let newAlerts: StockAlert[] = [];

      if (outcome.triggeredItems.length > 0) {
        const emailItems: LowStockEmailItem[] = outcome.triggeredItems.map((t) => ({
          ingredientName: t.ingredientName,
          unit: t.unit,
          remainingQty: t.remainingQty,
          minThreshold: t.minThreshold,
        }));

        const content = buildLowStockEmailContent({
          to: user.alertEmail,
          kitchenName: user.kitchenName,
          batchCode: outcome.batch.batchCode,
          productName: outcome.batch.productName,
          items: emailItems,
        });

        if (user.emailAlertsEnabled) {
          const mailer = options.emailNotifierOverride ?? dispatchLowStockAlertEmail;
          const dispatch = await mailer({
            to: user.alertEmail,
            kitchenName: user.kitchenName,
            batchCode: outcome.batch.batchCode,
            productName: outcome.batch.productName,
            items: emailItems,
          });
          emailDispatchStatus = dispatch.status;
        } else {
          emailDispatchStatus = 'disabled';
        }

        newAlerts = await store.recordStockAlerts(
          user.id,
          outcome.batch.id,
          outcome.batch.batchCode,
          outcome.batch.createdAt,
          user.alertEmail,
          emailDispatchStatus,
          content.subject,
          content.body,
          outcome.triggeredItems
        );
      }

      return res.status(201).json({
        batch: outcome.batch,
        lowStockWarnings: outcome.lowStockWarnings,
        alerts: newAlerts,
        emailDispatchStatus,
      });
    } catch (err) {
      return next(err);
    }
  });

  // --- STOCK ALERTS & EMAIL SETTINGS ---
  app.get('/api/alerts', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const alerts = await store.listAlerts(user.id);
      return res.status(200).json({
        alerts,
        settings: {
          alertEmail: user.alertEmail,
          emailAlertsEnabled: user.emailAlertsEnabled,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/alerts/settings', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const data = alertSettingsSchema.parse(req.body);
      const updatedUser = await store.updateAlertSettings(
        user.id,
        data.alertEmail,
        data.emailAlertsEnabled
      );
      return res.status(200).json({ user: updatedUser });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/alerts/:id/acknowledge', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid alert ID.');

      const ok = await store.acknowledgeAlert(req.authUser!.id, id);
      if (!ok) {
        throw new HttpError(404, 'Alert not found.');
      }
      return res.status(200).json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/alerts/acknowledge-all', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      await store.acknowledgeAllAlerts(req.authUser!.id);
      return res.status(200).json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // --- SALES ---
  app.get('/api/sales', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const sales = await store.listSales(req.authUser!.id);
      return res.status(200).json({ sales });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/sales', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const data = saleSchema.parse(req.body);
      const sale = await store.recordSaleAtomic({
        userId: user.id,
        batchId: data.batchId,
        unitsSold: data.unitsSold,
        unitPriceInr: data.unitPriceInr,
        channel: data.channel,
        customerNote: data.customerNote,
      });
      return res.status(201).json({ sale });
    } catch (err) {
      return next(err);
    }
  });

  // --- SERVER-SIDE GEMINI AI QUICK-ENTRY PARSER ---
  app.post('/api/ai/parse-note', requireAuth, aiLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const plan = getPlanDefinition(user.planTier);
      if (user.usage.aiParsesThisMonth >= plan.limits.maxAiParsesPerMonth) {
        throw new HttpError(
          402,
          `Monthly limit of ${plan.limits.maxAiParsesPerMonth} AI parses reached on ${plan.name}. Upgrade for higher quota.`,
          'PLAN_LIMIT_REACHED'
        );
      }

      const data = aiParseSchema.parse(req.body);
      const [ingredients, recipes] = await Promise.all([
        store.listIngredients(user.id),
        store.listRecipes(user.id),
      ]);

      const parser = options.aiParserOverride ?? parseKitchenNoteWithGemini;
      const parsed = await parser({
        note: data.note,
        ingredients,
        recipes,
      });

      await store.logAiParseUsage(user.id, data.note.length);
      return res.status(200).json({ parsed });
    } catch (err) {
      return next(err);
    }
  });

  // --- BILLING & RAZORPAY ORDERS ---
  app.get('/api/billing/orders', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const orders = await store.listBillingOrders(req.authUser!.id);
      return res.status(200).json({ orders });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/billing/create-order', requireAuth, billingLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const data = createOrderSchema.parse(req.body);
      const plan = getPlanDefinition(data.planTier);
      const amountPaise = plan.monthlyPricePaise;
      if (!Number.isInteger(amountPaise) || amountPaise < 100) {
        throw new HttpError(400, 'Order amount must be at least 100 paise.');
      }

      const { keyId, keySecret } = getRazorpayKeys();

      if (keyId && keySecret) {
        let rzpOrder: { id: string; amount?: number | string; currency?: string };
        try {
          const orderPayload: RazorpayOrderCreateParams = {
            amount: amountPaise,
            currency: 'INR',
            receipt: `ml_${user.id}_${Date.now()}`,
            notes: {
              userId: String(user.id),
              planTier: plan.id,
            },
          };

          if (options.razorpayOrderCreatorOverride) {
            rzpOrder = await options.razorpayOrderCreatorOverride(orderPayload);
          } else {
            const client = new Razorpay({
              key_id: keyId,
              key_secret: keySecret,
            });
            rzpOrder = await client.orders.create(orderPayload);
          }
        } catch (rzpErr: unknown) {
          const statusCode =
            typeof rzpErr === 'object' && rzpErr !== null && 'statusCode' in rzpErr
              ? Number((rzpErr as { statusCode?: unknown }).statusCode)
              : 500;
          if (statusCode === 401) {
            throw new HttpError(401, 'Razorpay authentication failed. Verify server credentials.');
          }
          throw new HttpError(500, 'Unable to initialize Razorpay order. Please try again.');
        }

        const resolvedAmount = Number(rzpOrder.amount ?? amountPaise);
        await store.createBillingOrder({
          id: rzpOrder.id,
          userId: user.id,
          planTier: plan.id,
          amountPaise: resolvedAmount,
          mode: 'live',
        });

        return res.status(201).json({
          order_id: rzpOrder.id,
          amount: resolvedAmount,
          currency: 'INR',
          order: {
            id: rzpOrder.id,
            planTier: plan.id,
            amountPaise: resolvedAmount,
            currency: 'INR',
            status: 'created',
            mode: 'live',
            razorpayKeyId: keyId,
            createdAt: new Date().toISOString(),
          },
        });
      }

      const orderId = `order_sbx_${crypto.randomBytes(8).toString('hex')}`;
      await store.createBillingOrder({
        id: orderId,
        userId: user.id,
        planTier: plan.id,
        amountPaise,
        mode: 'sandbox',
      });

      const sandboxSignature = signToken(`${orderId}:${user.id}:${plan.id}`);

      return res.status(201).json({
        order_id: orderId,
        amount: amountPaise,
        currency: 'INR',
        order: {
          id: orderId,
          planTier: plan.id,
          amountPaise,
          currency: 'INR',
          status: 'created',
          mode: 'sandbox',
          sandboxSignature,
          createdAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/billing/verify-payment', requireAuth, billingLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const data = verifyPaymentSchema.parse(req.body);
      const { keySecret } = getRazorpayKeys();
      if (!keySecret) {
        throw new HttpError(400, 'Live Razorpay key secret is not configured.');
      }

      const order = await store.getBillingOrderForUser(data.razorpay_order_id, user.id);
      if (!order) {
        throw new HttpError(404, 'Billing order not found.');
      }

      const valid = verifyRazorpayCheckoutSignature(
        data.razorpay_order_id,
        data.razorpay_payment_id,
        data.razorpay_signature,
        keySecret
      );
      if (!valid) {
        throw new HttpError(400, 'Payment signature verification failed.');
      }

      const outcome = await store.processVerifiedWebhookEvent({
        eventId: `checkout:${data.razorpay_order_id}:${data.razorpay_payment_id}`,
        eventType: 'payment.captured',
        orderId: order.id,
        paymentId: data.razorpay_payment_id,
        rawPayloadHash: crypto
          .createHash('sha256')
          .update(`${data.razorpay_order_id}|${data.razorpay_payment_id}`)
          .digest('hex'),
      });

      const updatedUser = await store.loadUserProfile(user.id);
      return res.status(200).json({ success: true, outcome, user: updatedUser });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/billing/sandbox-complete', requireAuth, billingLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const { keyId, keySecret } = getRazorpayKeys();
      if (keyId && keySecret) {
        throw new HttpError(
          403,
          'Sandbox checkout completion is disabled when live Razorpay keys are configured.'
        );
      }

      const data = sandboxCompleteSchema.parse(req.body);
      const order = await store.getBillingOrderForUser(data.orderId, user.id);

      if (!order || order.mode !== 'sandbox') {
        throw new HttpError(404, 'Sandbox billing order not found.');
      }

      const paymentId = `pay_sbx_${crypto.randomBytes(6).toString('hex')}`;
      const eventType = data.outcome === 'captured' ? 'payment.captured' : 'payment.failed';
      const simulatedRawBody = Buffer.from(
        JSON.stringify({
          event: eventType,
          payload: {
            payment: {
              entity: {
                id: paymentId,
                order_id: order.id,
                amount: order.amountPaise,
                currency: 'INR',
                status: data.outcome,
              },
            },
          },
        }),
        'utf8'
      );

      const ephemeralSecret =
        process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || 'sandbox_local_webhook_secret';
      const sig = crypto
        .createHmac('sha256', ephemeralSecret)
        .update(simulatedRawBody)
        .digest('hex');

      if (!verifyRazorpayWebhookSignature(simulatedRawBody, sig, ephemeralSecret)) {
        throw new HttpError(500, 'Internal webhook verification check failed.');
      }

      const outcome = await store.processVerifiedWebhookEvent({
        eventId: `sbx_evt_${order.id}_${data.outcome}`,
        eventType,
        orderId: order.id,
        paymentId,
        rawPayloadHash: crypto.createHash('sha256').update(simulatedRawBody).digest('hex'),
      });

      const updatedUser = await store.loadUserProfile(user.id);
      return res.status(200).json({ outcome, user: updatedUser });
    } catch (err) {
      return next(err);
    }
  });

  // Sanitized error handler — never expose stack traces or raw DB internals
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError || err instanceof StoreError) {
      return res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...err.details,
      });
    }
    if (err instanceof z.ZodError) {
      const firstIssue = err.issues[0];
      return res.status(400).json({
        error: firstIssue
          ? `Invalid ${firstIssue.path.join('.') || 'input'}: ${firstIssue.message}`
          : 'Validation failed.',
      });
    }
    if (err instanceof Error && err.message.includes('GEMINI_API_KEY')) {
      return res.status(503).json({ error: err.message });
    }
    console.error('[MapiLedger API Error]', err instanceof Error ? err.message : 'Unknown error');
    return res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
  });

  return app;
}
