import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { calculateBatchEconomics, roundMoney, roundQty } from '../lib/ledgerMath.ts';
import type {
  BatchRecord,
  BillingOrder,
  Ingredient,
  IngredientUnit,
  PlanTier,
  Recipe,
  RecipeItem,
  SaleRecord,
  StockAlert,
  UserProfile,
} from '../types/ledger.ts';
import type { OrderLifecycleStatus } from '../../server/security.ts';
import { hashPassword, resolveNextOrderStatus } from '../../server/security.ts';
import { StoreError, type LedgerStore } from '../../server/store.ts';
import {
  aiUsageLogs,
  batchConsumptions,
  batches,
  billingOrders,
  ingredients,
  recipeItems,
  recipes,
  sales,
  sessions,
  stockAlerts,
  users,
  webhookEvents,
} from './schema.ts';
import {
  getOrCreateUser,
  makeSyntheticLocalUid,
  seedPgKitchenDataForUser,
  type CloudSqlDb,
} from './users.ts';

function rethrowSanitized(err: unknown): never {
  if (err instanceof StoreError) throw err;
  console.error('Database query failed:', err);
  throw new Error('Database query failed. Please try again later.', { cause: err });
}

export function createPgLedgerStore(pgDb: CloudSqlDb): LedgerStore {
  async function loadProfileInternal(userId: number): Promise<UserProfile | null> {
    const rows = await pgDb.select().from(users).where(eq(users.id, userId)).limit(1);
    const row = rows[0];
    if (!row) return null;

    const startOfMonth = new Date();
    startOfMonth.setUTCDate(1);
    startOfMonth.setUTCHours(0, 0, 0, 0);

    const [ingRows, recRows, batchRows, aiRows] = await Promise.all([
      pgDb
        .select({ c: sql<number>`count(*)::int` })
        .from(ingredients)
        .where(eq(ingredients.userId, userId)),
      pgDb
        .select({ c: sql<number>`count(*)::int` })
        .from(recipes)
        .where(eq(recipes.userId, userId)),
      pgDb
        .select({ c: sql<number>`count(*)::int` })
        .from(batches)
        .where(and(eq(batches.userId, userId), gte(batches.createdAt, startOfMonth))),
      pgDb
        .select({ c: sql<number>`count(*)::int` })
        .from(aiUsageLogs)
        .where(and(eq(aiUsageLogs.userId, userId), gte(aiUsageLogs.createdAt, startOfMonth))),
    ]);

    return {
      id: row.id,
      email: row.email,
      name: row.name,
      kitchenName: row.kitchenName,
      planTier: row.planTier as PlanTier,
      planStatus: row.planStatus as 'active' | 'pending_upgrade',
      isDemo: row.isDemo,
      alertEmail: row.alertEmail || row.email,
      emailAlertsEnabled: row.emailAlertsEnabled,
      usage: {
        ingredients: Number(ingRows[0]?.c ?? 0),
        recipes: Number(recRows[0]?.c ?? 0),
        batchesThisMonth: Number(batchRows[0]?.c ?? 0),
        aiParsesThisMonth: Number(aiRows[0]?.c ?? 0),
      },
    };
  }

  async function listIngredientsInternal(userId: number): Promise<Ingredient[]> {
    const rows = await pgDb
      .select()
      .from(ingredients)
      .where(eq(ingredients.userId, userId))
      .orderBy(asc(ingredients.name));

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      unit: r.unit as IngredientUnit,
      unitCostInr: roundMoney(r.unitCostInr),
      stockQty: roundQty(r.stockQty),
      lowStockThreshold: roundQty(r.lowStockThreshold),
      supplier: r.supplier,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async function listRecipesInternal(userId: number): Promise<Recipe[]> {
    const recRows = await pgDb
      .select()
      .from(recipes)
      .where(eq(recipes.userId, userId))
      .orderBy(desc(recipes.id));

    if (recRows.length === 0) return [];
    const recIds = recRows.map((r) => r.id);

    const itemRows = await pgDb
      .select({
        id: recipeItems.id,
        recipeId: recipeItems.recipeId,
        ingredientId: recipeItems.ingredientId,
        quantity: recipeItems.quantity,
        wastePct: recipeItems.wastePct,
        ingredientName: ingredients.name,
        ingredientUnit: ingredients.unit,
        unitCostInr: ingredients.unitCostInr,
      })
      .from(recipeItems)
      .innerJoin(ingredients, eq(ingredients.id, recipeItems.ingredientId))
      .where(and(inArray(recipeItems.recipeId, recIds), eq(ingredients.userId, userId)))
      .orderBy(asc(recipeItems.id));

    const itemsByRecipe = new Map<number, typeof itemRows>();
    for (const item of itemRows) {
      const list = itemsByRecipe.get(item.recipeId) ?? [];
      list.push(item);
      itemsByRecipe.set(item.recipeId, list);
    }

    return recRows.map((rec) => {
      const rawItems = itemsByRecipe.get(rec.id) ?? [];
      const items: RecipeItem[] = rawItems.map((it) => ({
        id: it.id,
        ingredientId: it.ingredientId,
        ingredientName: it.ingredientName,
        ingredientUnit: it.ingredientUnit as IngredientUnit,
        unitCostInr: roundMoney(it.unitCostInr),
        quantity: roundQty(it.quantity),
        wastePct: it.wastePct,
      }));

      const econ = calculateBatchEconomics({
        lines: rawItems.map((it) => ({
          ingredientId: it.ingredientId,
          ingredientName: it.ingredientName,
          unit: it.ingredientUnit as IngredientUnit,
          currentStockQty: 999999,
          lowStockThreshold: 0,
          unitCostInr: it.unitCostInr,
          baseQty: it.quantity,
          wastePct: it.wastePct,
        })),
        unitsProduced: rec.yieldUnits,
        unitsDamaged: 0,
        sellingPricePerUnitInr: rec.defaultSellingPriceInr,
      });

      return {
        id: rec.id,
        userId: rec.userId,
        name: rec.name,
        category: rec.category,
        yieldUnits: rec.yieldUnits,
        yieldUnitLabel: rec.yieldUnitLabel,
        defaultSellingPriceInr: roundMoney(rec.defaultSellingPriceInr),
        defaultWastePct: rec.defaultWastePct,
        items,
        estimatedBatchCostInr: econ.totalCostInr,
        estimatedUnitCostInr: econ.costPerUnitInr,
        estimatedMarginPct: econ.grossMarginPct,
        updatedAt: rec.updatedAt.toISOString(),
      };
    });
  }

  async function listAlertsInternal(userId: number): Promise<StockAlert[]> {
    const rows = await pgDb
      .select()
      .from(stockAlerts)
      .where(eq(stockAlerts.userId, userId))
      .orderBy(asc(stockAlerts.acknowledged), desc(stockAlerts.createdAt), desc(stockAlerts.id))
      .limit(100);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      ingredientId: r.ingredientId,
      batchId: r.batchId,
      batchCode: r.batchCode,
      ingredientName: r.ingredientName,
      unit: r.unit as IngredientUnit,
      remainingQty: Number(r.remainingQty),
      minThreshold: Number(r.minThreshold),
      recipientEmail: r.recipientEmail,
      emailStatus: r.emailStatus as StockAlert['emailStatus'],
      emailSubject: r.emailSubject,
      emailBody: r.emailBody,
      acknowledged: r.acknowledged,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  return {
    async loadUserProfile(userId) {
      try {
        return await loadProfileInternal(userId);
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async getUserAuthByEmail(email) {
      try {
        const rows = await pgDb
          .select({ id: users.id, passwordHash: users.passwordHash })
          .from(users)
          .where(eq(users.email, email.toLowerCase()))
          .limit(1);
        return rows[0] ?? null;
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async createEmailUser(input) {
      try {
        const emailLower = input.email.toLowerCase();
        const existing = await pgDb
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, emailLower))
          .limit(1);

        if (existing[0]) {
          throw new StoreError(409, 'An account with this email already exists.');
        }

        const inserted = await pgDb
          .insert(users)
          .values({
            uid: makeSyntheticLocalUid(emailLower),
            email: emailLower,
            name: input.name,
            kitchenName: input.kitchenName,
            passwordHash: input.passwordHash,
            planTier: 'starter',
            planStatus: 'active',
            isDemo: false,
            alertEmail: emailLower,
            emailAlertsEnabled: true,
          })
          .returning({ id: users.id });

        const userId = inserted[0].id;
        await seedPgKitchenDataForUser(pgDb, userId);
        const profile = await loadProfileInternal(userId);
        if (!profile) throw new StoreError(500, 'Failed to load created user.');
        return profile;
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async ensureDemoUser() {
      try {
        const demoEmail = 'demo@mapiledger.in';
        const existing = await pgDb
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(eq(users.email, demoEmail))
          .limit(1);

        if (existing[0]) {
          await seedPgKitchenDataForUser(pgDb, existing[0].id);
          return existing[0];
        }

        const inserted = await pgDb
          .insert(users)
          .values({
            uid: 'demo_kaveri_bakehouse',
            email: demoEmail,
            name: 'Ananya Rao',
            kitchenName: 'Kaveri Bakehouse & Roastery',
            passwordHash: hashPassword('mapiledger-demo-kitchen'),
            planTier: 'starter',
            planStatus: 'active',
            isDemo: true,
            alertEmail: 'ananya@kaveribakehouse.in',
            emailAlertsEnabled: true,
          })
          .onConflictDoUpdate({
            target: users.email,
            set: { isDemo: true },
          })
          .returning({ id: users.id, email: users.email });

        await seedPgKitchenDataForUser(pgDb, inserted[0].id);
        return inserted[0];
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async getOrCreateFirebaseUser(input) {
      try {
        const row = await getOrCreateUser(
          input.uid,
          input.email,
          input.name,
          input.kitchenName,
          pgDb
        );
        if (!row) {
          throw new StoreError(500, 'Unable to initialize user account.');
        }
        const profile = await loadProfileInternal(row.id);
        if (!profile) {
          throw new StoreError(500, 'Unable to load user profile.');
        }
        return profile;
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async createSession(userId, tokenHash, expiresAtIso) {
      try {
        await pgDb.insert(sessions).values({
          userId,
          tokenHash,
          expiresAt: new Date(expiresAtIso),
        });
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async getSessionByTokenHash(tokenHash) {
      try {
        const rows = await pgDb
          .select({ userId: sessions.userId, expiresAt: sessions.expiresAt })
          .from(sessions)
          .where(eq(sessions.tokenHash, tokenHash))
          .limit(1);
        if (!rows[0]) return null;
        return {
          userId: rows[0].userId,
          expiresAt: rows[0].expiresAt.toISOString(),
        };
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async deleteSessionByTokenHash(tokenHash) {
      try {
        await pgDb.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async listIngredients(userId) {
      try {
        return await listIngredientsInternal(userId);
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async createIngredient(userId, data) {
      try {
        const inserted = await pgDb
          .insert(ingredients)
          .values({
            userId,
            name: data.name,
            unit: data.unit,
            unitCostInr: roundMoney(data.unitCostInr),
            stockQty: roundQty(data.stockQty),
            lowStockThreshold: roundQty(data.lowStockThreshold),
            supplier: data.supplier,
          })
          .returning();

        const r = inserted[0];
        return {
          id: r.id,
          userId: r.userId,
          name: r.name,
          unit: r.unit as IngredientUnit,
          unitCostInr: roundMoney(r.unitCostInr),
          stockQty: roundQty(r.stockQty),
          lowStockThreshold: roundQty(r.lowStockThreshold),
          supplier: r.supplier,
          updatedAt: r.updatedAt.toISOString(),
        };
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async updateIngredient(userId, id, data) {
      try {
        const updated = await pgDb
          .update(ingredients)
          .set({
            name: data.name,
            unit: data.unit,
            unitCostInr: roundMoney(data.unitCostInr),
            stockQty: roundQty(data.stockQty),
            lowStockThreshold: roundQty(data.lowStockThreshold),
            supplier: data.supplier,
            updatedAt: new Date(),
          })
          .where(and(eq(ingredients.id, id), eq(ingredients.userId, userId)))
          .returning();

        const r = updated[0];
        if (!r) return null;
        return {
          id: r.id,
          userId: r.userId,
          name: r.name,
          unit: r.unit as IngredientUnit,
          unitCostInr: roundMoney(r.unitCostInr),
          stockQty: roundQty(r.stockQty),
          lowStockThreshold: roundQty(r.lowStockThreshold),
          supplier: r.supplier,
          updatedAt: r.updatedAt.toISOString(),
        };
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async restockIngredient(userId, id, data) {
      try {
        const addVal = roundQty(data.addQty);
        const updated = await pgDb
          .update(ingredients)
          .set({
            stockQty: sql`ROUND((${ingredients.stockQty} + ${addVal})::numeric, 3)::double precision`,
            unitCostInr:
              data.newUnitCostInr !== undefined
                ? roundMoney(data.newUnitCostInr)
                : ingredients.unitCostInr,
            updatedAt: new Date(),
          })
          .where(and(eq(ingredients.id, id), eq(ingredients.userId, userId)))
          .returning();

        const r = updated[0];
        if (!r) return null;
        return {
          id: r.id,
          userId: r.userId,
          name: r.name,
          unit: r.unit as IngredientUnit,
          unitCostInr: roundMoney(r.unitCostInr),
          stockQty: roundQty(r.stockQty),
          lowStockThreshold: roundQty(r.lowStockThreshold),
          supplier: r.supplier,
          updatedAt: r.updatedAt.toISOString(),
        };
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async deleteIngredient(userId, id) {
      try {
        const inRecipes = await pgDb
          .select({ c: sql<number>`count(*)::int` })
          .from(recipeItems)
          .innerJoin(recipes, eq(recipes.id, recipeItems.recipeId))
          .where(and(eq(recipeItems.ingredientId, id), eq(recipes.userId, userId)));

        if (Number(inRecipes[0]?.c ?? 0) > 0) return 'in_recipes';

        const inBatches = await pgDb
          .select({ c: sql<number>`count(*)::int` })
          .from(batchConsumptions)
          .innerJoin(batches, eq(batches.id, batchConsumptions.batchId))
          .where(and(eq(batchConsumptions.ingredientId, id), eq(batches.userId, userId)));

        if (Number(inBatches[0]?.c ?? 0) > 0) return 'in_batches';

        const deleted = await pgDb
          .delete(ingredients)
          .where(and(eq(ingredients.id, id), eq(ingredients.userId, userId)))
          .returning({ id: ingredients.id });

        return deleted.length > 0 ? 'deleted' : 'not_found';
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async listRecipes(userId) {
      try {
        return await listRecipesInternal(userId);
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async createRecipe(userId, data) {
      try {
        const newId = await pgDb.transaction(async (tx) => {
          for (const item of data.items) {
            const ing = await tx
              .select({ id: ingredients.id })
              .from(ingredients)
              .where(and(eq(ingredients.id, item.ingredientId), eq(ingredients.userId, userId)))
              .limit(1);
            if (!ing[0]) {
              throw new StoreError(404, `Ingredient #${item.ingredientId} was not found.`);
            }
          }

          const inserted = await tx
            .insert(recipes)
            .values({
              userId,
              name: data.name,
              category: data.category,
              yieldUnits: data.yieldUnits,
              yieldUnitLabel: data.yieldUnitLabel,
              defaultSellingPriceInr: roundMoney(data.defaultSellingPriceInr),
              defaultWastePct: data.defaultWastePct,
            })
            .returning({ id: recipes.id });

          const recipeId = inserted[0].id;
          await tx.insert(recipeItems).values(
            data.items.map((item) => ({
              recipeId,
              ingredientId: item.ingredientId,
              quantity: roundQty(item.quantity),
              wastePct: item.wastePct,
            }))
          );
          return recipeId;
        });

        const all = await listRecipesInternal(userId);
        const created = all.find((r) => r.id === newId);
        if (!created) throw new StoreError(500, 'Created recipe could not be loaded.');
        return created;
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async updateRecipe(userId, id, data) {
      try {
        const updatedOk = await pgDb.transaction(async (tx) => {
          const existing = await tx
            .select({ id: recipes.id })
            .from(recipes)
            .where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
            .limit(1);
          if (!existing[0]) return false;

          for (const item of data.items) {
            const ing = await tx
              .select({ id: ingredients.id })
              .from(ingredients)
              .where(and(eq(ingredients.id, item.ingredientId), eq(ingredients.userId, userId)))
              .limit(1);
            if (!ing[0]) {
              throw new StoreError(404, `Ingredient #${item.ingredientId} was not found.`);
            }
          }

          await tx
            .update(recipes)
            .set({
              name: data.name,
              category: data.category,
              yieldUnits: data.yieldUnits,
              yieldUnitLabel: data.yieldUnitLabel,
              defaultSellingPriceInr: roundMoney(data.defaultSellingPriceInr),
              defaultWastePct: data.defaultWastePct,
              updatedAt: new Date(),
            })
            .where(and(eq(recipes.id, id), eq(recipes.userId, userId)));

          await tx.delete(recipeItems).where(eq(recipeItems.recipeId, id));
          await tx.insert(recipeItems).values(
            data.items.map((item) => ({
              recipeId: id,
              ingredientId: item.ingredientId,
              quantity: roundQty(item.quantity),
              wastePct: item.wastePct,
            }))
          );
          return true;
        });

        if (!updatedOk) return null;
        const all = await listRecipesInternal(userId);
        return all.find((r) => r.id === id) ?? null;
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async deleteRecipe(userId, id) {
      try {
        const deleted = await pgDb
          .delete(recipes)
          .where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
          .returning({ id: recipes.id });
        return deleted.length > 0;
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async listBatches(userId) {
      try {
        const rows = await pgDb
          .select()
          .from(batches)
          .where(eq(batches.userId, userId))
          .orderBy(desc(batches.createdAt), desc(batches.id));

        if (rows.length === 0) return [];
        const batchIds = rows.map((r) => r.id);

        const consRows = await pgDb
          .select()
          .from(batchConsumptions)
          .where(inArray(batchConsumptions.batchId, batchIds));

        const consByBatch = new Map<number, BatchRecord['consumptions']>();
        for (const c of consRows) {
          const list = consByBatch.get(c.batchId) ?? [];
          list.push({
            ingredientId: c.ingredientId,
            ingredientName: c.ingredientName,
            unit: c.unit as IngredientUnit,
            baseQty: Number(c.baseQty),
            wasteQty: Number(c.wasteQty),
            totalDeductedQty: Number(c.totalDeductedQty),
            unitCostInr: Number(c.unitCostInr),
            lineCostInr: Number(c.lineCostInr),
          });
          consByBatch.set(c.batchId, list);
        }

        return rows.map((row) => ({
          id: row.id,
          userId: row.userId,
          recipeId: row.recipeId,
          batchCode: row.batchCode,
          productName: row.productName,
          unitsProduced: row.unitsProduced,
          unitsDamaged: row.unitsDamaged,
          sellableUnits: row.sellableUnits,
          unitsSold: row.unitsSold,
          unitLabel: row.unitLabel,
          sellingPricePerUnitInr: Number(row.sellingPricePerUnitInr),
          totalCostInr: Number(row.totalCostInr),
          costPerUnitInr: Number(row.costPerUnitInr),
          projectedRevenueInr: Number(row.projectedRevenueInr),
          actualRevenueInr: Number(row.actualRevenueInr),
          grossMarginPct: Number(row.grossMarginPct),
          notes: row.notes,
          consumptions: consByBatch.get(row.id) ?? [],
          createdAt: row.createdAt.toISOString(),
        }));
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async commitBatchAtomic(input) {
      try {
        return await pgDb.transaction(async (tx) => {
          if (input.recipeId !== null) {
            const owned = await tx
              .select({ id: recipes.id })
              .from(recipes)
              .where(and(eq(recipes.id, input.recipeId), eq(recipes.userId, input.userId)))
              .limit(1);
            if (!owned[0]) {
              throw new StoreError(404, 'Selected recipe not found.');
            }
          }

          const mergedMap = new Map<number, { quantity: number; wastePct: number }>();
          for (const item of input.ingredients) {
            const prev = mergedMap.get(item.ingredientId);
            if (prev) {
              const totalQty = prev.quantity + item.quantity;
              const weightedWaste =
                (prev.quantity * prev.wastePct + item.quantity * item.wastePct) / totalQty;
              mergedMap.set(item.ingredientId, {
                quantity: totalQty,
                wastePct: weightedWaste,
              });
            } else {
              mergedMap.set(item.ingredientId, {
                quantity: item.quantity,
                wastePct: item.wastePct,
              });
            }
          }

          const econLines = [];
          for (const [ingredientId, usage] of mergedMap.entries()) {
            const ingRows = await tx
              .select()
              .from(ingredients)
              .where(and(eq(ingredients.id, ingredientId), eq(ingredients.userId, input.userId)))
              .limit(1);
            const ing = ingRows[0];
            if (!ing) {
              throw new StoreError(404, `Ingredient #${ingredientId} was not found.`);
            }
            econLines.push({
              ingredientId: ing.id,
              ingredientName: ing.name,
              unit: ing.unit as IngredientUnit,
              currentStockQty: ing.stockQty,
              lowStockThreshold: ing.lowStockThreshold,
              unitCostInr: ing.unitCostInr,
              baseQty: usage.quantity,
              wastePct: usage.wastePct,
            });
          }

          const econ = calculateBatchEconomics({
            lines: econLines,
            unitsProduced: input.unitsProduced,
            unitsDamaged: input.unitsDamaged,
            sellingPricePerUnitInr: input.sellingPricePerUnitInr,
          });

          if (econ.hasInsufficientStock) {
            throw new StoreError(
              409,
              `Insufficient stock for: ${econ.insufficientItems.join(', ')}. Restock before committing this batch.`,
              'INSUFFICIENT_STOCK',
              { insufficientItems: econ.insufficientItems }
            );
          }

          const nowDate = new Date();
          for (const d of econ.deductions) {
            const deducted = await tx
              .update(ingredients)
              .set({
                stockQty: sql`ROUND((${ingredients.stockQty} - ${d.totalDeductedQty})::numeric, 3)::double precision`,
                updatedAt: nowDate,
              })
              .where(
                and(
                  eq(ingredients.id, d.ingredientId),
                  eq(ingredients.userId, input.userId),
                  gte(ingredients.stockQty, d.totalDeductedQty - 1e-6)
                )
              )
              .returning({ id: ingredients.id });

            if (deducted.length === 0) {
              throw new StoreError(
                409,
                `Concurrent stock change prevented deduction for ${d.ingredientName}.`,
                'INSUFFICIENT_STOCK'
              );
            }
          }

          const countRows = await tx
            .select({ c: sql<number>`count(*)::int` })
            .from(batches)
            .where(eq(batches.userId, input.userId));
          const batchCode = `ML-${2401 + Number(countRows[0]?.c ?? 0)}`;

          const insertedBatch = await tx
            .insert(batches)
            .values({
              userId: input.userId,
              recipeId: input.recipeId,
              batchCode,
              productName: input.productName,
              unitsProduced: input.unitsProduced,
              unitsDamaged: input.unitsDamaged,
              sellableUnits: econ.sellableUnits,
              unitsSold: 0,
              unitLabel: input.unitLabel,
              sellingPricePerUnitInr: roundMoney(input.sellingPricePerUnitInr),
              totalCostInr: econ.totalCostInr,
              costPerUnitInr: econ.costPerUnitInr,
              projectedRevenueInr: econ.projectedRevenueInr,
              actualRevenueInr: 0,
              grossMarginPct: econ.grossMarginPct,
              notes: input.notes,
              createdAt: nowDate,
            })
            .returning();

          const batchRow = insertedBatch[0];

          await tx.insert(batchConsumptions).values(
            econ.deductions.map((d) => ({
              batchId: batchRow.id,
              ingredientId: d.ingredientId,
              ingredientName: d.ingredientName,
              unit: d.unit,
              baseQty: d.baseQty,
              wasteQty: d.wasteQty,
              totalDeductedQty: d.totalDeductedQty,
              unitCostInr: d.unitCostInr,
              lineCostInr: d.lineCostInr,
            }))
          );

          const triggeredItems = [];
          for (const d of econ.deductions) {
            const lineMeta = econLines.find((l) => l.ingredientId === d.ingredientId);
            if (d.isLowStock && lineMeta) {
              triggeredItems.push({
                ingredientId: d.ingredientId,
                ingredientName: d.ingredientName,
                unit: d.unit,
                remainingQty: d.remainingStockQty,
                minThreshold: lineMeta.lowStockThreshold,
              });
            }
          }

          return {
            batch: {
              id: batchRow.id,
              userId: batchRow.userId,
              recipeId: batchRow.recipeId,
              batchCode,
              productName: batchRow.productName,
              unitsProduced: batchRow.unitsProduced,
              unitsDamaged: batchRow.unitsDamaged,
              sellableUnits: econ.sellableUnits,
              unitsSold: 0,
              unitLabel: batchRow.unitLabel,
              sellingPricePerUnitInr: roundMoney(input.sellingPricePerUnitInr),
              totalCostInr: econ.totalCostInr,
              costPerUnitInr: econ.costPerUnitInr,
              projectedRevenueInr: econ.projectedRevenueInr,
              actualRevenueInr: 0,
              grossMarginPct: econ.grossMarginPct,
              notes: batchRow.notes,
              consumptions: econ.deductions,
              createdAt: batchRow.createdAt.toISOString(),
            },
            lowStockWarnings: econ.lowStockWarnings,
            triggeredItems,
          };
        });
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async listAlerts(userId) {
      try {
        return await listAlertsInternal(userId);
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async recordStockAlerts(
      userId,
      batchId,
      batchCode,
      createdAt,
      recipientEmail,
      emailStatus,
      emailSubject,
      emailBody,
      items
    ) {
      try {
        if (items.length === 0) return [];
        const inserted = await pgDb
          .insert(stockAlerts)
          .values(
            items.map((item) => ({
              userId,
              ingredientId: item.ingredientId,
              batchId,
              batchCode,
              ingredientName: item.ingredientName,
              unit: item.unit,
              remainingQty: item.remainingQty,
              minThreshold: item.minThreshold,
              recipientEmail,
              emailStatus,
              emailSubject,
              emailBody,
              acknowledged: false,
              createdAt: new Date(createdAt),
            }))
          )
          .returning();

        return inserted.map((r) => ({
          id: r.id,
          userId: r.userId,
          ingredientId: r.ingredientId,
          batchId: r.batchId,
          batchCode: r.batchCode,
          ingredientName: r.ingredientName,
          unit: r.unit as IngredientUnit,
          remainingQty: Number(r.remainingQty),
          minThreshold: Number(r.minThreshold),
          recipientEmail: r.recipientEmail,
          emailStatus: r.emailStatus as StockAlert['emailStatus'],
          emailSubject: r.emailSubject,
          emailBody: r.emailBody,
          acknowledged: r.acknowledged,
          createdAt: r.createdAt.toISOString(),
        }));
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async updateAlertSettings(userId, alertEmail, emailAlertsEnabled) {
      try {
        await pgDb
          .update(users)
          .set({
            alertEmail: alertEmail.toLowerCase(),
            emailAlertsEnabled,
          })
          .where(eq(users.id, userId));
        return await loadProfileInternal(userId);
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async acknowledgeAlert(userId, alertId) {
      try {
        const upd = await pgDb
          .update(stockAlerts)
          .set({ acknowledged: true })
          .where(and(eq(stockAlerts.id, alertId), eq(stockAlerts.userId, userId)))
          .returning({ id: stockAlerts.id });
        return upd.length > 0;
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async acknowledgeAllAlerts(userId) {
      try {
        await pgDb
          .update(stockAlerts)
          .set({ acknowledged: true })
          .where(eq(stockAlerts.userId, userId));
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async listSales(userId) {
      try {
        const rows = await pgDb
          .select({
            id: sales.id,
            userId: sales.userId,
            batchId: sales.batchId,
            batchCode: batches.batchCode,
            productName: batches.productName,
            unitsSold: sales.unitsSold,
            unitPriceInr: sales.unitPriceInr,
            totalRevenueInr: sales.totalRevenueInr,
            channel: sales.channel,
            customerNote: sales.customerNote,
            soldAt: sales.soldAt,
          })
          .from(sales)
          .innerJoin(batches, eq(batches.id, sales.batchId))
          .where(eq(sales.userId, userId))
          .orderBy(desc(sales.soldAt), desc(sales.id));

        return rows.map((r) => ({
          id: r.id,
          userId: r.userId,
          batchId: r.batchId,
          batchCode: r.batchCode,
          productName: r.productName,
          unitsSold: r.unitsSold,
          unitPriceInr: Number(r.unitPriceInr),
          totalRevenueInr: Number(r.totalRevenueInr),
          channel: r.channel,
          customerNote: r.customerNote,
          soldAt: r.soldAt.toISOString(),
        }));
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async recordSaleAtomic(input) {
      try {
        return await pgDb.transaction(async (tx) => {
          const batchRows = await tx
            .select()
            .from(batches)
            .where(and(eq(batches.id, input.batchId), eq(batches.userId, input.userId)))
            .limit(1);
          const batch = batchRows[0];
          if (!batch) {
            throw new StoreError(404, 'Batch not found.');
          }

          const availableUnits = batch.sellableUnits - batch.unitsSold;
          if (input.unitsSold > availableUnits) {
            throw new StoreError(
              409,
              `Only ${availableUnits} sellable units remain in ${batch.batchCode}.`
            );
          }

          const unitPrice = roundMoney(input.unitPriceInr ?? batch.sellingPricePerUnitInr);
          const totalRevenue = roundMoney(unitPrice * input.unitsSold);
          const soldDate = new Date();

          const upd = await tx
            .update(batches)
            .set({
              unitsSold: sql`${batches.unitsSold} + ${input.unitsSold}`,
              actualRevenueInr: sql`ROUND((${batches.actualRevenueInr} + ${totalRevenue})::numeric, 2)::double precision`,
            })
            .where(
              and(
                eq(batches.id, batch.id),
                eq(batches.userId, input.userId),
                sql`(${batches.sellableUnits} - ${batches.unitsSold}) >= ${input.unitsSold}`
              )
            )
            .returning({ id: batches.id });

          if (upd.length === 0) {
            throw new StoreError(409, 'Remaining sellable units changed concurrently.');
          }

          const ins = await tx
            .insert(sales)
            .values({
              userId: input.userId,
              batchId: batch.id,
              unitsSold: input.unitsSold,
              unitPriceInr: unitPrice,
              totalRevenueInr: totalRevenue,
              channel: input.channel,
              customerNote: input.customerNote,
              soldAt: soldDate,
            })
            .returning();

          return {
            id: ins[0].id,
            userId: input.userId,
            batchId: batch.id,
            batchCode: batch.batchCode,
            productName: batch.productName,
            unitsSold: input.unitsSold,
            unitPriceInr: unitPrice,
            totalRevenueInr: totalRevenue,
            channel: input.channel,
            customerNote: input.customerNote,
            soldAt: soldDate.toISOString(),
          };
        });
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async logAiParseUsage(userId, noteLength) {
      try {
        await pgDb.insert(aiUsageLogs).values({ userId, noteLength });
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async listBillingOrders(userId) {
      try {
        const rows = await pgDb
          .select()
          .from(billingOrders)
          .where(eq(billingOrders.userId, userId))
          .orderBy(desc(billingOrders.createdAt))
          .limit(20);

        return rows.map((r) => ({
          id: r.id,
          planTier: r.planTier as PlanTier,
          amountPaise: r.amountPaise,
          currency: r.currency as 'INR',
          status: r.status as OrderLifecycleStatus,
          mode: r.mode as 'live' | 'sandbox',
          createdAt: r.createdAt.toISOString(),
        }));
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async createBillingOrder(input) {
      try {
        await pgDb.insert(billingOrders).values({
          id: input.id,
          userId: input.userId,
          planTier: input.planTier,
          amountPaise: input.amountPaise,
          currency: 'INR',
          status: 'created',
          mode: input.mode,
        });
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async getBillingOrderForUser(orderId, userId) {
      try {
        const rows = await pgDb
          .select()
          .from(billingOrders)
          .where(and(eq(billingOrders.id, orderId), eq(billingOrders.userId, userId)))
          .limit(1);

        const r = rows[0];
        if (!r) return null;
        return {
          id: r.id,
          userId: r.userId,
          planTier: r.planTier as PlanTier,
          amountPaise: r.amountPaise,
          status: r.status as OrderLifecycleStatus,
          mode: r.mode as 'live' | 'sandbox',
        };
      } catch (err) {
        rethrowSanitized(err);
      }
    },

    async processVerifiedWebhookEvent(params) {
      try {
        return await pgDb.transaction(async (tx) => {
          const existingEvt = await tx
            .select({ eventId: webhookEvents.eventId })
            .from(webhookEvents)
            .where(eq(webhookEvents.eventId, params.eventId))
            .limit(1);

          if (existingEvt[0]) {
            return { status: 'duplicate_ignored' as const };
          }

          const orderRows = await tx
            .select()
            .from(billingOrders)
            .where(eq(billingOrders.id, params.orderId))
            .limit(1);
          const order = orderRows[0];

          await tx.insert(webhookEvents).values({
            eventId: params.eventId,
            eventType: params.eventType,
            orderId: params.orderId,
            payloadHash: params.rawPayloadHash,
          });

          if (!order) {
            return { status: 'order_not_found' as const };
          }

          const nextStatus = resolveNextOrderStatus(
            order.status as OrderLifecycleStatus,
            params.eventType
          );

          await tx
            .update(billingOrders)
            .set({
              status: nextStatus,
              razorpayPaymentId: params.paymentId ?? order.razorpayPaymentId,
              updatedAt: new Date(),
            })
            .where(eq(billingOrders.id, order.id));

          if (nextStatus === 'captured') {
            await tx
              .update(users)
              .set({
                planTier: order.planTier,
                planStatus: 'active',
              })
              .where(eq(users.id, order.userId));
          }

          return { status: 'processed' as const, nextOrderStatus: nextStatus };
        });
      } catch (err) {
        rethrowSanitized(err);
      }
    },
  };
}
