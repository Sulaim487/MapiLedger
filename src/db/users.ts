import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db as defaultDb } from './index.ts';
import {
  batchConsumptions,
  batches,
  ingredients,
  recipeItems,
  recipes,
  sales,
  users,
} from './schema.ts';

export type CloudSqlDb = NonNullable<typeof defaultDb>;

export async function getOrCreateUser(
  uid: string,
  email: string,
  fullName?: string,
  kitchenName?: string,
  pgDb?: CloudSqlDb
) {
  const db = pgDb ?? defaultDb;
  if (!db) {
    throw new Error('Cloud SQL database is not configured.');
  }

  const normalizedEmail = email.trim().toLowerCase() || `${uid}@users.mapiledger.in`;
  const resolvedName = (fullName?.trim() || normalizedEmail.split('@')[0] || 'Baker').slice(0, 80);
  const resolvedKitchen = (kitchenName?.trim() || `${resolvedName}'s Kitchen`).slice(0, 100);

  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        name: resolvedName,
        kitchenName: resolvedKitchen,
        passwordHash: '',
        planTier: 'starter',
        planStatus: 'active',
        isDemo: false,
        alertEmail: normalizedEmail,
        emailAlertsEnabled: true,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          name: resolvedName,
        },
      })
      .returning();

    const userRow = result[0];
    if (userRow) {
      await seedPgKitchenDataForUser(db, userRow.id);
    }
    return userRow;
  } catch (error) {
    // Handle edge case where an existing email account links to Firebase Auth UID
    try {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (existingByEmail[0]) {
        const updated = await db
          .update(users)
          .set({ uid, name: resolvedName })
          .where(eq(users.id, existingByEmail[0].id))
          .returning();
        if (updated[0]) {
          await seedPgKitchenDataForUser(db, updated[0].id);
          return updated[0];
        }
      }
    } catch (linkError) {
      console.error('Database user link fallback failed:', linkError);
    }
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function seedPgKitchenDataForUser(db: CloudSqlDb, userId: number): Promise<void> {
  try {
    const existing = await db
      .select({ id: ingredients.id })
      .from(ingredients)
      .where(eq(ingredients.userId, userId))
      .limit(1);

    if (existing.length > 0) {
      return;
    }

    await db.transaction(async (tx) => {
      const checkAgain = await tx
        .select({ id: ingredients.id })
        .from(ingredients)
        .where(eq(ingredients.userId, userId))
        .limit(1);
      if (checkAgain.length > 0) return;

      const insertedIngs = await tx
        .insert(ingredients)
        .values([
          { userId, name: 'Refined Bakery Flour (Maida)', unit: 'kg', unitCostInr: 58, stockQty: 28.5, lowStockThreshold: 8, supplier: 'Deccan Mills' },
          { userId, name: 'Fine Castor Sugar', unit: 'kg', unitCostInr: 64, stockQty: 19.0, lowStockThreshold: 5, supplier: 'Mandya Sugars' },
          { userId, name: 'Cultured Table Butter', unit: 'kg', unitCostInr: 540, stockQty: 11.4, lowStockThreshold: 4, supplier: 'Nandini Dairy' },
          { userId, name: 'Fresh Dairy Cream (25% Fat)', unit: 'L', unitCostInr: 240, stockQty: 14.0, lowStockThreshold: 5, supplier: 'Milky Mist' },
          { userId, name: 'Artisanal Cream Cheese', unit: 'kg', unitCostInr: 780, stockQty: 6.2, lowStockThreshold: 2.5, supplier: 'Dlecta Foods' },
          { userId, name: 'Idukki Green Cardamom Powder', unit: 'g', unitCostInr: 3.4, stockQty: 650, lowStockThreshold: 200, supplier: 'Spice Route Co.' },
          { userId, name: 'Roasted Pistachio Slivers', unit: 'g', unitCostInr: 1.85, stockQty: 1400, lowStockThreshold: 400, supplier: 'Kesar Dryfruits' },
          { userId, name: 'Chikmagalur Roast Espresso Decoction', unit: 'L', unitCostInr: 390, stockQty: 4.8, lowStockThreshold: 1.5, supplier: 'Balmaadi Estate' },
          { userId, name: 'Ratnagiri Alphonso Pulp', unit: 'kg', unitCostInr: 310, stockQty: 8.5, lowStockThreshold: 3, supplier: 'Konkan Orchards' },
          { userId, name: 'Food-Grade Kraft Tubs (250ml)', unit: 'pcs', unitCostInr: 14.5, stockQty: 220, lowStockThreshold: 80, supplier: 'PackCraft India' },
        ])
        .returning({ id: ingredients.id });

      const [
        flour,
        sugar,
        butter,
        cream,
        creamCheese,
        cardamom,
        pistachio,
        espresso,
        mango,
        tubs,
      ] = insertedIngs;

      const insertedRecipes = await tx
        .insert(recipes)
        .values([
          { userId, name: 'Cardamom Pistachio Tres Leches', category: 'Cold Desserts', yieldUnits: 48, yieldUnitLabel: 'tubs', defaultSellingPriceInr: 220, defaultWastePct: 4 },
          { userId, name: 'Filter Kaapi Tiramisu Tub', category: 'Cafe Specials', yieldUnits: 36, yieldUnitLabel: 'tubs', defaultSellingPriceInr: 245, defaultWastePct: 3 },
          { userId, name: 'Alphonso Mango Basque Slice', category: 'Patisserie', yieldUnits: 24, yieldUnitLabel: 'slices', defaultSellingPriceInr: 260, defaultWastePct: 5 },
          { userId, name: 'Cultured Butter Brioche Loaf', category: 'Viennoiserie', yieldUnits: 18, yieldUnitLabel: 'loaves', defaultSellingPriceInr: 290, defaultWastePct: 4 },
        ])
        .returning({ id: recipes.id });

      const [r1, r2, r3, r4] = insertedRecipes;

      await tx.insert(recipeItems).values([
        { recipeId: r1.id, ingredientId: flour.id, quantity: 3.6, wastePct: 3 },
        { recipeId: r1.id, ingredientId: sugar.id, quantity: 1.8, wastePct: 2 },
        { recipeId: r1.id, ingredientId: butter.id, quantity: 1.1, wastePct: 2 },
        { recipeId: r1.id, ingredientId: cream.id, quantity: 4.2, wastePct: 4 },
        { recipeId: r1.id, ingredientId: cardamom.id, quantity: 35, wastePct: 5 },
        { recipeId: r1.id, ingredientId: pistachio.id, quantity: 240, wastePct: 3 },
        { recipeId: r1.id, ingredientId: tubs.id, quantity: 48, wastePct: 4 },
        { recipeId: r2.id, ingredientId: flour.id, quantity: 2.2, wastePct: 2 },
        { recipeId: r2.id, ingredientId: sugar.id, quantity: 1.4, wastePct: 2 },
        { recipeId: r2.id, ingredientId: creamCheese.id, quantity: 2.4, wastePct: 3 },
        { recipeId: r2.id, ingredientId: cream.id, quantity: 2.8, wastePct: 3 },
        { recipeId: r2.id, ingredientId: espresso.id, quantity: 1.6, wastePct: 5 },
        { recipeId: r2.id, ingredientId: tubs.id, quantity: 36, wastePct: 3 },
        { recipeId: r3.id, ingredientId: creamCheese.id, quantity: 2.8, wastePct: 3 },
        { recipeId: r3.id, ingredientId: cream.id, quantity: 1.8, wastePct: 3 },
        { recipeId: r3.id, ingredientId: sugar.id, quantity: 1.1, wastePct: 2 },
        { recipeId: r3.id, ingredientId: mango.id, quantity: 1.9, wastePct: 4 },
        { recipeId: r3.id, ingredientId: flour.id, quantity: 0.4, wastePct: 2 },
        { recipeId: r4.id, ingredientId: flour.id, quantity: 4.5, wastePct: 3 },
        { recipeId: r4.id, ingredientId: butter.id, quantity: 1.8, wastePct: 2 },
        { recipeId: r4.id, ingredientId: sugar.id, quantity: 0.75, wastePct: 2 },
      ]);

      const now = Date.now();
      const insertedBatches = await tx
        .insert(batches)
        .values([
          {
            userId,
            recipeId: r2.id,
            batchCode: 'ML-2301',
            productName: 'Filter Kaapi Tiramisu Tub',
            unitsProduced: 36,
            unitsDamaged: 1,
            sellableUnits: 35,
            unitsSold: 35,
            unitLabel: 'tubs',
            sellingPricePerUnitInr: 240,
            totalCostInr: 3980.0,
            costPerUnitInr: 113.71,
            projectedRevenueInr: 8400,
            actualRevenueInr: 8400,
            grossMarginPct: 52.62,
            notes: 'Winter roastery launch',
            createdAt: new Date('2026-02-14T09:30:00.000Z'),
          },
          {
            userId,
            recipeId: r4.id,
            batchCode: 'ML-2302',
            productName: 'Cultured Butter Brioche Loaf',
            unitsProduced: 20,
            unitsDamaged: 1,
            sellableUnits: 19,
            unitsSold: 18,
            unitLabel: 'loaves',
            sellingPricePerUnitInr: 280,
            totalCostInr: 1310.0,
            costPerUnitInr: 68.95,
            projectedRevenueInr: 5320,
            actualRevenueInr: 5040,
            grossMarginPct: 75.38,
            notes: 'Morning breakfast loaves',
            createdAt: new Date('2026-03-10T06:45:00.000Z'),
          },
          {
            userId,
            recipeId: r3.id,
            batchCode: 'ML-2314',
            productName: 'Alphonso Mango Basque Slice',
            unitsProduced: 32,
            unitsDamaged: 1,
            sellableUnits: 31,
            unitsSold: 31,
            unitLabel: 'slices',
            sellingPricePerUnitInr: 265,
            totalCostInr: 4120.0,
            costPerUnitInr: 132.9,
            projectedRevenueInr: 8215,
            actualRevenueInr: 8215,
            grossMarginPct: 49.85,
            notes: 'Peak Ratnagiri mango harvest',
            createdAt: new Date('2026-05-08T10:15:00.000Z'),
          },
          {
            userId,
            recipeId: r1.id,
            batchCode: 'ML-2319',
            productName: 'Cardamom Pistachio Tres Leches',
            unitsProduced: 48,
            unitsDamaged: 2,
            sellableUnits: 46,
            unitsSold: 44,
            unitLabel: 'tubs',
            sellingPricePerUnitInr: 220,
            totalCostInr: 3320.0,
            costPerUnitInr: 72.17,
            projectedRevenueInr: 10120,
            actualRevenueInr: 9680,
            grossMarginPct: 67.19,
            notes: 'May weekend drop',
            createdAt: new Date('2026-06-12T08:30:00.000Z'),
          },
          {
            userId,
            recipeId: r1.id,
            batchCode: 'ML-2342',
            productName: 'Cardamom Pistachio Tres Leches',
            unitsProduced: 54,
            unitsDamaged: 2,
            sellableUnits: 52,
            unitsSold: 50,
            unitLabel: 'tubs',
            sellingPricePerUnitInr: 220,
            totalCostInr: 3740.0,
            costPerUnitInr: 71.92,
            projectedRevenueInr: 11440,
            actualRevenueInr: 11000,
            grossMarginPct: 67.31,
            notes: 'Monsoon festival boxes',
            createdAt: new Date('2026-08-21T09:00:00.000Z'),
          },
          {
            userId,
            recipeId: r2.id,
            batchCode: 'ML-2355',
            productName: 'Filter Kaapi Tiramisu Tub',
            unitsProduced: 40,
            unitsDamaged: 1,
            sellableUnits: 39,
            unitsSold: 36,
            unitLabel: 'tubs',
            sellingPricePerUnitInr: 245,
            totalCostInr: 4320.0,
            costPerUnitInr: 110.77,
            projectedRevenueInr: 9555,
            actualRevenueInr: 8820,
            grossMarginPct: 54.79,
            notes: 'Monsoon roastery pairing',
            createdAt: new Date('2026-09-18T11:00:00.000Z'),
          },
          {
            userId,
            recipeId: r1.id,
            batchCode: 'ML-2401',
            productName: 'Cardamom Pistachio Tres Leches',
            unitsProduced: 48,
            unitsDamaged: 2,
            sellableUnits: 46,
            unitsSold: 38,
            unitLabel: 'tubs',
            sellingPricePerUnitInr: 220,
            totalCostInr: 3397.42,
            costPerUnitInr: 73.86,
            projectedRevenueInr: 10120,
            actualRevenueInr: 8360,
            grossMarginPct: 66.43,
            notes: 'Morning bake — 2 tubs cracked during chilling',
            createdAt: new Date(now - 1000 * 60 * 60 * 28),
          },
          {
            userId,
            recipeId: r2.id,
            batchCode: 'ML-2402',
            productName: 'Filter Kaapi Tiramisu Tub',
            unitsProduced: 36,
            unitsDamaged: 1,
            sellableUnits: 35,
            unitsSold: 29,
            unitLabel: 'tubs',
            sellingPricePerUnitInr: 245,
            totalCostInr: 4073.5,
            costPerUnitInr: 116.39,
            projectedRevenueInr: 8575,
            actualRevenueInr: 7105,
            grossMarginPct: 52.5,
            notes: 'Fresh Balmaadi estate decoction batch',
            createdAt: new Date(now - 1000 * 60 * 60 * 14),
          },
          {
            userId,
            recipeId: r3.id,
            batchCode: 'ML-2403',
            productName: 'Alphonso Mango Basque Slice',
            unitsProduced: 24,
            unitsDamaged: 0,
            sellableUnits: 24,
            unitsSold: 18,
            unitLabel: 'slices',
            sellingPricePerUnitInr: 260,
            totalCostInr: 3399.8,
            costPerUnitInr: 141.66,
            projectedRevenueInr: 6240,
            actualRevenueInr: 4680,
            grossMarginPct: 45.52,
            notes: 'Clean caramelised crust, zero cracked slices',
            createdAt: new Date(now - 1000 * 60 * 60 * 4),
          },
        ])
        .returning({ id: batches.id });

      const [q1b1, q1b2, q2b1, q2b2, q3b1, q3b2, b1, b2, b3] = insertedBatches;

      await tx.insert(batchConsumptions).values([
        { batchId: b1.id, ingredientId: flour.id, ingredientName: 'Refined Bakery Flour (Maida)', unit: 'kg', baseQty: 3.6, wasteQty: 0.108, totalDeductedQty: 3.708, unitCostInr: 58, lineCostInr: 215.06 },
        { batchId: b1.id, ingredientId: cream.id, ingredientName: 'Fresh Dairy Cream (25% Fat)', unit: 'L', baseQty: 4.2, wasteQty: 0.168, totalDeductedQty: 4.368, unitCostInr: 240, lineCostInr: 1048.32 },
        { batchId: b1.id, ingredientId: butter.id, ingredientName: 'Cultured Table Butter', unit: 'kg', baseQty: 1.1, wasteQty: 0.022, totalDeductedQty: 1.122, unitCostInr: 540, lineCostInr: 605.88 },
        { batchId: b1.id, ingredientId: pistachio.id, ingredientName: 'Roasted Pistachio Slivers', unit: 'g', baseQty: 240, wasteQty: 7.2, totalDeductedQty: 247.2, unitCostInr: 1.85, lineCostInr: 457.32 },
        { batchId: b1.id, ingredientId: tubs.id, ingredientName: 'Food-Grade Kraft Tubs (250ml)', unit: 'pcs', baseQty: 48, wasteQty: 1.92, totalDeductedQty: 49.92, unitCostInr: 14.5, lineCostInr: 723.84 },
        { batchId: b2.id, ingredientId: creamCheese.id, ingredientName: 'Artisanal Cream Cheese', unit: 'kg', baseQty: 2.4, wasteQty: 0.072, totalDeductedQty: 2.472, unitCostInr: 780, lineCostInr: 1928.16 },
        { batchId: b2.id, ingredientId: espresso.id, ingredientName: 'Chikmagalur Roast Espresso Decoction', unit: 'L', baseQty: 1.6, wasteQty: 0.08, totalDeductedQty: 1.68, unitCostInr: 390, lineCostInr: 655.2 },
        { batchId: b3.id, ingredientId: creamCheese.id, ingredientName: 'Artisanal Cream Cheese', unit: 'kg', baseQty: 2.8, wasteQty: 0.084, totalDeductedQty: 2.884, unitCostInr: 780, lineCostInr: 2249.52 },
        { batchId: b3.id, ingredientId: mango.id, ingredientName: 'Ratnagiri Alphonso Pulp', unit: 'kg', baseQty: 1.9, wasteQty: 0.076, totalDeductedQty: 1.976, unitCostInr: 310, lineCostInr: 612.56 },
      ]);

      await tx.insert(sales).values([
        { userId, batchId: q1b1.id, unitsSold: 35, unitPriceInr: 240, totalRevenueInr: 8400, channel: 'Cafe Counter', customerNote: 'Valentine weekend sellout', soldAt: new Date('2026-02-15T18:00:00.000Z') },
        { userId, batchId: q1b2.id, unitsSold: 18, unitPriceInr: 280, totalRevenueInr: 5040, channel: 'Cafe Counter', customerNote: 'Weekly subscription loaves', soldAt: new Date('2026-03-10T15:00:00.000Z') },
        { userId, batchId: q2b1.id, unitsSold: 31, unitPriceInr: 265, totalRevenueInr: 8215, channel: 'Cafe Counter', customerNote: 'Summer mango showcase', soldAt: new Date('2026-05-09T17:30:00.000Z') },
        { userId, batchId: q2b2.id, unitsSold: 44, unitPriceInr: 220, totalRevenueInr: 9680, channel: 'Direct WhatsApp Preorders', customerNote: 'Preorder pickup', soldAt: new Date('2026-06-12T16:45:00.000Z') },
        { userId, batchId: q3b1.id, unitsSold: 50, unitPriceInr: 220, totalRevenueInr: 11000, channel: 'Direct WhatsApp Preorders', customerNote: 'Rakhi gift boxes', soldAt: new Date('2026-08-22T14:20:00.000Z') },
        { userId, batchId: q3b2.id, unitsSold: 36, unitPriceInr: 245, totalRevenueInr: 8820, channel: 'Roastery Counter', customerNote: 'Evening service', soldAt: new Date('2026-09-19T19:10:00.000Z') },
        { userId, batchId: b1.id, unitsSold: 24, unitPriceInr: 220, totalRevenueInr: 5280, channel: 'Indiranagar Cafe Counter', customerNote: 'Walk-in counter boxes', soldAt: new Date(now - 1000 * 60 * 60 * 20) },
        { userId, batchId: b1.id, unitsSold: 14, unitPriceInr: 220, totalRevenueInr: 3080, channel: 'Direct WhatsApp Preorders', customerNote: 'Weekend dessert drops', soldAt: new Date(now - 1000 * 60 * 60 * 12) },
        { userId, batchId: b2.id, unitsSold: 29, unitPriceInr: 245, totalRevenueInr: 7105, channel: 'Roastery Counter', customerNote: 'Evening service', soldAt: new Date(now - 1000 * 60 * 60 * 6) },
        { userId, batchId: b3.id, unitsSold: 18, unitPriceInr: 260, totalRevenueInr: 4680, channel: 'Cafe & Dine-in', customerNote: 'Lunch & afternoon tea', soldAt: new Date(now - 1000 * 60 * 60 * 2) },
      ]);
    });
  } catch (error) {
    console.error('Database seed failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export function makeSyntheticLocalUid(email: string): string {
  return `local_${crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24)}`;
}
