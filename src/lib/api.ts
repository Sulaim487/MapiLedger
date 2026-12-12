import type {
  AiParseResult,
  BatchRecord,
  BillingOrder,
  Ingredient,
  IngredientUnit,
  PlanTier,
  Recipe,
  SaleRecord,
  StockAlert,
  UserProfile,
} from '../types/ledger';
import { auth } from './firebase';

// Held strictly in JS memory — never persisted to localStorage or sessionStorage
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'MapiLedger');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  } else {
    await auth.authStateReady();
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      headers.set('Authorization', `Bearer ${idToken}`);
    }
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: 'Invalid response received from server.' };
    }
  }

  if (!res.ok) {
    const message =
      typeof json.error === 'string'
        ? json.error
        : `Request failed with status ${res.status}`;
    const code = typeof json.code === 'string' ? json.code : undefined;
    throw new ApiError(res.status, message, code);
  }

  return json as T;
}

export const api = {
  async session(): Promise<{ authenticated: boolean; user: UserProfile | null }> {
    return request('/api/auth/session');
  },

  async me(): Promise<{ user: UserProfile }> {
    return request('/api/auth/me');
  },

  async login(email: string, password: string): Promise<{ token: string; user: UserProfile }> {
    const res = await request<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    return res;
  },

  async register(payload: {
    email: string;
    password: string;
    name: string;
    kitchenName: string;
  }): Promise<{ token: string; user: UserProfile }> {
    const res = await request<{ token: string; user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthToken(res.token);
    return res;
  },

  async enterDemo(): Promise<{ token: string; user: UserProfile }> {
    const res = await request<{ token: string; user: UserProfile }>('/api/auth/demo', {
      method: 'POST',
    });
    setAuthToken(res.token);
    return res;
  },

  async firebaseSync(kitchenName?: string): Promise<{ user: UserProfile }> {
    return request('/api/auth/firebase-sync', {
      method: 'POST',
      body: JSON.stringify(kitchenName ? { kitchenName } : {}),
    });
  },

  async logout(): Promise<void> {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } finally {
      setAuthToken(null);
    }
  },

  async getIngredients(): Promise<{ ingredients: Ingredient[] }> {
    return request('/api/ingredients');
  },

  async createIngredient(payload: {
    name: string;
    unit: IngredientUnit;
    unitCostInr: number;
    stockQty: number;
    lowStockThreshold: number;
    supplier: string;
  }): Promise<{ ingredient: Ingredient }> {
    return request('/api/ingredients', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateIngredient(
    id: number,
    payload: {
      name: string;
      unit: IngredientUnit;
      unitCostInr: number;
      stockQty: number;
      lowStockThreshold: number;
      supplier: string;
    }
  ): Promise<{ ingredient: Ingredient }> {
    return request(`/api/ingredients/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async restockIngredient(
    id: number,
    payload: { addQty: number; newUnitCostInr?: number }
  ): Promise<{ ingredient: Ingredient }> {
    return request(`/api/ingredients/${id}/restock`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteIngredient(id: number): Promise<{ ok: boolean }> {
    return request(`/api/ingredients/${id}`, { method: 'DELETE' });
  },

  async getRecipes(): Promise<{ recipes: Recipe[] }> {
    return request('/api/recipes');
  },

  async createRecipe(payload: {
    name: string;
    category: string;
    yieldUnits: number;
    yieldUnitLabel: string;
    defaultSellingPriceInr: number;
    defaultWastePct: number;
    items: Array<{ ingredientId: number; quantity: number; wastePct: number }>;
  }): Promise<{ recipe: Recipe }> {
    return request('/api/recipes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteRecipe(id: number): Promise<{ ok: boolean }> {
    return request(`/api/recipes/${id}`, { method: 'DELETE' });
  },

  async getBatches(): Promise<{ batches: BatchRecord[] }> {
    return request('/api/batches');
  },

  async createBatch(payload: {
    recipeId: number | null;
    productName: string;
    unitsProduced: number;
    unitsDamaged: number;
    unitLabel: string;
    sellingPricePerUnitInr: number;
    notes: string;
    ingredients: Array<{ ingredientId: number; quantity: number; wastePct: number }>;
  }): Promise<{
    batch: BatchRecord;
    lowStockWarnings: string[];
    alerts: StockAlert[];
    emailDispatchStatus: StockAlert['emailStatus'] | null;
  }> {
    return request('/api/batches', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAlerts(): Promise<{
    alerts: StockAlert[];
    settings: { alertEmail: string; emailAlertsEnabled: boolean };
  }> {
    return request('/api/alerts');
  },

  async updateAlertSettings(payload: {
    alertEmail: string;
    emailAlertsEnabled: boolean;
  }): Promise<{ user: UserProfile }> {
    return request('/api/alerts/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async acknowledgeAlert(id: number): Promise<{ ok: boolean }> {
    return request(`/api/alerts/${id}/acknowledge`, { method: 'POST' });
  },

  async acknowledgeAllAlerts(): Promise<{ ok: boolean }> {
    return request('/api/alerts/acknowledge-all', { method: 'POST' });
  },

  async getSales(): Promise<{ sales: SaleRecord[] }> {
    return request('/api/sales');
  },

  async createSale(payload: {
    batchId: number;
    unitsSold: number;
    unitPriceInr?: number;
    channel: string;
    customerNote: string;
  }): Promise<{ sale: SaleRecord }> {
    return request('/api/sales', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async parseNote(note: string): Promise<{ parsed: AiParseResult }> {
    return request('/api/ai/parse-note', {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  async getOrders(): Promise<{ orders: BillingOrder[] }> {
    return request('/api/billing/orders');
  },

  async createOrder(planTier: Exclude<PlanTier, 'starter'>): Promise<{ order: BillingOrder }> {
    return request('/api/billing/create-order', {
      method: 'POST',
      body: JSON.stringify({ planTier }),
    });
  },

  async verifyPayment(payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }): Promise<{ outcome: { status: string }; user: UserProfile }> {
    return request('/api/billing/verify-payment', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async completeSandboxOrder(
    orderId: string,
    outcome: 'captured' | 'failed' = 'captured'
  ): Promise<{ outcome: { status: string }; user: UserProfile }> {
    return request('/api/billing/sandbox-complete', {
      method: 'POST',
      body: JSON.stringify({ orderId, outcome }),
    });
  },
};
