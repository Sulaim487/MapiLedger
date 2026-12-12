import { calculateBatchEconomics, roundMoney, roundQty } from '../src/lib/ledgerMath';
import type {
  Ingredient,
  IngredientUnit,
  PlanTier,
  Recipe,
  RecipeItem,
  StockAlert,
  UserProfile,
} from '../src/types/ledger';
import { ensureDemoUser, seedKitchenDataForUser, type AppDb } from './db';
import { resolveNextOrderStatus, type OrderLifecycleStatus } from './security';
import { StoreError, type LedgerStore } from './store';

export function createSqliteLedgerStore(db: AppDb): LedgerStore {
  function loadUserProfileSync(userId: number): UserProfile | null {
    const row = db
      .prepare(
        `SELECT id, email, name, kitchen_name, plan_tier, plan_status, is_demo, alert_email, email_alerts_enabled
         FROM users WHERE id = ?`
      )
      .get(userId) as
      | {
          id: number;
          email: string;
          name: string;
          kitchen_name: string;
          plan_tier: PlanTier;
          plan_status: 'active' | 'pending_upgrade';
          is_demo: number;
          alert_email: string | null;
          email_alerts_enabled: number;
        }
      | undefined;

    if (!row) return null;

    const startOfMonth = new Date();
    startOfMonth.setUTCDate(1);
    startOfMonth.setUTCHours(0, 0, 0, 0);
    const monthIso = startOfMonth.toISOString();

    const ingCount = (
      db.prepare('SELECT COUNT(*) as c FROM ingredients WHERE user_id = ?').get(userId) as { c: number }
    ).c;
    const recCount = (
      db.prepare('SELECT COUNT(*) as c FROM recipes WHERE user_id = ?').get(userId) as { c: number }
    ).c;
    const batchCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM batches WHERE user_id = ? AND created_at >= ?')
        .get(userId, monthIso) as { c: number }
    ).c;
    const aiCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM ai_usage_logs WHERE user_id = ? AND created_at >= ?')
        .get(userId, monthIso) as { c: number }
    ).c;

    return {
      id: row.id,
      email: row.email,
      name: row.name,
      kitchenName: row.kitchen_name,
      planTier: row.plan_tier,
      planStatus: row.plan_status,
      isDemo: Boolean(row.is_demo),
      alertEmail: row.alert_email || row.email,
      emailAlertsEnabled: Boolean(row.email_alerts_enabled),
      usage: {
        ingredients: ingCount,
        recipes: recCount,
        batchesThisMonth: batchCount,
        aiParsesThisMonth: aiCount,
      },
    };
  }

  function listIngredientsSync(userId: number): Ingredient[] {
    const rows = db
      .prepare(
        `SELECT id, user_id, name, unit, unit_cost_inr, stock_qty, low_stock_threshold, supplier, updated_at
         FROM ingredients WHERE user_id = ? ORDER BY name ASC`
      )
      .all(userId) as Array<{
      id: number;
      user_id: number;
      name: string;
      unit: IngredientUnit;
      unit_cost_inr: number;
      stock_qty: number;
      low_stock_threshold: number;
      supplier: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      name: r.name,
      unit: r.unit,
      unitCostInr: roundMoney(r.unit_cost_inr),
      stockQty: roundQty(r.stock_qty),
      lowStockThreshold: roundQty(r.low_stock_threshold),
      supplier: r.supplier,
      updatedAt: r.updated_at,
    }));
  }

  function listRecipesSync(userId: number): Recipe[] {
    const recipeRows = db
      .prepare(
        `SELECT id, user_id, name, category, yield_units, yield_unit_label,
                default_selling_price_inr, default_waste_pct, updated_at
         FROM recipes WHERE user_id = ? ORDER BY id DESC`
      )
      .all(userId) as Array<{
      id: number;
      user_id: number;
      name: string;
      category: string;
      yield_units: number;
      yield_unit_label: string;
      default_selling_price_inr: number;
      default_waste_pct: number;
      updated_at: string;
    }>;

    const itemStmt = db.prepare(`
      SELECT ri.id, ri.ingredient_id, ri.quantity, ri.waste_pct,
             i.name as ingredient_name, i.unit as ingredient_unit, i.unit_cost_inr
      FROM recipe_items ri
      JOIN ingredients i ON i.id = ri.ingredient_id
      WHERE ri.recipe_id = ? AND i.user_id = ?
      ORDER BY ri.id ASC
    `);

    return recipeRows.map((rec) => {
      const itemsRaw = itemStmt.all(rec.id, userId) as Array<{
        id: number;
        ingredient_id: number;
        quantity: number;
        waste_pct: number;
        ingredient_name: string;
        ingredient_unit: IngredientUnit;
        unit_cost_inr: number;
      }>;

      const items: RecipeItem[] = itemsRaw.map((item) => ({
        id: item.id,
        ingredientId: item.ingredient_id,
        ingredientName: item.ingredient_name,
        ingredientUnit: item.ingredient_unit,
        unitCostInr: roundMoney(item.unit_cost_inr),
        quantity: roundQty(item.quantity),
        wastePct: item.waste_pct,
      }));

      const econ = calculateBatchEconomics({
        lines: itemsRaw.map((item) => ({
          ingredientId: item.ingredient_id,
          ingredientName: item.ingredient_name,
          unit: item.ingredient_unit,
          currentStockQty: 999999,
          lowStockThreshold: 0,
          unitCostInr: item.unit_cost_inr,
          baseQty: item.quantity,
          wastePct: item.waste_pct,
        })),
        unitsProduced: rec.yield_units,
        unitsDamaged: 0,
        sellingPricePerUnitInr: rec.default_selling_price_inr,
      });

      return {
        id: rec.id,
        userId: rec.user_id,
        name: rec.name,
        category: rec.category,
        yieldUnits: rec.yield_units,
        yieldUnitLabel: rec.yield_unit_label,
        defaultSellingPriceInr: roundMoney(rec.default_selling_price_inr),
        defaultWastePct: rec.default_waste_pct,
        items,
        estimatedBatchCostInr: econ.totalCostInr,
        estimatedUnitCostInr: econ.costPerUnitInr,
        estimatedMarginPct: econ.grossMarginPct,
        updatedAt: rec.updated_at,
      };
    });
  }

  function listAlertsSync(userId: number): StockAlert[] {
    const rows = db
      .prepare(
        `SELECT id, user_id, ingredient_id, batch_id, batch_code, ingredient_name, unit,
                remaining_qty, min_threshold, recipient_email, email_status,
                email_subject, email_body, acknowledged, created_at
         FROM stock_alerts
         WHERE user_id = ?
         ORDER BY acknowledged ASC, datetime(created_at) DESC, id DESC
         LIMIT 100`
      )
      .all(userId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      userId: Number(r.user_id),
      ingredientId: Number(r.ingredient_id),
      batchId: r.batch_id ? Number(r.batch_id) : null,
      batchCode: String(r.batch_code),
      ingredientName: String(r.ingredient_name),
      unit: String(r.unit) as IngredientUnit,
      remainingQty: Number(r.remaining_qty),
      minThreshold: Number(r.min_threshold),
      recipientEmail: String(r.recipient_email),
      emailStatus: String(r.email_status) as StockAlert['emailStatus'],
      emailSubject: String(r.email_subject),
      emailBody: String(r.email_body),
      acknowledged: Boolean(r.acknowledged),
      createdAt: String(r.created_at),
    }));
  }

  return {
    async loadUserProfile(userId) {
      return loadUserProfileSync(userId);
    },

    async getUserAuthByEmail(email) {
      const row = db
        .prepare('SELECT id, password_hash FROM users WHERE email = ?')
        .get(email.toLowerCase()) as { id: number; password_hash: string } | undefined;
      return row ? { id: row.id, passwordHash: row.password_hash } : null;
    },

    async createEmailUser(input) {
      const emailLower = input.email.toLowerCase();
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower);
      if (existing) {
        throw new StoreError(409, 'An account with this email already exists.');
      }
      const result = db
        .prepare(
          `INSERT INTO users (email, name, kitchen_name, password_hash, plan_tier, plan_status, is_demo)
           VALUES (?, ?, ?, ?, 'starter', 'active', 0)`
        )
        .run(emailLower, input.name, input.kitchenName, input.passwordHash);
      const userId = Number(result.lastInsertRowid);
      seedKitchenDataForUser(db, userId);
      const profile = loadUserProfileSync(userId);
      if (!profile) throw new StoreError(500, 'Failed to load user profile.');
      return profile;
    },

    async ensureDemoUser() {
      return ensureDemoUser(db);
    },

    async getOrCreateFirebaseUser(input) {
      const emailLower = input.email.trim().toLowerCase() || `${input.uid}@users.mapiledger.in`;
      const existing = db
        .prepare('SELECT id FROM users WHERE email = ?')
        .get(emailLower) as { id: number } | undefined;
      let userId: number;
      if (existing) {
        userId = existing.id;
        db.prepare('UPDATE users SET name = ? WHERE id = ?').run(input.name, userId);
      } else {
        const res = db
          .prepare(
            `INSERT INTO users (email, name, kitchen_name, password_hash, plan_tier, plan_status, is_demo, alert_email, email_alerts_enabled)
             VALUES (?, ?, ?, '', 'starter', 'active', 0, ?, 1)`
          )
          .run(
            emailLower,
            input.name,
            input.kitchenName || `${input.name}'s Kitchen`,
            emailLower
          );
        userId = Number(res.lastInsertRowid);
        seedKitchenDataForUser(db, userId);
      }
      const profile = loadUserProfileSync(userId);
      if (!profile) throw new StoreError(500, 'Failed to load Firebase user profile.');
      return profile;
    },

    async createSession(userId, tokenHash, expiresAtIso) {
      db.prepare('INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(
        userId,
        tokenHash,
        expiresAtIso
      );
    },

    async getSessionByTokenHash(tokenHash) {
      const row = db
        .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
        .get(tokenHash) as { user_id: number; expires_at: string } | undefined;
      return row ? { userId: row.user_id, expiresAt: row.expires_at } : null;
    },

    async deleteSessionByTokenHash(tokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    },

    async listIngredients(userId) {
      return listIngredientsSync(userId);
    },

    async createIngredient(userId, data) {
      const result = db
        .prepare(
          `INSERT INTO ingredients (user_id, name, unit, unit_cost_inr, stock_qty, low_stock_threshold, supplier)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          data.name,
          data.unit,
          roundMoney(data.unitCostInr),
          roundQty(data.stockQty),
          roundQty(data.lowStockThreshold),
          data.supplier
        );
      return listIngredientsSync(userId).find((i) => i.id === Number(result.lastInsertRowid))!;
    },

    async updateIngredient(userId, id, data) {
      const result = db
        .prepare(
          `UPDATE ingredients
           SET name = ?, unit = ?, unit_cost_inr = ?, stock_qty = ?, low_stock_threshold = ?, supplier = ?, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        )
        .run(
          data.name,
          data.unit,
          roundMoney(data.unitCostInr),
          roundQty(data.stockQty),
          roundQty(data.lowStockThreshold),
          data.supplier,
          id,
          userId
        );
      if (result.changes === 0) return null;
      return listIngredientsSync(userId).find((i) => i.id === id) ?? null;
    },

    async restockIngredient(userId, id, data) {
      const result = db
        .prepare(
          `UPDATE ingredients
           SET stock_qty = ROUND(stock_qty + ?, 3),
               unit_cost_inr = COALESCE(?, unit_cost_inr),
               updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        )
        .run(
          roundQty(data.addQty),
          data.newUnitCostInr !== undefined ? roundMoney(data.newUnitCostInr) : null,
          id,
          userId
        );
      if (result.changes === 0) return null;
      return listIngredientsSync(userId).find((i) => i.id === id) ?? null;
    },

    async deleteIngredient(userId, id) {
      const inUse = db
        .prepare(
          `SELECT COUNT(*) as c FROM recipe_items ri
           JOIN recipes r ON r.id = ri.recipe_id
           WHERE ri.ingredient_id = ? AND r.user_id = ?`
        )
        .get(id, userId) as { c: number };
      if (inUse.c > 0) return 'in_recipes';

      const historyInUse = db
        .prepare(
          `SELECT COUNT(*) as c FROM batch_consumptions bc
           JOIN batches b ON b.id = bc.batch_id
           WHERE bc.ingredient_id = ? AND b.user_id = ?`
        )
        .get(id, userId) as { c: number };
      if (historyInUse.c > 0) return 'in_batches';

      const resDel = db
        .prepare('DELETE FROM ingredients WHERE id = ? AND user_id = ?')
        .run(id, userId);
      return resDel.changes > 0 ? 'deleted' : 'not_found';
    },

    async listRecipes(userId) {
      return listRecipesSync(userId);
    },

    async createRecipe(userId, data) {
      const recipeId = db.transaction(() => {
        const checkIng = db.prepare('SELECT id FROM ingredients WHERE id = ? AND user_id = ?');
        for (const item of data.items) {
          if (!checkIng.get(item.ingredientId, userId)) {
            throw new StoreError(404, `Ingredient #${item.ingredientId} was not found.`);
          }
        }
        const inserted = db
          .prepare(
            `INSERT INTO recipes (user_id, name, category, yield_units, yield_unit_label, default_selling_price_inr, default_waste_pct)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            userId,
            data.name,
            data.category,
            data.yieldUnits,
            data.yieldUnitLabel,
            roundMoney(data.defaultSellingPriceInr),
            data.defaultWastePct
          );
        const newId = Number(inserted.lastInsertRowid);
        const insertItem = db.prepare(
          'INSERT INTO recipe_items (recipe_id, ingredient_id, quantity, waste_pct) VALUES (?, ?, ?, ?)'
        );
        for (const item of data.items) {
          insertItem.run(newId, item.ingredientId, roundQty(item.quantity), item.wastePct);
        }
        return newId;
      })();
      return listRecipesSync(userId).find((r) => r.id === recipeId)!;
    },

    async updateRecipe(userId, id, data) {
      const ok = db.transaction(() => {
        const existing = db
          .prepare('SELECT id FROM recipes WHERE id = ? AND user_id = ?')
          .get(id, userId);
        if (!existing) return false;

        const checkIng = db.prepare('SELECT id FROM ingredients WHERE id = ? AND user_id = ?');
        for (const item of data.items) {
          if (!checkIng.get(item.ingredientId, userId)) {
            throw new StoreError(404, `Ingredient #${item.ingredientId} was not found.`);
          }
        }
        db.prepare(
          `UPDATE recipes
           SET name = ?, category = ?, yield_units = ?, yield_unit_label = ?,
               default_selling_price_inr = ?, default_waste_pct = ?, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(
          data.name,
          data.category,
          data.yieldUnits,
          data.yieldUnitLabel,
          roundMoney(data.defaultSellingPriceInr),
          data.defaultWastePct,
          id,
          userId
        );
        db.prepare('DELETE FROM recipe_items WHERE recipe_id = ?').run(id);
        const insertItem = db.prepare(
          'INSERT INTO recipe_items (recipe_id, ingredient_id, quantity, waste_pct) VALUES (?, ?, ?, ?)'
        );
        for (const item of data.items) {
          insertItem.run(id, item.ingredientId, roundQty(item.quantity), item.wastePct);
        }
        return true;
      })();
      if (!ok) return null;
      return listRecipesSync(userId).find((r) => r.id === id) ?? null;
    },

    async deleteRecipe(userId, id) {
      const result = db
        .prepare('DELETE FROM recipes WHERE id = ? AND user_id = ?')
        .run(id, userId);
      return result.changes > 0;
    },

    async listBatches(userId) {
      const rows = db
        .prepare(`SELECT * FROM batches WHERE user_id = ? ORDER BY datetime(created_at) DESC, id DESC`)
        .all(userId) as Array<Record<string, unknown>>;

      const consStmt = db.prepare(
        `SELECT ingredient_id, ingredient_name, unit, base_qty, waste_qty,
                total_deducted_qty, unit_cost_inr, line_cost_inr
         FROM batch_consumptions WHERE batch_id = ?`
      );

      return rows.map((row) => ({
        id: Number(row.id),
        userId: Number(row.user_id),
        recipeId: row.recipe_id ? Number(row.recipe_id) : null,
        batchCode: String(row.batch_code),
        productName: String(row.product_name),
        unitsProduced: Number(row.units_produced),
        unitsDamaged: Number(row.units_damaged),
        sellableUnits: Number(row.sellable_units),
        unitsSold: Number(row.units_sold),
        unitLabel: String(row.unit_label),
        sellingPricePerUnitInr: Number(row.selling_price_per_unit_inr),
        totalCostInr: Number(row.total_cost_inr),
        costPerUnitInr: Number(row.cost_per_unit_inr),
        projectedRevenueInr: Number(row.projected_revenue_inr),
        actualRevenueInr: Number(row.actual_revenue_inr),
        grossMarginPct: Number(row.gross_margin_pct),
        notes: String(row.notes),
        consumptions: (consStmt.all(row.id) as Array<Record<string, unknown>>).map((c) => ({
          ingredientId: Number(c.ingredient_id),
          ingredientName: String(c.ingredient_name),
          unit: String(c.unit) as IngredientUnit,
          baseQty: Number(c.base_qty),
          wasteQty: Number(c.waste_qty),
          totalDeductedQty: Number(c.total_deducted_qty),
          unitCostInr: Number(c.unit_cost_inr),
          lineCostInr: Number(c.line_cost_inr),
        })),
        createdAt: String(row.created_at),
      }));
    },

    async commitBatchAtomic(input) {
      return db.transaction(() => {
        if (input.recipeId !== null) {
          const owned = db
            .prepare('SELECT id FROM recipes WHERE id = ? AND user_id = ?')
            .get(input.recipeId, input.userId);
          if (!owned) {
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

        const getIngStmt = db.prepare(
          `SELECT id, name, unit, unit_cost_inr, stock_qty, low_stock_threshold
           FROM ingredients WHERE id = ? AND user_id = ?`
        );

        const econLines = [];
        for (const [ingredientId, usage] of mergedMap.entries()) {
          const ing = getIngStmt.get(ingredientId, input.userId) as
            | {
                id: number;
                name: string;
                unit: IngredientUnit;
                unit_cost_inr: number;
                stock_qty: number;
                low_stock_threshold: number;
              }
            | undefined;

          if (!ing) {
            throw new StoreError(404, `Ingredient #${ingredientId} was not found.`);
          }
          econLines.push({
            ingredientId: ing.id,
            ingredientName: ing.name,
            unit: ing.unit,
            currentStockQty: ing.stock_qty,
            lowStockThreshold: ing.low_stock_threshold,
            unitCostInr: ing.unit_cost_inr,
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

        const deductStmt = db.prepare(
          `UPDATE ingredients
           SET stock_qty = ROUND(stock_qty - ?, 3), updated_at = datetime('now')
           WHERE id = ? AND user_id = ? AND stock_qty >= ?`
        );

        for (const d of econ.deductions) {
          const upd = deductStmt.run(
            d.totalDeductedQty,
            d.ingredientId,
            input.userId,
            d.totalDeductedQty - 1e-6
          );
          if (upd.changes === 0) {
            throw new StoreError(
              409,
              `Concurrent stock change prevented deduction for ${d.ingredientName}.`,
              'INSUFFICIENT_STOCK'
            );
          }
        }

        const countRow = db
          .prepare('SELECT COUNT(*) as c FROM batches WHERE user_id = ?')
          .get(input.userId) as { c: number };
        const batchCode = `ML-${2401 + countRow.c}`;
        const createdAt = new Date().toISOString();

        const batchInsert = db
          .prepare(
            `INSERT INTO batches (
              user_id, recipe_id, batch_code, product_name, units_produced, units_damaged,
              sellable_units, units_sold, unit_label, selling_price_per_unit_inr,
              total_cost_inr, cost_per_unit_inr, projected_revenue_inr, actual_revenue_inr,
              gross_margin_pct, notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
          )
          .run(
            input.userId,
            input.recipeId,
            batchCode,
            input.productName,
            input.unitsProduced,
            input.unitsDamaged,
            econ.sellableUnits,
            input.unitLabel,
            roundMoney(input.sellingPricePerUnitInr),
            econ.totalCostInr,
            econ.costPerUnitInr,
            econ.projectedRevenueInr,
            econ.grossMarginPct,
            input.notes,
            createdAt
          );

        const batchId = Number(batchInsert.lastInsertRowid);
        const consInsert = db.prepare(
          `INSERT INTO batch_consumptions (
            batch_id, ingredient_id, ingredient_name, unit, base_qty, waste_qty,
            total_deducted_qty, unit_cost_inr, line_cost_inr
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const d of econ.deductions) {
          consInsert.run(
            batchId,
            d.ingredientId,
            d.ingredientName,
            d.unit,
            d.baseQty,
            d.wasteQty,
            d.totalDeductedQty,
            d.unitCostInr,
            d.lineCostInr
          );
        }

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
            id: batchId,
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
            consumptions: econ.deductions,
            createdAt,
          },
          lowStockWarnings: econ.lowStockWarnings,
          triggeredItems,
        };
      })();
    },

    async listAlerts(userId) {
      return listAlertsSync(userId);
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
      if (items.length === 0) return [];
      const insertAlertStmt = db.prepare(`
        INSERT INTO stock_alerts (
          user_id, ingredient_id, batch_id, batch_code, ingredient_name, unit,
          remaining_qty, min_threshold, recipient_email, email_status,
          email_subject, email_body, acknowledged, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `);
      const insertedIds: number[] = [];
      for (const item of items) {
        const res = insertAlertStmt.run(
          userId,
          item.ingredientId,
          batchId,
          batchCode,
          item.ingredientName,
          item.unit,
          item.remainingQty,
          item.minThreshold,
          recipientEmail,
          emailStatus,
          emailSubject,
          emailBody,
          createdAt
        );
        insertedIds.push(Number(res.lastInsertRowid));
      }
      return listAlertsSync(userId).filter((a) => insertedIds.includes(a.id));
    },

    async updateAlertSettings(userId, alertEmail, emailAlertsEnabled) {
      db.prepare(`UPDATE users SET alert_email = ?, email_alerts_enabled = ? WHERE id = ?`).run(
        alertEmail.toLowerCase(),
        emailAlertsEnabled ? 1 : 0,
        userId
      );
      return loadUserProfileSync(userId);
    },

    async acknowledgeAlert(userId, alertId) {
      const result = db
        .prepare('UPDATE stock_alerts SET acknowledged = 1 WHERE id = ? AND user_id = ?')
        .run(alertId, userId);
      return result.changes > 0;
    },

    async acknowledgeAllAlerts(userId) {
      db.prepare('UPDATE stock_alerts SET acknowledged = 1 WHERE user_id = ?').run(userId);
    },

    async listSales(userId) {
      const rows = db
        .prepare(
          `SELECT s.id, s.user_id, s.batch_id, b.batch_code, b.product_name,
                  s.units_sold, s.unit_price_inr, s.total_revenue_inr,
                  s.channel, s.customer_note, s.sold_at
           FROM sales s
           JOIN batches b ON b.id = s.batch_id
           WHERE s.user_id = ?
           ORDER BY datetime(s.sold_at) DESC, s.id DESC`
        )
        .all(userId) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        id: Number(r.id),
        userId: Number(r.user_id),
        batchId: Number(r.batch_id),
        batchCode: String(r.batch_code),
        productName: String(r.product_name),
        unitsSold: Number(r.units_sold),
        unitPriceInr: Number(r.unit_price_inr),
        totalRevenueInr: Number(r.total_revenue_inr),
        channel: String(r.channel),
        customerNote: String(r.customer_note),
        soldAt: String(r.sold_at),
      }));
    },

    async recordSaleAtomic(input) {
      return db.transaction(() => {
        const batch = db
          .prepare(
            `SELECT id, batch_code, product_name, sellable_units, units_sold, selling_price_per_unit_inr
             FROM batches WHERE id = ? AND user_id = ?`
          )
          .get(input.batchId, input.userId) as
          | {
              id: number;
              batch_code: string;
              product_name: string;
              sellable_units: number;
              units_sold: number;
              selling_price_per_unit_inr: number;
            }
          | undefined;

        if (!batch) throw new StoreError(404, 'Batch not found.');

        const availableUnits = batch.sellable_units - batch.units_sold;
        if (input.unitsSold > availableUnits) {
          throw new StoreError(
            409,
            `Only ${availableUnits} sellable units remain in ${batch.batch_code}.`
          );
        }

        const unitPrice = roundMoney(input.unitPriceInr ?? batch.selling_price_per_unit_inr);
        const totalRevenue = roundMoney(unitPrice * input.unitsSold);
        const soldAt = new Date().toISOString();

        const upd = db
          .prepare(
            `UPDATE batches
             SET units_sold = units_sold + ?,
                 actual_revenue_inr = ROUND(actual_revenue_inr + ?, 2)
             WHERE id = ? AND user_id = ? AND (sellable_units - units_sold) >= ?`
          )
          .run(input.unitsSold, totalRevenue, batch.id, input.userId, input.unitsSold);

        if (upd.changes === 0) {
          throw new StoreError(409, 'Remaining sellable units changed concurrently.');
        }

        const ins = db
          .prepare(
            `INSERT INTO sales (user_id, batch_id, units_sold, unit_price_inr, total_revenue_inr, channel, customer_note, sold_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.userId,
            batch.id,
            input.unitsSold,
            unitPrice,
            totalRevenue,
            input.channel,
            input.customerNote,
            soldAt
          );

        return {
          id: Number(ins.lastInsertRowid),
          userId: input.userId,
          batchId: batch.id,
          batchCode: batch.batch_code,
          productName: batch.product_name,
          unitsSold: input.unitsSold,
          unitPriceInr: unitPrice,
          totalRevenueInr: totalRevenue,
          channel: input.channel,
          customerNote: input.customerNote,
          soldAt,
        };
      })();
    },

    async logAiParseUsage(userId, noteLength) {
      db.prepare('INSERT INTO ai_usage_logs (user_id, note_length) VALUES (?, ?)').run(
        userId,
        noteLength
      );
    },

    async listBillingOrders(userId) {
      const rows = db
        .prepare(
          `SELECT id, plan_tier, amount_paise, currency, status, mode, created_at
           FROM billing_orders WHERE user_id = ? ORDER BY datetime(created_at) DESC LIMIT 20`
        )
        .all(userId) as Array<{
        id: string;
        plan_tier: PlanTier;
        amount_paise: number;
        currency: 'INR';
        status: OrderLifecycleStatus;
        mode: 'live' | 'sandbox';
        created_at: string;
      }>;

      return rows.map((r) => ({
        id: r.id,
        planTier: r.plan_tier,
        amountPaise: r.amount_paise,
        currency: r.currency,
        status: r.status,
        mode: r.mode,
        createdAt: r.created_at,
      }));
    },

    async createBillingOrder(input) {
      db.prepare(
        `INSERT INTO billing_orders (id, user_id, plan_tier, amount_paise, currency, status, mode)
         VALUES (?, ?, ?, ?, 'INR', 'created', ?)`
      ).run(input.id, input.userId, input.planTier, input.amountPaise, input.mode);
    },

    async getBillingOrderForUser(orderId, userId) {
      const row = db
        .prepare(
          'SELECT id, user_id, plan_tier, amount_paise, status, mode FROM billing_orders WHERE id = ? AND user_id = ?'
        )
        .get(orderId, userId) as
        | {
            id: string;
            user_id: number;
            plan_tier: PlanTier;
            amount_paise: number;
            status: OrderLifecycleStatus;
            mode: 'live' | 'sandbox';
          }
        | undefined;
      if (!row) return null;
      return {
        id: row.id,
        userId: row.user_id,
        planTier: row.plan_tier,
        amountPaise: row.amount_paise,
        status: row.status,
        mode: row.mode,
      };
    },

    async processVerifiedWebhookEvent(params) {
      return db.transaction(() => {
        const existingEvent = db
          .prepare('SELECT event_id FROM webhook_events WHERE event_id = ?')
          .get(params.eventId) as { event_id: string } | undefined;

        if (existingEvent) {
          return { status: 'duplicate_ignored' as const };
        }

        const order = db
          .prepare('SELECT id, user_id, plan_tier, status FROM billing_orders WHERE id = ?')
          .get(params.orderId) as
          | { id: string; user_id: number; plan_tier: PlanTier; status: OrderLifecycleStatus }
          | undefined;

        db.prepare(
          `INSERT INTO webhook_events (event_id, event_type, order_id, payload_hash)
           VALUES (?, ?, ?, ?)`
        ).run(params.eventId, params.eventType, params.orderId, params.rawPayloadHash);

        if (!order) {
          return { status: 'order_not_found' as const };
        }

        const nextStatus = resolveNextOrderStatus(order.status, params.eventType);

        db.prepare(
          `UPDATE billing_orders
           SET status = ?,
               razorpay_payment_id = COALESCE(?, razorpay_payment_id),
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(nextStatus, params.paymentId ?? null, order.id);

        if (nextStatus === 'captured') {
          db.prepare(
            `UPDATE users SET plan_tier = ?, plan_status = 'active' WHERE id = ?`
          ).run(order.plan_tier, order.user_id);
        }

        return { status: 'processed' as const, nextOrderStatus: nextStatus };
      })();
    },
  };
}
