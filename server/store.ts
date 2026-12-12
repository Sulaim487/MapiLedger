import type {
  BatchRecord,
  BillingOrder,
  Ingredient,
  IngredientUnit,
  PlanTier,
  Recipe,
  SaleRecord,
  StockAlert,
  UserProfile,
} from '../src/types/ledger';
import type { OrderLifecycleStatus } from './security';

export interface CreateBatchStoreInput {
  userId: number;
  recipeId: number | null;
  productName: string;
  unitsProduced: number;
  unitsDamaged: number;
  unitLabel: string;
  sellingPricePerUnitInr: number;
  notes: string;
  ingredients: Array<{ ingredientId: number; quantity: number; wastePct: number }>;
}

export interface CreateBatchStoreResult {
  batch: BatchRecord;
  lowStockWarnings: string[];
  triggeredItems: Array<{
    ingredientId: number;
    ingredientName: string;
    unit: IngredientUnit;
    remainingQty: number;
    minThreshold: number;
  }>;
}

export interface LedgerStore {
  // Users & Sessions
  loadUserProfile(userId: number): Promise<UserProfile | null>;
  getUserAuthByEmail(email: string): Promise<{ id: number; passwordHash: string } | null>;
  createEmailUser(input: {
    email: string;
    name: string;
    kitchenName: string;
    passwordHash: string;
  }): Promise<UserProfile>;
  ensureDemoUser(): Promise<{ id: number; email: string }>;
  getOrCreateFirebaseUser(input: {
    uid: string;
    email: string;
    name: string;
    kitchenName?: string;
  }): Promise<UserProfile>;
  createSession(userId: number, tokenHash: string, expiresAtIso: string): Promise<void>;
  getSessionByTokenHash(tokenHash: string): Promise<{ userId: number; expiresAt: string } | null>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;

  // Ingredients
  listIngredients(userId: number): Promise<Ingredient[]>;
  createIngredient(
    userId: number,
    data: {
      name: string;
      unit: IngredientUnit;
      unitCostInr: number;
      stockQty: number;
      lowStockThreshold: number;
      supplier: string;
    }
  ): Promise<Ingredient>;
  updateIngredient(
    userId: number,
    id: number,
    data: {
      name: string;
      unit: IngredientUnit;
      unitCostInr: number;
      stockQty: number;
      lowStockThreshold: number;
      supplier: string;
    }
  ): Promise<Ingredient | null>;
  restockIngredient(
    userId: number,
    id: number,
    data: { addQty: number; newUnitCostInr?: number }
  ): Promise<Ingredient | null>;
  deleteIngredient(userId: number, id: number): Promise<'deleted' | 'not_found' | 'in_recipes' | 'in_batches'>;

  // Recipes
  listRecipes(userId: number): Promise<Recipe[]>;
  createRecipe(
    userId: number,
    data: {
      name: string;
      category: string;
      yieldUnits: number;
      yieldUnitLabel: string;
      defaultSellingPriceInr: number;
      defaultWastePct: number;
      items: Array<{ ingredientId: number; quantity: number; wastePct: number }>;
    }
  ): Promise<Recipe>;
  updateRecipe(
    userId: number,
    id: number,
    data: {
      name: string;
      category: string;
      yieldUnits: number;
      yieldUnitLabel: string;
      defaultSellingPriceInr: number;
      defaultWastePct: number;
      items: Array<{ ingredientId: number; quantity: number; wastePct: number }>;
    }
  ): Promise<Recipe | null>;
  deleteRecipe(userId: number, id: number): Promise<boolean>;

  // Batches & Alerts
  listBatches(userId: number): Promise<BatchRecord[]>;
  commitBatchAtomic(input: CreateBatchStoreInput): Promise<CreateBatchStoreResult>;
  listAlerts(userId: number): Promise<StockAlert[]>;
  recordStockAlerts(
    userId: number,
    batchId: number,
    batchCode: string,
    createdAt: string,
    recipientEmail: string,
    emailStatus: StockAlert['emailStatus'],
    emailSubject: string,
    emailBody: string,
    items: Array<{
      ingredientId: number;
      ingredientName: string;
      unit: IngredientUnit;
      remainingQty: number;
      minThreshold: number;
    }>
  ): Promise<StockAlert[]>;
  updateAlertSettings(
    userId: number,
    alertEmail: string,
    emailAlertsEnabled: boolean
  ): Promise<UserProfile | null>;
  acknowledgeAlert(userId: number, alertId: number): Promise<boolean>;
  acknowledgeAllAlerts(userId: number): Promise<void>;

  // Sales
  listSales(userId: number): Promise<SaleRecord[]>;
  recordSaleAtomic(input: {
    userId: number;
    batchId: number;
    unitsSold: number;
    unitPriceInr?: number;
    channel: string;
    customerNote: string;
  }): Promise<SaleRecord>;

  // AI Usage
  logAiParseUsage(userId: number, noteLength: number): Promise<void>;

  // Billing & Webhooks
  listBillingOrders(userId: number): Promise<BillingOrder[]>;
  createBillingOrder(input: {
    id: string;
    userId: number;
    planTier: PlanTier;
    amountPaise: number;
    mode: 'live' | 'sandbox';
  }): Promise<void>;
  getBillingOrderForUser(
    orderId: string,
    userId: number
  ): Promise<{
    id: string;
    userId: number;
    planTier: PlanTier;
    amountPaise: number;
    status: OrderLifecycleStatus;
    mode: 'live' | 'sandbox';
  } | null>;
  processVerifiedWebhookEvent(params: {
    eventId: string;
    eventType: string;
    orderId: string;
    paymentId?: string;
    rawPayloadHash: string;
  }): Promise<{
    status: 'processed' | 'duplicate_ignored' | 'order_not_found';
    nextOrderStatus?: string;
  }>;
}

export class StoreError extends Error {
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
