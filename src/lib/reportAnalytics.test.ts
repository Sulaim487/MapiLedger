import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBestSellingProducts,
  computeMostProfitableBatches,
  computeQuarterlyPerformance,
  computeRecipeMarginComparison,
  getCalendarQuarterKey,
} from './reportAnalytics';
import type { BatchRecord, Recipe, SaleRecord } from '../types/ledger';

const SAMPLE_RECIPES: Recipe[] = [
  {
    id: 1,
    userId: 1,
    name: 'Filter Kaapi Tiramisu Tub',
    category: 'Chilled Dessert',
    yieldUnits: 24,
    yieldUnitLabel: 'tubs',
    defaultSellingPriceInr: 220,
    defaultWastePct: 3,
    items: [],
    estimatedBatchCostInr: 2112,
    estimatedUnitCostInr: 88,
    estimatedMarginPct: 60,
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    userId: 1,
    name: 'Ragi & Dark Chocolate Brownie',
    category: 'Baked Tray',
    yieldUnits: 32,
    yieldUnitLabel: 'slices',
    defaultSellingPriceInr: 145,
    defaultWastePct: 4,
    items: [],
    estimatedBatchCostInr: 1856,
    estimatedUnitCostInr: 58,
    estimatedMarginPct: 60,
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const SAMPLE_BATCHES: BatchRecord[] = [
  {
    id: 101,
    userId: 1,
    recipeId: 1,
    batchCode: 'ML-Q1-01',
    productName: 'Filter Kaapi Tiramisu Tub',
    unitsProduced: 24,
    unitsDamaged: 0,
    sellableUnits: 24,
    unitsSold: 22,
    unitLabel: 'tubs',
    sellingPricePerUnitInr: 220,
    totalCostInr: 2100,
    costPerUnitInr: 87.5,
    projectedRevenueInr: 5280,
    actualRevenueInr: 4840,
    grossMarginPct: 60.23,
    notes: '',
    consumptions: [],
    createdAt: '2026-02-15T09:00:00Z', // Q1 2026
  },
  {
    id: 102,
    userId: 1,
    recipeId: 2,
    batchCode: 'ML-Q2-01',
    productName: 'Ragi & Dark Chocolate Brownie',
    unitsProduced: 32,
    unitsDamaged: 2,
    sellableUnits: 30,
    unitsSold: 30,
    unitLabel: 'slices',
    sellingPricePerUnitInr: 145,
    totalCostInr: 1850,
    costPerUnitInr: 61.67,
    projectedRevenueInr: 4350,
    actualRevenueInr: 4350,
    grossMarginPct: 57.47,
    notes: '',
    consumptions: [],
    createdAt: '2026-05-10T09:00:00Z', // Q2 2026
  },
  {
    id: 103,
    userId: 1,
    recipeId: 1,
    batchCode: 'ML-Q3-01',
    productName: 'Filter Kaapi Tiramisu Tub',
    unitsProduced: 48,
    unitsDamaged: 1,
    sellableUnits: 47,
    unitsSold: 45,
    unitLabel: 'tubs',
    sellingPricePerUnitInr: 225,
    totalCostInr: 4100,
    costPerUnitInr: 87.23,
    projectedRevenueInr: 10575,
    actualRevenueInr: 10125,
    grossMarginPct: 61.23,
    notes: '',
    consumptions: [],
    createdAt: '2026-08-20T09:00:00Z', // Q3 2026
  },
];

const SAMPLE_SALES: SaleRecord[] = [
  {
    id: 1,
    userId: 1,
    batchId: 101,
    batchCode: 'ML-Q1-01',
    productName: 'Filter Kaapi Tiramisu Tub',
    unitsSold: 22,
    unitPriceInr: 220,
    totalRevenueInr: 4840,
    channel: 'Counter',
    customerNote: '',
    soldAt: '2026-02-15T14:00:00Z',
  },
  {
    id: 2,
    userId: 1,
    batchId: 102,
    batchCode: 'ML-Q2-01',
    productName: 'Ragi & Dark Chocolate Brownie',
    unitsSold: 30,
    unitPriceInr: 145,
    totalRevenueInr: 4350,
    channel: 'Wholesale',
    customerNote: '',
    soldAt: '2026-05-11T14:00:00Z',
  },
  {
    id: 3,
    userId: 1,
    batchId: 103,
    batchCode: 'ML-Q3-01',
    productName: 'Filter Kaapi Tiramisu Tub',
    unitsSold: 45,
    unitPriceInr: 225,
    totalRevenueInr: 10125,
    channel: 'Cafe',
    customerNote: '',
    soldAt: '2026-08-21T14:00:00Z',
  },
];

test('getCalendarQuarterKey maps ISO dates to canonical UTC quarters', () => {
  assert.deepEqual(getCalendarQuarterKey('2026-01-12T00:00:00Z'), {
    key: '2026-Q1',
    label: 'Q1 2026',
  });
  assert.deepEqual(getCalendarQuarterKey('2026-06-30T23:59:59Z'), {
    key: '2026-Q2',
    label: 'Q2 2026',
  });
  assert.deepEqual(getCalendarQuarterKey('2026-09-01T10:00:00Z'), {
    key: '2026-Q3',
    label: 'Q3 2026',
  });
  assert.deepEqual(getCalendarQuarterKey('2026-12-15T10:00:00Z'), {
    key: '2026-Q4',
    label: 'Q4 2026',
  });
});

test('computeRecipeMarginComparison aggregates realized margin across multiple batches per recipe', () => {
  const summaries = computeRecipeMarginComparison(SAMPLE_RECIPES, SAMPLE_BATCHES);
  assert.equal(summaries.length, 2);
  // Tiramisu: Rev 5280 + 10575 = 15855; Cost 2100 + 4100 = 6200; Profit 9655 => 60.9%
  assert.equal(summaries[0].recipeName, 'Filter Kaapi Tiramisu Tub');
  assert.equal(summaries[0].batchCount, 2);
  assert.equal(summaries[0].totalUnitsSold, 67);
  assert.equal(summaries[0].totalGrossProfitInr, 9655);
  assert.equal(summaries[0].realizedAvgMarginPct, 60.9);
});

test('computeMostProfitableBatches ranks batches descending by net gross profit in INR', () => {
  const ranked = computeMostProfitableBatches(SAMPLE_BATCHES, 5);
  assert.equal(ranked[0].batchCode, 'ML-Q3-01');
  assert.equal(ranked[0].grossProfitInr, 6475);
  assert.equal(ranked[1].batchCode, 'ML-Q1-01');
  assert.equal(ranked[2].batchCode, 'ML-Q2-01');
});

test('computeQuarterlyPerformance compares revenue, cost, profit, and top product across quarters', () => {
  const quarters = computeQuarterlyPerformance(SAMPLE_BATCHES, SAMPLE_SALES);
  assert.equal(quarters.length, 3);
  assert.equal(quarters[0].quarterKey, '2026-Q1');
  assert.equal(quarters[0].revenueInr, 4840);
  assert.equal(quarters[0].productionCostInr, 2100);
  assert.equal(quarters[0].grossProfitInr, 2740);
  assert.equal(quarters[0].topProduct, 'Filter Kaapi Tiramisu Tub');

  assert.equal(quarters[1].quarterKey, '2026-Q2');
  assert.equal(quarters[1].topProduct, 'Ragi & Dark Chocolate Brownie');

  assert.equal(quarters[2].quarterKey, '2026-Q3');
  assert.equal(quarters[2].revenueInr, 10125);
});

test('computeBestSellingProducts ranks best sellers by total units sold and computes sell-through', () => {
  const sellers = computeBestSellingProducts(SAMPLE_BATCHES);
  assert.equal(sellers.length, 2);
  assert.equal(sellers[0].productName, 'Filter Kaapi Tiramisu Tub');
  assert.equal(sellers[0].unitsSold, 67);
  assert.equal(sellers[0].sellableUnits, 71);
  assert.equal(sellers[0].realizedRevenueInr, 14965);
  assert.equal(sellers[1].productName, 'Ragi & Dark Chocolate Brownie');
  assert.equal(sellers[1].sellThroughPct, 100);
});
