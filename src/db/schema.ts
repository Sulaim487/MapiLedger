import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  kitchenName: text('kitchen_name').notNull(),
  passwordHash: text('password_hash').notNull().default(''),
  planTier: text('plan_tier').notNull().default('starter'),
  planStatus: text('plan_status').notNull().default('active'),
  isDemo: boolean('is_demo').notNull().default(false),
  alertEmail: text('alert_email'),
  emailAlertsEnabled: boolean('email_alerts_enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ingredients = pgTable(
  'ingredients',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    unitCostInr: doublePrecision('unit_cost_inr').notNull(),
    stockQty: doublePrecision('stock_qty').notNull(),
    lowStockThreshold: doublePrecision('low_stock_threshold').notNull().default(0),
    supplier: text('supplier').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('pg_idx_ingredients_user').on(table.userId)]
);

export const recipes = pgTable(
  'recipes',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category').notNull().default('Bakery'),
    yieldUnits: integer('yield_units').notNull(),
    yieldUnitLabel: text('yield_unit_label').notNull().default('units'),
    defaultSellingPriceInr: doublePrecision('default_selling_price_inr').notNull(),
    defaultWastePct: doublePrecision('default_waste_pct').notNull().default(3),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('pg_idx_recipes_user').on(table.userId)]
);

export const recipeItems = pgTable('recipe_items', {
  id: serial('id').primaryKey(),
  recipeId: integer('recipe_id')
    .notNull()
    .references(() => recipes.id, { onDelete: 'cascade' }),
  ingredientId: integer('ingredient_id')
    .notNull()
    .references(() => ingredients.id, { onDelete: 'restrict' }),
  quantity: doublePrecision('quantity').notNull(),
  wastePct: doublePrecision('waste_pct').notNull().default(0),
});

export const batches = pgTable(
  'batches',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recipeId: integer('recipe_id').references(() => recipes.id, { onDelete: 'set null' }),
    batchCode: text('batch_code').notNull(),
    productName: text('product_name').notNull(),
    unitsProduced: integer('units_produced').notNull(),
    unitsDamaged: integer('units_damaged').notNull().default(0),
    sellableUnits: integer('sellable_units').notNull(),
    unitsSold: integer('units_sold').notNull().default(0),
    unitLabel: text('unit_label').notNull().default('units'),
    sellingPricePerUnitInr: doublePrecision('selling_price_per_unit_inr').notNull(),
    totalCostInr: doublePrecision('total_cost_inr').notNull(),
    costPerUnitInr: doublePrecision('cost_per_unit_inr').notNull(),
    projectedRevenueInr: doublePrecision('projected_revenue_inr').notNull(),
    actualRevenueInr: doublePrecision('actual_revenue_inr').notNull().default(0),
    grossMarginPct: doublePrecision('gross_margin_pct').notNull(),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('pg_idx_batches_user').on(table.userId)]
);

export const batchConsumptions = pgTable('batch_consumptions', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .notNull()
    .references(() => batches.id, { onDelete: 'cascade' }),
  ingredientId: integer('ingredient_id')
    .notNull()
    .references(() => ingredients.id, { onDelete: 'restrict' }),
  ingredientName: text('ingredient_name').notNull(),
  unit: text('unit').notNull(),
  baseQty: doublePrecision('base_qty').notNull(),
  wasteQty: doublePrecision('waste_qty').notNull(),
  totalDeductedQty: doublePrecision('total_deducted_qty').notNull(),
  unitCostInr: doublePrecision('unit_cost_inr').notNull(),
  lineCostInr: doublePrecision('line_cost_inr').notNull(),
});

export const sales = pgTable(
  'sales',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    batchId: integer('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    unitsSold: integer('units_sold').notNull(),
    unitPriceInr: doublePrecision('unit_price_inr').notNull(),
    totalRevenueInr: doublePrecision('total_revenue_inr').notNull(),
    channel: text('channel').notNull().default('Counter'),
    customerNote: text('customer_note').notNull().default(''),
    soldAt: timestamp('sold_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('pg_idx_sales_user').on(table.userId)]
);

export const stockAlerts = pgTable(
  'stock_alerts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ingredientId: integer('ingredient_id')
      .notNull()
      .references(() => ingredients.id, { onDelete: 'cascade' }),
    batchId: integer('batch_id').references(() => batches.id, { onDelete: 'set null' }),
    batchCode: text('batch_code').notNull(),
    ingredientName: text('ingredient_name').notNull(),
    unit: text('unit').notNull(),
    remainingQty: doublePrecision('remaining_qty').notNull(),
    minThreshold: doublePrecision('min_threshold').notNull(),
    recipientEmail: text('recipient_email').notNull(),
    emailStatus: text('email_status').notNull().default('logged_preview'),
    emailSubject: text('email_subject').notNull(),
    emailBody: text('email_body').notNull(),
    acknowledged: boolean('acknowledged').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('pg_idx_alerts_user').on(table.userId)]
);

export const billingOrders = pgTable('billing_orders', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  planTier: text('plan_tier').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  currency: text('currency').notNull().default('INR'),
  status: text('status').notNull().default('created'),
  mode: text('mode').notNull().default('sandbox'),
  razorpayPaymentId: text('razorpay_payment_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const webhookEvents = pgTable('webhook_events', {
  eventId: text('event_id').primaryKey(),
  eventType: text('event_type').notNull(),
  orderId: text('order_id'),
  payloadHash: text('payload_hash').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiUsageLogs = pgTable('ai_usage_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  noteLength: integer('note_length').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  ingredients: many(ingredients),
  recipes: many(recipes),
  batches: many(batches),
  sales: many(sales),
  stockAlerts: many(stockAlerts),
  billingOrders: many(billingOrders),
}));

export const recipesRelations = relations(recipes, ({ one, many }) => ({
  owner: one(users, { fields: [recipes.userId], references: [users.id] }),
  items: many(recipeItems),
}));

export const recipeItemsRelations = relations(recipeItems, ({ one }) => ({
  recipe: one(recipes, { fields: [recipeItems.recipeId], references: [recipes.id] }),
  ingredient: one(ingredients, {
    fields: [recipeItems.ingredientId],
    references: [ingredients.id],
  }),
}));

export const batchesRelations = relations(batches, ({ one, many }) => ({
  owner: one(users, { fields: [batches.userId], references: [users.id] }),
  consumptions: many(batchConsumptions),
  sales: many(sales),
}));
