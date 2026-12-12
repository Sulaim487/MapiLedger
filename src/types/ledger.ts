export type PlanTier = 'starter' | 'artisan' | 'bakehouse';

export type IngredientUnit = 'kg' | 'g' | 'L' | 'ml' | 'pcs';

export interface UserProfile {
  id: number;
  email: string;
  name: string;
  kitchenName: string;
  planTier: PlanTier;
  planStatus: 'active' | 'pending_upgrade';
  isDemo: boolean;
  alertEmail: string;
  emailAlertsEnabled: boolean;
  localUserId?: string;
  isLocalOnly?: boolean;
  firebaseUid?: string;
  usage: {
    ingredients: number;
    recipes: number;
    batchesThisMonth: number;
    aiParsesThisMonth: number;
  };
}

export interface Ingredient {
  id: number;
  userId: number;
  name: string;
  unit: IngredientUnit;
  unitCostInr: number;
  stockQty: number;
  lowStockThreshold: number;
  supplier: string;
  updatedAt: string;
}

export interface RecipeItem {
  id?: number;
  ingredientId: number;
  ingredientName?: string;
  ingredientUnit?: IngredientUnit;
  unitCostInr?: number;
  quantity: number;
  wastePct: number;
}

export interface Recipe {
  id: number;
  userId: number;
  name: string;
  category: string;
  yieldUnits: number;
  yieldUnitLabel: string;
  defaultSellingPriceInr: number;
  defaultWastePct: number;
  items: RecipeItem[];
  estimatedBatchCostInr: number;
  estimatedUnitCostInr: number;
  estimatedMarginPct: number;
  updatedAt: string;
}

export interface BatchConsumption {
  ingredientId: number;
  ingredientName: string;
  unit: IngredientUnit;
  baseQty: number;
  wasteQty: number;
  totalDeductedQty: number;
  unitCostInr: number;
  lineCostInr: number;
}

export interface BatchRecord {
  id: number;
  userId: number;
  recipeId: number | null;
  batchCode: string;
  productName: string;
  unitsProduced: number;
  unitsDamaged: number;
  sellableUnits: number;
  unitsSold: number;
  unitLabel: string;
  sellingPricePerUnitInr: number;
  totalCostInr: number;
  costPerUnitInr: number;
  projectedRevenueInr: number;
  actualRevenueInr: number;
  grossMarginPct: number;
  notes: string;
  consumptions: BatchConsumption[];
  createdAt: string;
}

export interface SaleRecord {
  id: number;
  userId: number;
  batchId: number;
  batchCode: string;
  productName: string;
  unitsSold: number;
  unitPriceInr: number;
  totalRevenueInr: number;
  channel: string;
  customerNote: string;
  soldAt: string;
}

export interface StockAlert {
  id: number;
  userId: number;
  ingredientId: number;
  batchId: number | null;
  batchCode: string;
  ingredientName: string;
  unit: IngredientUnit;
  remainingQty: number;
  minThreshold: number;
  recipientEmail: string;
  emailStatus: 'sent' | 'logged_preview' | 'disabled' | 'failed';
  emailSubject: string;
  emailBody: string;
  acknowledged: boolean;
  createdAt: string;
}

export interface ParsedIngredientLine {
  ingredientId: number | null;
  matchedName: string;
  rawText: string;
  quantity: number;
  unit: IngredientUnit;
  wastePct: number;
  confidence: 'high' | 'medium' | 'unmatched';
}

export interface AiParseResult {
  recipeId: number | null;
  recipeName: string;
  productName: string;
  unitsProduced: number;
  unitsDamaged: number;
  unitLabel: string;
  sellingPricePerUnitInr: number | null;
  notes: string;
  ingredients: ParsedIngredientLine[];
  unmatchedNotes: string[];
}

export interface BillingOrder {
  id: string;
  planTier: PlanTier;
  amountPaise: number;
  currency: 'INR';
  status: 'created' | 'authorized' | 'captured' | 'failed';
  mode: 'live' | 'sandbox';
  razorpayKeyId?: string;
  sandboxSignature?: string;
  createdAt: string;
}
