import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword } from './security';

export type AppDb = Database.Database;

export function createDatabase(dbFilePath?: string): AppDb {
  const targetPath = dbFilePath ?? path.resolve(process.cwd(), 'data', 'mapiledger.db');
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new Database(targetPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      kitchen_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      plan_tier TEXT NOT NULL DEFAULT 'starter',
      plan_status TEXT NOT NULL DEFAULT 'active',
      is_demo INTEGER NOT NULL DEFAULT 0,
      alert_email TEXT,
      email_alerts_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      unit TEXT NOT NULL,
      unit_cost_inr REAL NOT NULL,
      stock_qty REAL NOT NULL,
      low_stock_threshold REAL NOT NULL DEFAULT 0,
      supplier TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Bakery',
      yield_units INTEGER NOT NULL,
      yield_unit_label TEXT NOT NULL DEFAULT 'units',
      default_selling_price_inr REAL NOT NULL,
      default_waste_pct REAL NOT NULL DEFAULT 3,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipe_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
      quantity REAL NOT NULL,
      waste_pct REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipe_id INTEGER REFERENCES recipes(id) ON DELETE SET NULL,
      batch_code TEXT NOT NULL,
      product_name TEXT NOT NULL,
      units_produced INTEGER NOT NULL,
      units_damaged INTEGER NOT NULL DEFAULT 0,
      sellable_units INTEGER NOT NULL,
      units_sold INTEGER NOT NULL DEFAULT 0,
      unit_label TEXT NOT NULL DEFAULT 'units',
      selling_price_per_unit_inr REAL NOT NULL,
      total_cost_inr REAL NOT NULL,
      cost_per_unit_inr REAL NOT NULL,
      projected_revenue_inr REAL NOT NULL,
      actual_revenue_inr REAL NOT NULL DEFAULT 0,
      gross_margin_pct REAL NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS batch_consumptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
      ingredient_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      base_qty REAL NOT NULL,
      waste_qty REAL NOT NULL,
      total_deducted_qty REAL NOT NULL,
      unit_cost_inr REAL NOT NULL,
      line_cost_inr REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      batch_id INTEGER NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
      units_sold INTEGER NOT NULL,
      unit_price_inr REAL NOT NULL,
      total_revenue_inr REAL NOT NULL,
      channel TEXT NOT NULL DEFAULT 'Counter',
      customer_note TEXT NOT NULL DEFAULT '',
      sold_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
      batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
      batch_code TEXT NOT NULL,
      ingredient_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      remaining_qty REAL NOT NULL,
      min_threshold REAL NOT NULL,
      recipient_email TEXT NOT NULL,
      email_status TEXT NOT NULL DEFAULT 'logged_preview',
      email_subject TEXT NOT NULL,
      email_body TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS billing_orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_tier TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'created',
      mode TEXT NOT NULL DEFAULT 'sandbox',
      razorpay_payment_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      order_id TEXT,
      payload_hash TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note_length INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_ingredients_user ON ingredients(user_id);
    CREATE INDEX IF NOT EXISTS idx_recipes_user ON recipes(user_id);
    CREATE INDEX IF NOT EXISTS idx_batches_user ON batches(user_id);
    CREATE INDEX IF NOT EXISTS idx_sales_user ON sales(user_id);
    CREATE INDEX IF NOT EXISTS idx_alerts_user ON stock_alerts(user_id);
  `);

  // Safe column migration for existing local databases
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const colNames = new Set(userCols.map((c) => c.name));
  if (!colNames.has('alert_email')) {
    db.exec('ALTER TABLE users ADD COLUMN alert_email TEXT');
  }
  if (!colNames.has('email_alerts_enabled')) {
    db.exec('ALTER TABLE users ADD COLUMN email_alerts_enabled INTEGER NOT NULL DEFAULT 1');
  }

  return db;
}

export function seedKitchenDataForUser(db: AppDb, userId: number): void {
  const existingCount = db
    .prepare('SELECT COUNT(*) as count FROM ingredients WHERE user_id = ?')
    .get(userId) as { count: number };

  if (existingCount.count > 0) {
    return;
  }

  const insertIngredient = db.prepare(`
    INSERT INTO ingredients (user_id, name, unit, unit_cost_inr, stock_qty, low_stock_threshold, supplier)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const flourId = Number(
    insertIngredient.run(userId, 'Refined Bakery Flour (Maida)', 'kg', 58, 28.5, 8, 'Deccan Mills').lastInsertRowid
  );
  const sugarId = Number(
    insertIngredient.run(userId, 'Fine Castor Sugar', 'kg', 64, 19.0, 5, 'Mandya Sugars').lastInsertRowid
  );
  const butterId = Number(
    insertIngredient.run(userId, 'Cultured Table Butter', 'kg', 540, 11.4, 4, 'Nandini Dairy').lastInsertRowid
  );
  const creamId = Number(
    insertIngredient.run(userId, 'Fresh Dairy Cream (25% Fat)', 'L', 240, 14.0, 5, 'Milky Mist').lastInsertRowid
  );
  const creamCheeseId = Number(
    insertIngredient.run(userId, 'Artisanal Cream Cheese', 'kg', 780, 6.2, 2.5, 'Dlecta Foods').lastInsertRowid
  );
  const cardamomId = Number(
    insertIngredient.run(userId, 'Idukki Green Cardamom Powder', 'g', 3.4, 650, 200, 'Spice Route Co.').lastInsertRowid
  );
  const pistachioId = Number(
    insertIngredient.run(userId, 'Roasted Pistachio Slivers', 'g', 1.85, 1400, 400, 'Kesar Dryfruits').lastInsertRowid
  );
  const espressoId = Number(
    insertIngredient.run(userId, 'Chikmagalur Roast Espresso Decoction', 'L', 390, 4.8, 1.5, 'Balmaadi Estate').lastInsertRowid
  );
  const mangoId = Number(
    insertIngredient.run(userId, 'Ratnagiri Alphonso Pulp', 'kg', 310, 8.5, 3, 'Konkan Orchards').lastInsertRowid
  );
  const tubsId = Number(
    insertIngredient.run(userId, 'Food-Grade Kraft Tubs (250ml)', 'pcs', 14.5, 220, 80, 'PackCraft India').lastInsertRowid
  );

  const insertRecipe = db.prepare(`
    INSERT INTO recipes (user_id, name, category, yield_units, yield_unit_label, default_selling_price_inr, default_waste_pct)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertRecipeItem = db.prepare(`
    INSERT INTO recipe_items (recipe_id, ingredient_id, quantity, waste_pct)
    VALUES (?, ?, ?, ?)
  `);

  // Recipe 1: Cardamom Pistachio Tres Leches Tub
  const r1 = Number(
    insertRecipe.run(userId, 'Cardamom Pistachio Tres Leches', 'Cold Desserts', 48, 'tubs', 220, 4).lastInsertRowid
  );
  insertRecipeItem.run(r1, flourId, 3.6, 3);
  insertRecipeItem.run(r1, sugarId, 1.8, 2);
  insertRecipeItem.run(r1, butterId, 1.1, 2);
  insertRecipeItem.run(r1, creamId, 4.2, 4);
  insertRecipeItem.run(r1, cardamomId, 35, 5);
  insertRecipeItem.run(r1, pistachioId, 240, 3);
  insertRecipeItem.run(r1, tubsId, 48, 4);

  // Recipe 2: Filter Kaapi Tiramisu Tub
  const r2 = Number(
    insertRecipe.run(userId, 'Filter Kaapi Tiramisu Tub', 'Cafe Specials', 36, 'tubs', 245, 3).lastInsertRowid
  );
  insertRecipeItem.run(r2, flourId, 2.2, 2);
  insertRecipeItem.run(r2, sugarId, 1.4, 2);
  insertRecipeItem.run(r2, creamCheeseId, 2.4, 3);
  insertRecipeItem.run(r2, creamId, 2.8, 3);
  insertRecipeItem.run(r2, espressoId, 1.6, 5);
  insertRecipeItem.run(r2, tubsId, 36, 3);

  // Recipe 3: Alphonso Mango Basque Slice
  const r3 = Number(
    insertRecipe.run(userId, 'Alphonso Mango Basque Slice', 'Patisserie', 24, 'slices', 260, 5).lastInsertRowid
  );
  insertRecipeItem.run(r3, creamCheeseId, 2.8, 3);
  insertRecipeItem.run(r3, creamId, 1.8, 3);
  insertRecipeItem.run(r3, sugarId, 1.1, 2);
  insertRecipeItem.run(r3, mangoId, 1.9, 4);
  insertRecipeItem.run(r3, flourId, 0.4, 2);

  // Recipe 4: Cultured Butter Brioche Loaves
  const r4 = Number(
    insertRecipe.run(userId, 'Cultured Butter Brioche Loaf', 'Viennoiserie', 18, 'loaves', 290, 4).lastInsertRowid
  );
  insertRecipeItem.run(r4, flourId, 4.5, 3);
  insertRecipeItem.run(r4, butterId, 1.8, 2);
  insertRecipeItem.run(r4, sugarId, 0.75, 2);

  const insertBatch = db.prepare(`
    INSERT INTO batches (
      user_id, recipe_id, batch_code, product_name, units_produced, units_damaged,
      sellable_units, units_sold, unit_label, selling_price_per_unit_inr,
      total_cost_inr, cost_per_unit_inr, projected_revenue_inr, actual_revenue_inr,
      gross_margin_pct, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertConsumption = db.prepare(`
    INSERT INTO batch_consumptions (
      batch_id, ingredient_id, ingredient_name, unit, base_qty, waste_qty,
      total_deducted_qty, unit_cost_inr, line_cost_inr
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSale = db.prepare(`
    INSERT INTO sales (user_id, batch_id, units_sold, unit_price_inr, total_revenue_inr, channel, customer_note, sold_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Seed multi-quarter 2026 batches & sales so quarterly & recipe reports have immediate analytical depth
  // Q1 2026
  const q1b1 = Number(
    insertBatch.run(
      userId, r2, 'ML-2301', 'Filter Kaapi Tiramisu Tub', 36, 1, 35, 35, 'tubs', 240,
      3980.0, 113.71, 8400, 8400, 52.62, 'Winter roastery launch', '2026-02-14T09:30:00.000Z'
    ).lastInsertRowid
  );
  insertSale.run(userId, q1b1, 35, 240, 8400, 'Cafe Counter', 'Valentine weekend sellout', '2026-02-15T18:00:00.000Z');

  const q1b2 = Number(
    insertBatch.run(
      userId, r4, 'ML-2302', 'Cultured Butter Brioche Loaf', 20, 1, 19, 18, 'loaves', 280,
      1310.0, 68.95, 5320, 5040, 75.38, 'Morning breakfast loaves', '2026-03-10T06:45:00.000Z'
    ).lastInsertRowid
  );
  insertSale.run(userId, q1b2, 18, 280, 5040, 'Cafe Counter', 'Weekly subscription loaves', '2026-03-10T15:00:00.000Z');

  // Q2 2026 (Mango season peak)
  const q2b1 = Number(
    insertBatch.run(
      userId, r3, 'ML-2314', 'Alphonso Mango Basque Slice', 32, 1, 31, 31, 'slices', 265,
      4120.0, 132.9, 8215, 8215, 49.85, 'Peak Ratnagiri mango harvest', '2026-05-08T10:15:00.000Z'
    ).lastInsertRowid
  );
  insertSale.run(userId, q2b1, 31, 265, 8215, 'Cafe Counter', 'Summer mango showcase', '2026-05-09T17:30:00.000Z');

  const q2b2 = Number(
    insertBatch.run(
      userId, r1, 'ML-2319', 'Cardamom Pistachio Tres Leches', 48, 2, 46, 44, 'tubs', 220,
      3320.0, 72.17, 10120, 9680, 67.19, 'May weekend drop', '2026-06-12T08:30:00.000Z'
    ).lastInsertRowid
  );
  insertSale.run(userId, q2b2, 44, 220, 9680, 'Direct WhatsApp Preorders', 'Preorder pickup', '2026-06-12T16:45:00.000Z');

  // Q3 2026
  const q3b1 = Number(
    insertBatch.run(
      userId, r1, 'ML-2342', 'Cardamom Pistachio Tres Leches', 54, 2, 52, 50, 'tubs', 220,
      3740.0, 71.92, 11440, 11000, 67.31, 'Monsoon festival boxes', '2026-08-21T09:00:00.000Z'
    ).lastInsertRowid
  );
  insertSale.run(userId, q3b1, 50, 220, 11000, 'Direct WhatsApp Preorders', 'Rakhi gift boxes', '2026-08-22T14:20:00.000Z');

  const q3b2 = Number(
    insertBatch.run(
      userId, r2, 'ML-2355', 'Filter Kaapi Tiramisu Tub', 40, 1, 39, 36, 'tubs', 245,
      4320.0, 110.77, 9555, 8820, 54.79, 'Monsoon roastery pairing', '2026-09-18T11:00:00.000Z'
    ).lastInsertRowid
  );
  insertSale.run(userId, q3b2, 36, 245, 8820, 'Roastery Counter', 'Evening service', '2026-09-19T19:10:00.000Z');

  // Q4 2026 (Current quarter recent batches)
  const b1 = Number(
    insertBatch.run(
      userId,
      r1,
      'ML-2401',
      'Cardamom Pistachio Tres Leches',
      48,
      2,
      46,
      38,
      'tubs',
      220,
      3397.42,
      73.86,
      10120,
      8360,
      66.43,
      'Morning bake — 2 tubs cracked during chilling',
      new Date(Date.now() - 1000 * 60 * 60 * 28).toISOString()
    ).lastInsertRowid
  );
  insertConsumption.run(b1, flourId, 'Refined Bakery Flour (Maida)', 'kg', 3.6, 0.108, 3.708, 58, 215.06);
  insertConsumption.run(b1, creamId, 'Fresh Dairy Cream (25% Fat)', 'L', 4.2, 0.168, 4.368, 240, 1048.32);
  insertConsumption.run(b1, butterId, 'Cultured Table Butter', 'kg', 1.1, 0.022, 1.122, 540, 605.88);
  insertConsumption.run(b1, pistachioId, 'Roasted Pistachio Slivers', 'g', 240, 7.2, 247.2, 1.85, 457.32);
  insertConsumption.run(b1, tubsId, 'Food-Grade Kraft Tubs (250ml)', 'pcs', 48, 1.92, 49.92, 14.5, 723.84);
  insertSale.run(userId, b1, 24, 220, 5280, 'Indiranagar Cafe Counter', 'Walk-in counter boxes', new Date(Date.now() - 1000 * 60 * 60 * 20).toISOString());
  insertSale.run(userId, b1, 14, 220, 3080, 'Direct WhatsApp Preorders', 'Weekend dessert drops', new Date(Date.now() - 1000 * 60 * 60 * 12).toISOString());

  const b2 = Number(
    insertBatch.run(
      userId,
      r2,
      'ML-2402',
      'Filter Kaapi Tiramisu Tub',
      36,
      1,
      35,
      29,
      'tubs',
      245,
      4073.5,
      116.39,
      8575,
      7105,
      52.5,
      'Fresh Balmaadi estate decoction batch',
      new Date(Date.now() - 1000 * 60 * 60 * 14).toISOString()
    ).lastInsertRowid
  );
  insertConsumption.run(b2, creamCheeseId, 'Artisanal Cream Cheese', 'kg', 2.4, 0.072, 2.472, 780, 1928.16);
  insertConsumption.run(b2, espressoId, 'Chikmagalur Roast Espresso Decoction', 'L', 1.6, 0.08, 1.68, 390, 655.2);
  insertSale.run(userId, b2, 29, 245, 7105, 'Roastery Counter', 'Evening service', new Date(Date.now() - 1000 * 60 * 60 * 6).toISOString());

  const b3 = Number(
    insertBatch.run(
      userId,
      r3,
      'ML-2403',
      'Alphonso Mango Basque Slice',
      24,
      0,
      24,
      18,
      'slices',
      260,
      3399.8,
      141.66,
      6240,
      4680,
      45.52,
      'Clean caramelised crust, zero cracked slices',
      new Date(Date.now() - 1000 * 60 * 60 * 4).toISOString()
    ).lastInsertRowid
  );
  insertConsumption.run(b3, creamCheeseId, 'Artisanal Cream Cheese', 'kg', 2.8, 0.084, 2.884, 780, 2249.52);
  insertConsumption.run(b3, mangoId, 'Ratnagiri Alphonso Pulp', 'kg', 1.9, 0.076, 1.976, 310, 612.56);
  insertSale.run(userId, b3, 18, 260, 4680, 'Cafe & Dine-in', 'Lunch & afternoon tea', new Date(Date.now() - 1000 * 60 * 60 * 2).toISOString());
}

export function ensureDemoUser(db: AppDb): { id: number; email: string } {
  const demoEmail = 'demo@mapiledger.in';
  const existing = db
    .prepare('SELECT id, email FROM users WHERE email = ?')
    .get(demoEmail) as { id: number; email: string } | undefined;

  if (existing) {
    seedKitchenDataForUser(db, existing.id);
    return existing;
  }

  const demoPassHash = hashPassword('mapiledger-demo-kitchen');
  const res = db
    .prepare(
      `INSERT INTO users (email, name, kitchen_name, password_hash, plan_tier, plan_status, is_demo, alert_email, email_alerts_enabled)
       VALUES (?, ?, ?, ?, 'starter', 'active', 1, ?, 1)`
    )
    .run(demoEmail, 'Ananya Rao', 'Kaveri Bakehouse & Roastery', demoPassHash, 'ananya@kaveribakehouse.in');

  const userId = Number(res.lastInsertRowid);
  seedKitchenDataForUser(db, userId);
  return { id: userId, email: demoEmail };
}
