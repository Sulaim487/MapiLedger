import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchSummaryCsv,
  calculateBatchEconomics,
  calculateStockDeductions,
  escapeCsvCell,
  formatINR,
} from './ledgerMath';

test('calculateBatchEconomics computes waste-inclusive cost, unit cost, and gross margin %', () => {
  const result = calculateBatchEconomics({
    lines: [
      {
        ingredientId: 1,
        ingredientName: 'Flour',
        unit: 'kg',
        currentStockQty: 10,
        lowStockThreshold: 2,
        unitCostInr: 60,
        baseQty: 4,
        wastePct: 5, // 4.2 kg total * 60 = 252
      },
      {
        ingredientId: 2,
        ingredientName: 'Sugar',
        unit: 'kg',
        currentStockQty: 5,
        lowStockThreshold: 1,
        unitCostInr: 50,
        baseQty: 2,
        wastePct: 0, // 2 kg * 50 = 100
      },
    ],
    unitsProduced: 48,
    unitsDamaged: 3, // 45 sellable
    sellingPricePerUnitInr: 20, // 45 * 20 = 900 revenue
  });

  assert.equal(result.totalCostInr, 352);
  assert.equal(result.sellableUnits, 45);
  assert.equal(result.costPerUnitInr, 7.82);
  assert.equal(result.projectedRevenueInr, 900);
  assert.equal(result.grossProfitInr, 548);
  assert.equal(result.grossMarginPct, 60.89);
  assert.equal(result.hasInsufficientStock, false);
});

test('calculateStockDeductions flags low stock and insufficient stock accurately', () => {
  const deductions = calculateStockDeductions([
    {
      ingredientId: 1,
      ingredientName: 'Cardamom',
      unit: 'g',
      currentStockQty: 100,
      lowStockThreshold: 20,
      unitCostInr: 3,
      baseQty: 80,
      wastePct: 10, // deducts 88, leaves 12 <= 20 (low stock)
    },
    {
      ingredientId: 2,
      ingredientName: 'Butter',
      unit: 'kg',
      currentStockQty: 1.5,
      lowStockThreshold: 0.5,
      unitCostInr: 500,
      baseQty: 2,
      wastePct: 0, // leaves -0.5 (insufficient)
    },
  ]);

  assert.equal(deductions[0].remainingStockQty, 12);
  assert.equal(deductions[0].isLowStock, true);
  assert.equal(deductions[0].isInsufficient, false);

  assert.equal(deductions[1].remainingStockQty, -0.5);
  assert.equal(deductions[1].isInsufficient, true);
});

test('calculateBatchEconomics handles zero sellable units without NaN', () => {
  const result = calculateBatchEconomics({
    lines: [],
    unitsProduced: 5,
    unitsDamaged: 5,
    sellingPricePerUnitInr: 100,
  });

  assert.equal(result.sellableUnits, 0);
  assert.equal(result.costPerUnitInr, 0);
  assert.equal(result.grossMarginPct, 0);
});

test('escapeCsvCell neutralizes spreadsheet formula prefixes and formats INR', () => {
  assert.equal(escapeCsvCell('=CMD|calc'), "'=CMD|calc");
  assert.equal(escapeCsvCell('+SUM(A1)'), "'+SUM(A1)");
  assert.match(formatINR(12450), /12,450\.00/);

  const csv = buildBatchSummaryCsv([
    {
      batchCode: 'ML-2401',
      productName: 'Tres Leches',
      unitsProduced: 48,
      unitsDamaged: 2,
      sellableUnits: 46,
      unitsSold: 30,
      totalCostInr: 3200,
      costPerUnitInr: 69.57,
      sellingPricePerUnitInr: 220,
      projectedRevenueInr: 10120,
      actualRevenueInr: 6600,
      grossMarginPct: 68.38,
      createdAt: '2026-12-03T10:00:00Z',
    },
  ]);

  assert.ok(csv.includes('ML-2401'));
  assert.ok(csv.includes('68.38'));
});
